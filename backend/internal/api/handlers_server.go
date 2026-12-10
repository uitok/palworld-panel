package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"palpanel/internal/db"
	"palpanel/internal/palconfig"
	"palpanel/internal/palrest"
	"palpanel/internal/server"
)

func (s *Server) serverStatus(c *gin.Context) {
	status, _, err := cachedAs(s, c, cacheKey(cacheKeyServerPrefix, "status"), 2*time.Second, s.server.Status)
	if err != nil {
		fail(c, http.StatusInternalServerError, "server_status_failed", err.Error())
		return
	}
	ok(c, status)
}

func (s *Server) serverPrerequisites(c *gin.Context) {
	checks, _, err := cachedAs(s, c, cacheKey(cacheKeyServerPrefix, "prerequisites"), 5*time.Second, s.server.Prerequisites)
	if err != nil {
		fail(c, http.StatusInternalServerError, "prerequisites_failed", err.Error())
		return
	}
	ok(c, checks)
}

func (s *Server) serverHost(c *gin.Context) {
	host, _, err := cachedAs(s, c, cacheKey(cacheKeyServerPrefix, "host"), 5*time.Second, func(ctx context.Context) (server.HostCapabilities, error) {
		return s.server.HostCapabilities(ctx), nil
	})
	if err != nil {
		fail(c, http.StatusInternalServerError, "server_host_failed", err.Error())
		return
	}
	ok(c, host)
}

func (s *Server) getRuntime(c *gin.Context) {
	mode, err := s.server.RuntimeMode(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, "runtime_read_failed", err.Error())
		return
	}
	ok(c, gin.H{"mode": mode})
}

