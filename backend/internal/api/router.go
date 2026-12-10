package api

import (
	"context"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	"palpanel/internal/aitranslation"
	"palpanel/internal/appconfig"
	"palpanel/internal/astrbotclient"
	panelauth "palpanel/internal/auth"
	"palpanel/internal/breeding"
	"palpanel/internal/communityservers"
	"palpanel/internal/db"
	"palpanel/internal/events"
	"palpanel/internal/id"
	"palpanel/internal/jobs"
	"palpanel/internal/mods"
	"palpanel/internal/monitor"
	"palpanel/internal/networkproxy"
	"palpanel/internal/paldefender"
	"palpanel/internal/palrest"
	"palpanel/internal/saveindex"
	"palpanel/internal/scheduler"
	"palpanel/internal/server"
	"palpanel/internal/webui"
)

type Server struct {
	cfg             appconfig.Config
	store           *db.Store
	server          server.Manager
	mods            mods.Manager
	defender        paldefender.Manager
	palrest         palrest.Client
	monitor         monitor.Manager
	scheduler       scheduler.Manager
	saveIndex       *saveindex.Manager
	serverSaveIndex *saveindex.Manager
	breeding        *breeding.Service
	community       *communityservers.Service
	communityAPI    *CommunityServersHandler
	astrbot         *astrbotclient.Client
	ai              *aitranslation.Service
	networkProxy    *networkproxy.Service
	auth            *panelauth.Service
	authLimiter     *authRateLimiter
	cache           *ttlCache
	gmIdempotency   *gmIdempotencyStore
	saveImports     *saveImportInspectionStore
	events          *events.Bus
	webUI           fs.FS
}

func NewRouter(cfg appconfig.Config, store *db.Store, serverManager server.Manager, modsManager mods.Manager, defenderManager paldefender.Manager, restClient palrest.Client, monitorManager monitor.Manager, schedulerManager scheduler.Manager) *gin.Engine {
	gin.SetMode(gin.ReleaseMode)
	webFiles, _ := webui.Load(cfg.FrontendDist)
	saveManager := saveindex.NewManager(cfg)
	initializeSaveSources(cfg, store, saveManager)
	liveCfg := cfg
	liveCfg.SaveIndexCacheDir = filepath.Join(cfg.SaveIndexCacheDir, "server-live")
	serverSaveManager := saveindex.NewManager(liveCfg)
	if err := cleanupSaveImportInspections(cfg); err != nil {
		log.Printf("save import inspection cleanup failed: %v", err)
	}
	networkProxyService := networkproxy.New(cfg)
	var communityService *communityservers.Service
	var communityAPI *CommunityServersHandler
	if cfg.CommunityServersEnabled {
		service, err := communityservers.New(communityservers.Options{
			BaseURL:         cfg.CommunityServersAPIBaseURL,
			Fetcher:         communityProxyFetcher{baseURL: cfg.CommunityServersAPIBaseURL, proxy: networkProxyService},
			ProxyConfigured: networkProxyService.CommunityProxyConfigured,
			CachePath:       filepath.Join(cfg.DataDir, "cache", "community-servers.json"),
			FreshTTL:        time.Duration(cfg.CommunityServersCacheTTL) * time.Second,
			StaleTTL:        time.Duration(cfg.CommunityServersStaleTTL) * time.Second,
			RateLimit:       cfg.CommunityServersRateLimit,
		})
		if err != nil {
			log.Printf("community server discovery disabled: %v", err)
		} else {
			communityService = service
			communityAPI = NewCommunityServersHandler(service)
		}
	}
	s := &Server{cfg: cfg, store: store, server: serverManager, mods: modsManager, defender: defenderManager, palrest: restClient, monitor: monitorManager, scheduler: schedulerManager, saveIndex: saveManager, serverSaveIndex: serverSaveManager, breeding: breeding.New(cfg, store, saveManager), community: communityService, communityAPI: communityAPI, astrbot: astrbotclient.New(cfg), ai: aitranslation.New(cfg, store), networkProxy: networkProxyService, auth: panelauth.New(store), authLimiter: newAuthRateLimiter(), cache: newTTLCache(), gmIdempotency: newGMIdempotencyStore(), saveImports: newSaveImportInspectionStore(defaultSaveImportInspectionTTL), events: events.NewBus(), webUI: webFiles}
	jobs.BindEvents(store, s.events)
	var observeSaveIndex func()
	if cfg.SaveIndexerEnabled {
		observeSaveIndex = saveIndexEvents(s.events, cfg.SaveIndexCacheDir, liveCfg.SaveIndexCacheDir)
	}
	monitorManager.SetEventBus(s.events, observeSaveIndex)
	r := gin.New()
	trustedProxies := cfg.TrustedProxies
	if len(trustedProxies) == 0 {
		trustedProxies = []string{"127.0.0.1", "::1"}
	}
	if err := r.SetTrustedProxies(trustedProxies); err != nil {
		log.Printf("warning: invalid PALPANEL_TRUSTED_PROXIES (%v), falling back to loopback only", err)
		_ = r.SetTrustedProxies([]string{"127.0.0.1", "::1"})
	}
	r.Use(gin.Recovery())
	r.Use(PerformanceMiddleware(cfg))
	r.Use(GzipMiddleware())
	r.Use(CORSMiddleware(cfg.CORSOrigins))
	if observeSaveIndex != nil {
		r.Use(func(c *gin.Context) {
			c.Next()
			if c.Request.Method != http.MethodPost {
				return
			}
			switch c.FullPath() {
			case "/api/save/index/rebuild", "/api/save-sources/:id/activate", "/api/save-sources/:id/rebuild", "/api/bases/:id/clean":
				observeSaveIndex()
			}
		})
	}
	s.registerRoutes(r)
	if s.astrbot.Enabled() {
		go s.runAstrBotCatalogSync()
	}
	return r
}

