package api

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"palpanel/internal/appconfig"
	"palpanel/internal/astrbotclient"
	panelauth "palpanel/internal/auth"
	"palpanel/internal/breeding"
	"palpanel/internal/communityservers"
	"palpanel/internal/db"
	"palpanel/internal/docker"
	"palpanel/internal/mods"
)

func TestBreedingAndOpsWritePermissions(t *testing.T) {
	for _, role := range []Role{RoleViewer, RoleOperator, RoleAdmin} {
		t.Run(string(role), func(t *testing.T) {
			cfg, store := writePermissionsFixture(t)
			provisionTestPrincipal(t, store, role)
			community, err := communityservers.New(communityservers.Options{Fetcher: astrBotCommunityFetcher{}})
			if err != nil {
				t.Fatal(err)
			}
			s := Server{
				cfg: cfg, store: store, auth: panelauth.New(store),
				breeding: breeding.New(cfg, store, nil), communityAPI: NewCommunityServersHandler(community),
				mods: mods.NewManager(cfg, store, docker.NewRunner(cfg)),
			}
			router := gin.New()
			s.registerRoutes(router)

			requests := []struct {
				method, path, body string
				allowed            int
			}{
				{http.MethodPost, "/api/community-servers/refresh", "", http.StatusOK},
				{http.MethodPost, "/api/mods/local/scan", "", http.StatusOK},
				{http.MethodPost, "/api/breeding/presets", `{"id":"p1","name":"test","config":{}}`, http.StatusOK},
				{http.MethodDelete, "/api/breeding/presets/p1", "", http.StatusOK},
				{http.MethodPost, "/api/breeding/custom-containers", `{"id":"c1","name":"test","pals":[]}`, http.StatusOK},
				{http.MethodDelete, "/api/breeding/custom-containers/c1", "", http.StatusOK},
				{http.MethodPost, "/api/breeding/jobs", `{}`, http.StatusConflict},
				{http.MethodPost, "/api/breeding/jobs/j1/pause", "", http.StatusBadGateway},
				{http.MethodPost, "/api/breeding/jobs/j1/resume", "", http.StatusBadGateway},
				{http.MethodPost, "/api/breeding/jobs/j1/cancel", "", http.StatusBadGateway},
				{http.MethodGet, "/api/breeding/presets", "", http.StatusOK},
				{http.MethodGet, "/api/breeding/custom-containers", "", http.StatusOK},
			}
			for _, request := range requests {
				want := request.allowed
				if role == RoleViewer && request.method != http.MethodGet {
					want = http.StatusForbidden
				}
				rec := performJSONRequest(t, router, request.method, request.path, request.body)
				if rec.Code != want || (want == http.StatusForbidden && !strings.Contains(rec.Body.String(), `"code":"permission_denied"`)) {
					t.Errorf("%s %s = %d, want %d: %s", request.method, request.path, rec.Code, want, rec.Body.String())
				}
			}
			logs, err := store.ListAuditLogs(t.Context(), 50)
			if err != nil || len(logs) != 10 {
				t.Fatalf("write audit count = %d, error = %v", len(logs), err)
			}
			for _, item := range logs {
				if item.Role != string(role) || item.Actor != "test-admin" || (role == RoleViewer && item.Status != "failed") {
					t.Errorf("invalid audit row: %+v", item)
				}
			}
		})
	}
}