func (s *Server) putRuntime(c *gin.Context) {
	var req struct {
		Mode string `json:"mode"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	if err := s.server.SetRuntimeMode(c.Request.Context(), req.Mode); err != nil {
		fail(c, http.StatusBadRequest, "runtime_write_failed", err.Error())
		return
	}
	s.invalidateServerCaches()
	ok(c, gin.H{"mode": req.Mode})
}

func (s *Server) importServerDirectory(c *gin.Context) {
	var req struct {
		Path string `json:"path"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	result, err := s.server.ImportServerDirectory(c.Request.Context(), req.Path)
	if err != nil {
		fail(c, http.StatusBadRequest, "server_import_failed", err.Error())
		return
	}
	s.invalidateServerCaches()
	ok(c, result)
}

func (s *Server) serverDockerPlan(c *gin.Context) {
	source := c.DefaultQuery("source", "auto")
	plan, _, err := cachedAs(s, c, cacheKey(cacheKeyServerPrefix, "docker-plan", source), 60*time.Second, func(ctx context.Context) (server.DockerInstallPlan, error) {
		return s.server.DockerInstallPlan(ctx, source)
	})
	if err != nil {
		fail(c, http.StatusInternalServerError, "docker_plan_failed", err.Error())
		return
	}
	ok(c, plan)
}

func (s *Server) serverDockerInstall(c *gin.Context) {
	var req server.DockerInstallRequest
	if err := c.ShouldBindJSON(&req); err != nil && !errors.Is(err, io.EOF) {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	j, err := s.server.InstallDocker(c.Request.Context(), req)
	if err != nil {
		var installErr *server.DockerInstallError
		if errors.As(err, &installErr) {
			fail(c, installErr.Status, installErr.Code, installErr.Msg)
			return
		}
		fail(c, http.StatusInternalServerError, "docker_install_failed", err.Error())
		return
	}
	s.invalidateServerCaches()
	accepted(c, j)
}

func (s *Server) serverDockerMirrorsPlan(c *gin.Context) {
	mirror := c.DefaultQuery("mirror", "auto")
	plan, _, err := cachedAs(s, c, cacheKey(cacheKeyServerPrefix, "docker-mirror-plan", mirror), 60*time.Second, func(ctx context.Context) (server.DockerMirrorPlan, error) {
		return s.server.DockerMirrorPlan(ctx, mirror)
	})
	if err != nil {
		fail(c, http.StatusInternalServerError, "docker_mirror_plan_failed", err.Error())
		return
	}
	ok(c, plan)
}

func (s *Server) serverDockerMirrorsConfigure(c *gin.Context) {
	var req server.DockerMirrorRequest
	if err := c.ShouldBindJSON(&req); err != nil && !errors.Is(err, io.EOF) {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	j, err := s.server.ConfigureDockerMirrors(c.Request.Context(), req)
	if err != nil {
		var installErr *server.DockerInstallError
		if errors.As(err, &installErr) {
			fail(c, installErr.Status, installErr.Code, installErr.Msg)
			return
		}
		fail(c, http.StatusInternalServerError, "docker_mirror_configure_failed", err.Error())
		return
	}
	s.invalidateServerCaches()
	accepted(c, j)
}

func (s *Server) serverBootstrap(c *gin.Context) {
	j, err := s.server.Bootstrap(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, "bootstrap_failed", err.Error())
		return
	}
	s.invalidateServerCaches()
	accepted(c, j)
}

// Discrete sizes keep list queries on a bounded set of cache keys.
var (
	logTailSteps        = []int{50, 100, 200, 500, 1000, 2000, 5000}
	monitorHistorySteps = []int{30, 60, 120, 240, 480, 1000}
)

// normalizeCacheLimit snaps a requested size to the smallest step that is at
// least as large, so a response never holds fewer rows than the caller asked
// for. Sizes outside the supported range fall back to fallback.
func normalizeCacheLimit(requested int, steps []int, fallback int) int {
	if requested <= 0 || requested > steps[len(steps)-1] {
		return fallback
	}
	for _, step := range steps {
		if requested <= step {
			return step
		}
	}
	return fallback
}

func (s *Server) serverLogs(c *gin.Context) {
	tail, _ := strconv.Atoi(c.DefaultQuery("tail", "200"))
	query := server.LogQuery{
		Channel: c.Query("channel"),
		Tail:    normalizeCacheLimit(tail, logTailSteps, 200),
		Search:  c.Query("search"),
		Level:   c.Query("level"),
		Since:   c.Query("since"),
	}
	logs, _, err := cachedAs(s, c, cacheKey(cacheKeyServerPrefix, "logs", query.Channel, query.Tail, query.Search, query.Level, query.Since), 2*time.Second, func(ctx context.Context) (server.LogResult, error) {
		return s.server.Logs(ctx, query)
	})
	if err != nil {
		fail(c, http.StatusInternalServerError, "server_logs_failed", err.Error())
		return
	}
	ok(c, logs)
}

func (s *Server) monitorSnapshot(c *gin.Context) {
	snapshot, _, err := cachedAs(s, c, cacheKey(cacheKeyServerPrefix, "monitor-snapshot"), 2*time.Second, s.monitor.Snapshot)
	if err != nil {
		fail(c, http.StatusInternalServerError, "monitor_snapshot_failed", err.Error())
		return
	}
	ok(c, snapshot)
}

func (s *Server) monitorHistory(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "120"))
	limit = normalizeCacheLimit(limit, monitorHistorySteps, 120)
	history, _, err := cachedAs(s, c, cacheKey(cacheKeyServerPrefix, "monitor-history", limit), 5*time.Second, func(ctx context.Context) ([]db.MonitorSample, error) {
		return s.monitor.History(ctx, limit)
	})
	if err != nil {
		fail(c, http.StatusInternalServerError, "monitor_history_failed", err.Error())
		return
	}
	ok(c, history)
}

func (s *Server) serverMetrics(c *gin.Context) {
	metrics, status, err := cachedAs(s, c, cacheKey(cacheKeyServerPrefix, "metrics"), 2*time.Second, func(ctx context.Context) (gin.H, error) {
		resp, err := s.palworldRESTRead().Do(ctx, http.MethodGet, "metrics", nil)
		if err == nil {
			return normalizeRESTMetrics(resp.Body), nil
		}

		metrics := gin.H{
			"server_fps":      0,
			"current_players": 0,
			"max_players":     32,
			"uptime":          0,
			"total_pals":      0,
			"active_bases":    0,
			"frame_time":      0,
			"source":          "monitor_sample",
			"rest_healthy":    false,
			"error":           err.Error(),
		}
		if samples, sampleErr := s.store.ListMonitorSamples(ctx, 1); sampleErr == nil && len(samples) > 0 {
			sample := samples[0]
			metrics["current_players"] = sample.CurrentPlayers
			if sample.MaxPlayers > 0 {
				metrics["max_players"] = sample.MaxPlayers
			}
			metrics["rest_healthy"] = sample.RESTHealthy
			metrics["unavailable_reason"] = sample.UnavailableReason
		}
		return metrics, nil
	})
	if err != nil {
		fail(c, http.StatusInternalServerError, "server_metrics_failed", err.Error())
		return
	}
	if status == cacheStatusStale {
		// metrics is shared with every other reader of the cache entry, so it
		// must never be written to directly.
		staleMetrics := make(gin.H, len(metrics)+1)
		for key, value := range metrics {
			staleMetrics[key] = value
		}
		staleMetrics["stale"] = true
		metrics = staleMetrics
	}
	ok(c, metrics)
}