func requireEventStreamAdmin(c *gin.Context) {
	if CurrentPrincipal(c).Role != RoleAdmin {
		fail(c, http.StatusForbidden, "forbidden", "administrator role required")
		c.Abort()
	}
}

// saveIndexEvents observes the atomically committed cache of both managers.
// Explicit rebuild routes check immediately. The existing monitor sampler
// also checks for cache changes made by background rebuilds. A notification
// invalidates cached API data, including when an error leaves a stale index.
func saveIndexEvents(bus *events.Bus, activeDir, liveDir string) func() {
	type cache struct {
		source string
		path   string
		last   os.FileInfo
	}
	caches := []cache{
		{source: "active", path: filepath.Join(activeDir, "index-cache.json")},
		{source: "server", path: filepath.Join(liveDir, "index-cache.json")},
	}
	for index := range caches {
		caches[index].last, _ = os.Stat(caches[index].path)
	}
	var mu sync.Mutex
	return func() {
		mu.Lock()
		defer mu.Unlock()
		for index := range caches {
			cache := &caches[index]
			current, err := os.Stat(cache.path)
			if err != nil {
				if os.IsNotExist(err) {
					cache.last = nil
				}
				continue
			}
			if cache.last != nil && current.ModTime().Equal(cache.last.ModTime()) && current.Size() == cache.last.Size() && os.SameFile(cache.last, current) {
				continue
			}
			cache.last = current
			bus.Publish(events.TopicSaveIndex, struct {
				Source    string    `json:"source"`
				UpdatedAt time.Time `json:"updated_at"`
			}{Source: cache.source, UpdatedAt: current.ModTime().UTC()})
		}
	}
}

func AuditMiddleware(store *db.Store) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Next()
		if c.Request.Method != http.MethodPost && c.Request.Method != http.MethodPut && c.Request.Method != http.MethodPatch && c.Request.Method != http.MethodDelete {
			return
		}
		principal := CurrentPrincipal(c)
		status := "success"
		if c.Writer.Status() >= 400 {
			status = "failed"
		}
		action := c.Request.Method + " " + c.FullPath()
		if action == c.Request.Method+" " {
			action = c.Request.Method + " " + c.Request.URL.Path
		}
		target := c.Param("id")
		if target == "" {
			target = c.Param("name")
		}
		if target == "" {
			target = c.Param("steam_id")
		}
		_ = store.CreateAuditLog(context.Background(), db.AuditLog{
			ID:      id.New("audit"),
			Actor:   principal.Name,
			Role:    string(principal.Role),
			Action:  action,
			Target:  target,
			Status:  status,
			Message: http.StatusText(c.Writer.Status()),
			IP:      c.ClientIP(),
		})
	}
}

func CORSMiddleware(origins []string) gin.HandlerFunc {
	allowAny := len(origins) == 1 && origins[0] == "*"
	allowed := map[string]bool{}
	for _, origin := range origins {
		allowed[origin] = true
	}
	return func(c *gin.Context) {
		origin := c.GetHeader("Origin")
		if allowAny {
			c.Writer.Header().Set("Access-Control-Allow-Origin", "*")
		} else if origin != "" && allowed[origin] {
			c.Writer.Header().Set("Access-Control-Allow-Origin", origin)
			c.Writer.Header().Set("Vary", "Origin")
		}
		if !allowAny {
			c.Writer.Header().Set("Access-Control-Allow-Credentials", "true")
		}
		c.Writer.Header().Set("Access-Control-Allow-Headers", "Content-Type, Content-Length, Accept-Encoding, X-CSRF-Token, Authorization, Idempotency-Key, accept, origin, Cache-Control, X-Requested-With")
		c.Writer.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS, GET, PUT, PATCH, DELETE")

		if c.Request.Method == "OPTIONS" {
			c.AbortWithStatus(204)
			return
		}

		c.Next()
	}
}