func TestBreedAndAstrBotWriteAudit(t *testing.T) {
	cfg, store := writePermissionsFixture(t)
	cfg.AstrBotPanelID, cfg.AstrBotSharedSecret = "audit-panel", "audit-test-integration-secret"
	community, err := communityservers.New(communityservers.Options{Fetcher: astrBotCommunityFetcher{}})
	if err != nil {
		t.Fatal(err)
	}
	s := Server{cfg: cfg, store: store, astrbot: astrbotclient.New(cfg), community: community}
	router := gin.New()
	s.registerRoutes(router)

	const token = "isolated-breeding-session"
	hash := sha256.Sum256([]byte(token))
	if err := store.CreateBreedSession(t.Context(), db.BreedSession{
		ID: "breed-audit", Subject: "qq:123", PlayerUID: "player", TokenHash: hex.EncodeToString(hash[:]),
		ExpiresAt: time.Now().Add(time.Hour).UTC().Format(time.RFC3339Nano),
	}); err != nil {
		t.Fatal(err)
	}
	cookie := &http.Cookie{Name: breedSessionCookie, Value: token}
	const preset = `{"id":"audit-preset","name":"test","config":{}}`
	blocked := authRequest(router, http.MethodPost, "/api/breed/presets", preset, cookie, "")
	if blocked.Code != http.StatusForbidden || !strings.Contains(blocked.Body.String(), "cross_site_request_rejected") {
		t.Errorf("breed cookie write without origin = %d: %s", blocked.Code, blocked.Body.String())
	}
	created := authRequest(router, http.MethodPost, "/api/breed/presets", preset, cookie, "http://example.com")
	if created.Code != http.StatusOK {
		t.Fatalf("breed preset create = %d: %s", created.Code, created.Body.String())
	}
	read := authRequest(router, http.MethodGet, "/api/breed/presets", "", cookie, "")
	if read.Code != http.StatusOK || !strings.Contains(read.Body.String(), "audit-preset") {
		t.Fatalf("breed preset read = %d: %s", read.Code, read.Body.String())
	}
	deleted := authRequest(router, http.MethodDelete, "/api/breed/presets/audit-preset", "", cookie, "http://example.com")
	if deleted.Code != http.StatusOK {
		t.Fatalf("breed preset delete = %d: %s", deleted.Code, deleted.Body.String())
	}
	const astrBotPath = "/api/integrations/astrbot/community-servers"
	const astrBotControlPath = "/api/integrations/astrbot/server-control"
	signed := signedAstrBotRequest(t, router, cfg.AstrBotSharedSecret, cfg.AstrBotPanelID, astrBotPath, `{}`, "integration-audit-success")
	if signed.Code != http.StatusOK {
		t.Fatalf("signed integration request = %d: %s", signed.Code, signed.Body.String())
	}
	invalidInput := signedAstrBotRequest(t, router, cfg.AstrBotSharedSecret, cfg.AstrBotPanelID, astrBotControlPath, `{}`, "integration-audit-bad-input")
	if invalidInput.Code != http.StatusBadRequest {
		t.Fatalf("signed integration with invalid input = %d: %s", invalidInput.Code, invalidInput.Body.String())
	}
	unsigned := authRequest(router, http.MethodPost, astrBotPath, `{}`, nil, "")
	if unsigned.Code != http.StatusUnauthorized {
		t.Fatalf("unsigned integration request = %d: %s", unsigned.Code, unsigned.Body.String())
	}

	logs, err := store.ListAuditLogs(t.Context(), 50)
	if err != nil || len(logs) != 4 {
		t.Fatalf("write audit count = %d, error = %v", len(logs), err)
	}
	want := map[[2]string][3]string{
		{"POST /api/breed/presets", "success"}:       {"qq:123", "breed-session", ""},
		{"DELETE /api/breed/presets/:id", "success"}: {"qq:123", "breed-session", "audit-preset"},
		{"POST " + astrBotPath, "success"}:           {cfg.AstrBotPanelID, "astrbot", ""},
		{"POST " + astrBotControlPath, "failed"}:     {cfg.AstrBotPanelID, "astrbot", ""},
	}
	for _, log := range logs {
		key := [2]string{log.Action, log.Status}
		if got := [3]string{log.Actor, log.Role, log.Target}; got != want[key] {
			t.Errorf("audit %q = %v, want %v", key, got, want[key])
		}
		delete(want, key)
	}
	if len(want) != 0 {
		t.Errorf("missing audit results: %v", want)
	}
}

func writePermissionsFixture(t *testing.T) (appconfig.Config, *db.Store) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	root := t.TempDir()
	cfg := appconfig.Config{DataDir: root, ServerDir: filepath.Join(root, "server"), RequireAuth: true, PalCalcBridgeURL: ""}
	store, err := db.Open(filepath.Join(root, "permissions.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	return cfg, store
}