func (s *Server) serverInstall(c *gin.Context) {
	j, err := s.server.Install(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, "install_failed", err.Error())
		return
	}
	s.invalidateServerCaches()
	accepted(c, j)
}

func (s *Server) serverUpdate(c *gin.Context) {
	j, err := s.server.UpdateWithPreUpdate(c.Request.Context(), s.preUpdateHook())
	if err != nil {
		fail(c, http.StatusInternalServerError, "update_failed", err.Error())
		return
	}
	s.invalidateServerCaches()
	accepted(c, j)
}

func (s *Server) serverUpdateIfNeeded(c *gin.Context) {
	j, err := s.server.UpdateIfNeeded(c.Request.Context(), s.preUpdateHook())
	if err != nil {
		fail(c, http.StatusInternalServerError, "smart_update_failed", err.Error())
		return
	}
	s.invalidateServerCaches()
	accepted(c, j)
}

func (s *Server) serverVersion(c *gin.Context) {
	info, err := s.server.VersionInfo(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, "version_read_failed", err.Error())
		return
	}
	status, statusErr := s.server.Status(c.Request.Context())
	if statusErr == nil && status.Container.Status == "running" {
		if response, restErr := s.palworldRESTRead().Do(c.Request.Context(), http.MethodGet, "info", nil); restErr == nil {
			if body, bodyOK := response.Body.(map[string]any); bodyOK {
				if gameVersion, versionOK := body["version"]; versionOK {
					info = s.server.WithGameVersion(c.Request.Context(), info, fmt.Sprint(gameVersion))
				}
			}
		}
	}
	ok(c, info)
}

func (s *Server) serverVersionCheck(c *gin.Context) {
	j, err := s.server.CheckVersion(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, "version_check_failed", err.Error())
		return
	}
	accepted(c, j)
}

func (s *Server) serverStart(c *gin.Context) {
	if err := s.server.Start(c.Request.Context()); err != nil {
		fail(c, http.StatusInternalServerError, "start_failed", err.Error())
		return
	}
	s.invalidateServerCaches()
	ok(c, gin.H{"status": "started"})
}

func (s *Server) serverStop(c *gin.Context) {
	if err := s.server.Stop(c.Request.Context()); err != nil {
		fail(c, http.StatusInternalServerError, "stop_failed", err.Error())
		return
	}
	s.invalidateServerCaches()
	ok(c, gin.H{"status": "stopped"})
}

func (s *Server) serverRestart(c *gin.Context) {
	if err := s.server.Restart(c.Request.Context()); err != nil {
		fail(c, http.StatusInternalServerError, "restart_failed", err.Error())
		return
	}
	s.invalidateServerCaches()
	s.invalidateServerSaveIndex()
	ok(c, gin.H{"status": "restarted"})
}

func (s *Server) serverSafeRestart(c *gin.Context) {
	var req struct {
		WaitTime int    `json:"waittime"`
		Message  string `json:"message"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	j, err := s.server.SafeRestart(c.Request.Context(), req.WaitTime, req.Message, func(ctx context.Context, wait int, message string) error {
		client := s.palworldREST()
		if _, err := client.Do(ctx, http.MethodPost, "save", nil); err != nil {
			return err
		}
		_, err := client.Do(ctx, http.MethodPost, "shutdown", gin.H{"waittime": wait, "message": message})
		return err
	})
	if err != nil {
		fail(c, http.StatusBadRequest, "safe_restart_failed", err.Error())
		return
	}
	s.invalidateServerCaches()
	s.invalidateServerSaveIndex()
	accepted(c, j)
}

func (s *Server) serverForceStop(c *gin.Context) {
	if err := s.server.Stop(c.Request.Context()); err != nil {
		fail(c, http.StatusInternalServerError, "server_force_stop_failed", err.Error())
		return
	}
	s.invalidateServerCaches()
	status, statusErr := s.server.Status(c.Request.Context())
	if statusErr != nil {
		ok(c, gin.H{"status": "stopped", "status_error": statusErr.Error()})
		return
	}
	ok(c, gin.H{"status": "stopped", "server": status})
}

func (s *Server) getStartup(c *gin.Context) {
	ctx := c.Request.Context()
	startup, err := s.server.StartupConfig(ctx)
	if err != nil {
		fail(c, http.StatusInternalServerError, "startup_read_failed", err.Error())
		return
	}
	room, err := s.server.StartupRoom(ctx)
	if err != nil {
		fail(c, http.StatusInternalServerError, "startup_read_failed", err.Error())
		return
	}
	s.respondStartup(c, startup, room)
}

func (s *Server) putStartup(c *gin.Context) {
	ctx := c.Request.Context()
	startup, err := s.server.StartupConfig(ctx)
	if err != nil {
		fail(c, http.StatusInternalServerError, "startup_read_failed", err.Error())
		return
	}
	request := struct {
		server.StartupConfig
		server.StartupRoomUpdate
	}{StartupConfig: startup}
	if err := c.ShouldBindJSON(&request); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	issues := request.StartupConfig.Validate()
	if hasServerValidationErrors(issues) {
		fail(c, http.StatusBadRequest, "startup_invalid", "startup config has validation errors")
		return
	}
	saved, room, err := s.server.SaveStartupConfig(ctx, request.StartupConfig, request.StartupRoomUpdate)
	if err != nil {
		fail(c, http.StatusBadRequest, "startup_write_failed", err.Error())
		return
	}
	s.invalidateServerCaches()
	s.respondStartup(c, saved, room)
}

func (s *Server) respondStartup(c *gin.Context, startup server.StartupConfig, room server.StartupRoom) {
	ok(c, struct {
		Startup server.StartupConfig     `json:"startup"`
		Args    []string                 `json:"args"`
		Issues  []server.ValidationIssue `json:"issues"`
		server.StartupRoom
	}{startup, startup.Args(s.cfg), startup.Validate(), room})
}

func (s *Server) initializeConfig(c *gin.Context) {
	if err := s.server.InitializeConfig(c.Request.Context()); err != nil {
		fail(c, http.StatusInternalServerError, "config_init_failed", err.Error())
		return
	}
	s.invalidateServerCaches()
	ok(c, gin.H{"path": s.cfg.PalWorldSettingsPath()})
}

func (s *Server) serverBackup(c *gin.Context) {
	j, err := s.server.Backup(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, "backup_failed", err.Error())
		return
	}
	accepted(c, j)
}

func (s *Server) listBackups(c *gin.Context) {
	backups, err := s.server.ListBackups()
	if err != nil {
		fail(c, http.StatusInternalServerError, "backups_list_failed", err.Error())
		return
	}
	ok(c, backups)
}

func (s *Server) restoreBackup(c *gin.Context) {
	j, err := s.server.RestoreBackup(c.Request.Context(), c.Param("name"))
	if err != nil {
		fail(c, http.StatusBadRequest, "backup_restore_failed", err.Error())
		return
	}
	accepted(c, j)
}

func (s *Server) downloadBackup(c *gin.Context) {
	path, err := s.server.BackupDownloadPath(c.Param("name"))
	if err != nil {
		fail(c, http.StatusBadRequest, "backup_download_failed", err.Error())
		return
	}
	c.FileAttachment(path, filepath.Base(path))
}

func (s *Server) deleteBackup(c *gin.Context) {
	if err := s.server.DeleteBackup(c.Param("name")); err != nil {
		fail(c, http.StatusBadRequest, "backup_delete_failed", err.Error())
		return
	}
	ok(c, gin.H{"deleted": true})
}

func (s *Server) verifyBackup(c *gin.Context) {
	result, err := s.server.VerifyBackup(c.Param("name"))
	if err != nil {
		fail(c, http.StatusBadRequest, "backup_verify_failed", err.Error())
		return
	}
	ok(c, result)
}

func (s *Server) getPalworldConfig(c *gin.Context) {
	if err := s.cleanupExpiredConfigDrafts(c.Request.Context()); err != nil {
		fail(c, http.StatusInternalServerError, "config_draft_cleanup_failed", err.Error())
		return
	}
	snapshot, err := server.ReadPalworldConfigSnapshot(s.cfg.PalWorldSettingsPath())
	if err != nil {
		fail(c, http.StatusInternalServerError, "config_read_failed", err.Error())
		return
	}
	ok(c, s.palworldConfigResponse(c.Request.Context(), snapshot.Document, snapshot.Revision, nil))
}

func (s *Server) updatePalworldConfig(c *gin.Context) {
	if err := s.cleanupExpiredConfigDrafts(c.Request.Context()); err != nil {
		fail(c, http.StatusInternalServerError, "config_draft_cleanup_failed", err.Error())
		return
	}
	request, err := decodePalworldConfigUpdate(c)
	if err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	snapshot, err := server.ReadPalworldConfigSnapshot(s.cfg.PalWorldSettingsPath())
	if err != nil {
		fail(c, http.StatusInternalServerError, "config_read_failed", err.Error())
		return
	}
	next, modified, err := mergePalworldConfigUpdate(snapshot.Document, request)
	if err != nil {
		fail(c, http.StatusBadRequest, "config_invalid", err.Error())
		return
	}
	issues := palconfig.Validate(next)
	if hasPalconfigErrors(issues) {
		fail(c, http.StatusBadRequest, "config_invalid", "palworld config has validation errors")
		return
	}
	draft, err := s.createPalworldConfigDraft(c.Request.Context(), palconfig.Document{Settings: next, RawValues: snapshot.Document.RawValues}, modified, snapshot.Revision)
	if err != nil {
		fail(c, http.StatusInternalServerError, "config_draft_create_failed", err.Error())
		return
	}
	ok(c, s.palworldConfigResponse(c.Request.Context(), palconfig.Document{Settings: next}, snapshot.Revision, &draft))
}

func (s *Server) getPalworldConfigSchema(c *gin.Context) {
	ok(c, gin.H{"version": palconfig.SchemaVersion, "fields": palconfig.Schema()})
}

func (s *Server) validatePalworldConfig(c *gin.Context) {
	request, err := decodePalworldConfigUpdate(c)
	if err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	current, err := palconfig.ReadDocument(s.cfg.PalWorldSettingsPath())
	if err != nil {
		fail(c, http.StatusInternalServerError, "config_read_failed", err.Error())
		return
	}
	next, _, err := mergePalworldConfigUpdate(current, request)
	if err != nil {
		fail(c, http.StatusBadRequest, "config_invalid", err.Error())
		return
	}
	issues := palconfig.Validate(next)
	ok(c, gin.H{"issues": issues, "valid": !hasPalconfigErrors(issues)})
}

func (s *Server) palGet(path string) gin.HandlerFunc {
	return func(c *gin.Context) {
		resp, err := s.palworldRESTRead().Do(c.Request.Context(), http.MethodGet, path, nil)
		if err != nil {
			fail(c, http.StatusBadGateway, "palworld_api_failed", err.Error())
			return
		}
		ok(c, resp)
	}
}

func (s *Server) serverGameData(c *gin.Context) {
	timeout := time.Duration(s.cfg.PalworldGameDataTimeoutMS) * time.Millisecond
	if timeout <= 0 {
		timeout = 3 * time.Second
	}
	maxBytes := s.cfg.PalworldGameDataMaxBytes
	if maxBytes <= 0 {
		maxBytes = 16 * 1024 * 1024
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), timeout)
	defer cancel()
	response, err := s.palworldREST().DoWithLimit(ctx, http.MethodGet, "game-data", nil, maxBytes)
	if errors.Is(err, palrest.ErrResponseTooLarge) {
		fail(c, http.StatusBadGateway, "palworld_game_data_too_large", err.Error())
		return
	}
	if err != nil {
		fail(c, http.StatusBadGateway, "palworld_game_data_failed", err.Error())
		return
	}
	ok(c, response.Body)
}

func (s *Server) palPost(path string) gin.HandlerFunc {
	return func(c *gin.Context) {
		var payload any
		if c.Request.ContentLength > 0 {
			if err := c.ShouldBindJSON(&payload); err != nil {
				fail(c, http.StatusBadRequest, "invalid_json", err.Error())
				return
			}
		}
		resp, err := s.palworldREST().Do(c.Request.Context(), http.MethodPost, path, payload)
		if err != nil {
			fail(c, http.StatusBadGateway, "palworld_api_failed", err.Error())
			return
		}
		if path == "save" {
			s.invalidateServerSaveIndex()
		}
		ok(c, resp)
	}
}

func (s *Server) palworldREST() palrest.Client {
	settings, err := palconfig.Read(s.cfg.PalWorldSettingsPath())
	if err != nil {
		settings = nil
	}
	return s.palworldRESTForSettings(settings)
}

func (s *Server) palworldRESTForSettings(settings palconfig.Settings) palrest.Client {
	client := s.palrest
	if port := strings.TrimSpace(settings["RESTAPIPort"]); port != "" {
		client.BaseURL = restBaseURLWithPort(client.BaseURL, port)
	}
	if settings != nil {
		client.Password = settings["AdminPassword"]
	}
	if strings.TrimSpace(client.BaseURL) == "" {
		client.BaseURL = fmt.Sprintf("http://127.0.0.1:%d/v1/api", s.cfg.RESTPort)
	}
	return client
}

func restBaseURLWithPort(baseURL string, port string) string {
	if _, err := strconv.Atoi(port); err != nil {
		return strings.TrimRight(baseURL, "/")
	}
	baseURL = strings.TrimSpace(baseURL)
	if baseURL == "" {
		return "http://" + net.JoinHostPort("127.0.0.1", port) + "/v1/api"
	}
	parsed, err := url.Parse(baseURL)
	if err != nil || parsed.Host == "" {
		return strings.TrimRight(baseURL, "/")
	}
	host := parsed.Hostname()
	if host == "" {
		host = "127.0.0.1"
	}
	parsed.Host = net.JoinHostPort(host, port)
	return strings.TrimRight(parsed.String(), "/")
}

func normalizeRESTMetrics(body any) gin.H {
	data, _ := body.(map[string]any)
	out := gin.H{
		"server_fps":      metricNumber(data, "server_fps", "serverFPS", "serverfps", "serverFps"),
		"current_players": int(metricNumber(data, "current_players", "currentPlayerNum", "currentplayernum", "players")),
		"max_players":     int(metricNumber(data, "max_players", "maxPlayerNum", "maxplayernum")),
		"uptime":          int(metricNumber(data, "uptime", "uptime_seconds")),
		"total_pals":      int(metricNumber(data, "total_pals", "pals")),
		"active_bases":    int(metricNumber(data, "active_bases", "bases", "basecampnum")),
		"days":            int(metricNumber(data, "days")),
		"frame_time":      metricNumber(data, "frame_time", "frameTime", "frametime", "server_frame_time", "serverFrameTime", "serverframetime"),
		"source":          "palworld_rest",
		"rest_healthy":    true,
	}
	if body != nil {
		out["raw"] = body
	}
	return out
}

func metricNumber(data map[string]any, keys ...string) float64 {
	if data == nil {
		return 0
	}
	for _, key := range keys {
		value, ok := data[key]
		if !ok {
			continue
		}
		switch v := value.(type) {
		case float64:
			return v
		case float32:
			return float64(v)
		case int:
			return float64(v)
		case int64:
			return float64(v)
		case json.Number:
			if parsed, err := v.Float64(); err == nil {
				return parsed
			}
		case string:
			if parsed, err := strconv.ParseFloat(strings.TrimSpace(v), 64); err == nil {
				return parsed
			}
		}
	}
	return 0
}

func (s *Server) preUpdateHook() func(context.Context) error {
	return func(ctx context.Context) error {
		client := s.palworldREST()
		if _, err := client.Do(ctx, http.MethodPost, "announce", gin.H{"message": "Server update starting soon. Saving world and stopping server."}); err != nil {
			return fmt.Errorf("announce before update failed: %w", err)
		}
		if _, err := client.Do(ctx, http.MethodPost, "save", nil); err != nil {
			return fmt.Errorf("save before update failed: %w", err)
		}
		return nil
	}
}

func hasServerValidationErrors(issues []server.ValidationIssue) bool {
	for _, issue := range issues {
		if issue.Severity == "error" {
			return true
		}
	}
	return false
}

func hasPalconfigErrors(issues []palconfig.ValidationIssue) bool {
	for _, issue := range issues {
		if issue.Severity == "error" {
			return true
		}
	}
	return false
}
