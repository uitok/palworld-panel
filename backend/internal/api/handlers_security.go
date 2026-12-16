package api

import (
	"database/sql"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"palpanel/internal/db"
)

func (s *Server) listPlayerBans(c *gin.Context) {
	items, err := s.store.ListPlayerAccess(c.Request.Context(), "ban")
	if err != nil {
		fail(c, http.StatusInternalServerError, "bans_list_failed", err.Error())
		return
	}
	if items == nil {
		items = []db.PlayerAccessEntry{}
	}
	ok(c, items)
}

func (s *Server) addPlayerBan(c *gin.Context) {
	var req db.PlayerAccessEntry
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	req.SteamID = strings.TrimSpace(req.SteamID)
	if req.SteamID == "" {
		fail(c, http.StatusBadRequest, "steam_id_required", "steam_id is required")
		return
	}
	if err := s.store.UpsertPlayerAccess(c.Request.Context(), "ban", req); err != nil {
		fail(c, http.StatusInternalServerError, "ban_write_failed", err.Error())
		return
	}
	ok(c, req)
}

func (s *Server) deletePlayerBan(c *gin.Context) {
	if err := s.store.DeletePlayerAccess(c.Request.Context(), "ban", c.Param("steam_id")); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			fail(c, http.StatusNotFound, "ban_not_found", "ban entry not found")
			return
		}
		fail(c, http.StatusInternalServerError, "ban_delete_failed", err.Error())
		return
	}
	ok(c, gin.H{"deleted": true})
}

func (s *Server) listPlayerWhitelist(c *gin.Context) {
	items, err := s.store.ListPlayerAccess(c.Request.Context(), "whitelist")
	if err != nil {
		fail(c, http.StatusInternalServerError, "whitelist_list_failed", err.Error())
		return
	}
	if items == nil {
		items = []db.PlayerAccessEntry{}
	}
	ok(c, items)
}

func (s *Server) putPlayerWhitelist(c *gin.Context) {
	var req struct {
		Players []db.PlayerAccessEntry `json:"players"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	for i := range req.Players {
		req.Players[i].SteamID = strings.TrimSpace(req.Players[i].SteamID)
	}
	if err := s.store.ReplacePlayerAccess(c.Request.Context(), "whitelist", req.Players); err != nil {
		fail(c, http.StatusBadRequest, "whitelist_write_failed", err.Error())
		return
	}
	ok(c, gin.H{"players": req.Players})
}

func (s *Server) kickPlayer(c *gin.Context) {
	userID := strings.TrimSpace(c.Param("id"))
	if userID == "" {
		fail(c, http.StatusBadRequest, "player_id_required", "player id is required")
		return
	}
	payload, err := playerActionPayload(c, userID)
	if err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	resp, err := s.palworldREST().Do(c.Request.Context(), http.MethodPost, "kick", payload)
	if err != nil {
		fail(c, http.StatusBadGateway, "palworld_kick_failed", err.Error())
		return
	}
	ok(c, gin.H{"player_id": userID, "palworld": resp})
}

func (s *Server) banPlayer(c *gin.Context) {
	userID := strings.TrimSpace(c.Param("id"))
	if userID == "" {
		fail(c, http.StatusBadRequest, "player_id_required", "player id is required")
		return
	}
	payload, err := playerActionPayload(c, userID)
	if err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	resp, err := s.palworldREST().Do(c.Request.Context(), http.MethodPost, "ban", payload)
	if err != nil {
		fail(c, http.StatusBadGateway, "palworld_ban_failed", err.Error())
		return
	}
	entry := db.PlayerAccessEntry{
		SteamID:  userID,
		Nickname: stringFromMap(payload, "nickname"),
		Reason:   stringFromMap(payload, "reason"),
	}
	if err := s.store.UpsertPlayerAccess(c.Request.Context(), "ban", entry); err != nil {
		fail(c, http.StatusInternalServerError, "ban_record_failed", err.Error())
		return
	}
	ok(c, gin.H{"player_id": userID, "palworld": resp, "ban": entry})
}

func (s *Server) unbanPlayer(c *gin.Context) {
	userID := strings.TrimSpace(c.Param("id"))
	if userID == "" {
		fail(c, http.StatusBadRequest, "player_id_required", "player id is required")
		return
	}
	payload, err := playerActionPayload(c, userID)
	if err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	resp, err := s.palworldREST().Do(c.Request.Context(), http.MethodPost, "unban", payload)
	if err != nil {
		fail(c, http.StatusBadGateway, "palworld_unban_failed", err.Error())
		return
	}
	if err := s.store.DeletePlayerAccess(c.Request.Context(), "ban", userID); err != nil && !errors.Is(err, sql.ErrNoRows) {
		fail(c, http.StatusInternalServerError, "ban_record_delete_failed", err.Error())
		return
	}
	ok(c, gin.H{"player_id": userID, "palworld": resp, "deleted": true})
}

func (s *Server) palDefenderReleases(c *gin.Context) {
	releases, err := s.defender.Releases(c.Request.Context())
	if err != nil {
		fail(c, http.StatusBadGateway, "paldefender_releases_failed", err.Error())
		return
	}
	ok(c, releases)
}

func (s *Server) palDefenderStatus(c *gin.Context) {
	status, err := s.defender.Status(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, "paldefender_status_failed", err.Error())
		return
	}
	ok(c, status)
}

func (s *Server) palDefenderCapabilities(c *gin.Context) {
	report, err := s.defender.Capabilities(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, "paldefender_capabilities_failed", err.Error())
		return
	}
	ok(c, report)
}

func (s *Server) palDefenderInstall(c *gin.Context) {
	j, err := s.defender.Install(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, "paldefender_install_failed", err.Error())
		return
	}
	accepted(c, j)
}

func (s *Server) palDefenderInstallArchive(c *gin.Context) {
	const maxUploadBytes = 64 << 20
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxUploadBytes+1024*1024)
	fileHeader, err := c.FormFile("file")
	if err != nil {
		fail(c, http.StatusBadRequest, "archive_required", "multipart file field 'file' is required")
		return
	}
	file, err := fileHeader.Open()
	if err != nil {
		fail(c, http.StatusBadRequest, "archive_open_failed", err.Error())
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxUploadBytes+1))
	if err != nil {
		fail(c, http.StatusBadRequest, "archive_read_failed", err.Error())
		return
	}
	status, err := s.defender.InstallArchive(c.Request.Context(), fileHeader.Filename, data)
	if err != nil {
		fail(c, http.StatusBadRequest, "paldefender_install_archive_failed", err.Error())
		return
	}
	ok(c, status)
}

func (s *Server) palDefenderUpdate(c *gin.Context) {
	j, err := s.defender.Update(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, "paldefender_update_failed", err.Error())
		return
	}
	accepted(c, j)
}

func (s *Server) palDefenderRollback(c *gin.Context) {
	status, err := s.defender.Rollback(c.Request.Context())
	if err != nil {
		fail(c, http.StatusBadRequest, "paldefender_rollback_failed", err.Error())
		return
	}
	ok(c, status)
}

func (s *Server) palDefenderDisable(c *gin.Context) {
	status, err := s.defender.Disable(c.Request.Context())
	if err != nil {
		fail(c, http.StatusBadRequest, "paldefender_disable_failed", err.Error())
		return
	}
	ok(c, status)
}

func (s *Server) palDefenderEnable(c *gin.Context) {
	status, err := s.defender.Enable(c.Request.Context())
	if err != nil {
		fail(c, http.StatusBadRequest, "paldefender_enable_failed", err.Error())
		return
	}
	ok(c, status)
}

func (s *Server) palDefenderGetConfig(c *gin.Context) {
	cfg, err := s.defender.ReadConfig()
	if err != nil {
		fail(c, http.StatusInternalServerError, "paldefender_config_read_failed", err.Error())
		return
	}
	ok(c, cfg)
}

func (s *Server) palDefenderPutConfig(c *gin.Context) {
	var cfg map[string]any
	if err := c.ShouldBindJSON(&cfg); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	saved, err := s.defender.WriteConfig(cfg)
	if err != nil {
		fail(c, http.StatusInternalServerError, "paldefender_config_write_failed", err.Error())
		return
	}
	ok(c, saved)
}

func (s *Server) palDefenderApplyPreset(c *gin.Context) {
	var req struct {
		Name string `json:"name"`
	}
	_ = c.ShouldBindJSON(&req)
	cfg, err := s.defender.ApplyPreset(req.Name)
	if err != nil {
		fail(c, http.StatusBadRequest, "paldefender_preset_failed", err.Error())
		return
	}
	ok(c, cfg)
}

func (s *Server) palDefenderRESTToken(c *gin.Context) {
	var req struct {
		Name        string   `json:"name"`
		Permissions []string `json:"permissions"`
	}
	_ = c.ShouldBindJSON(&req)
	token, err := s.defender.CreateRESTToken(c.Request.Context(), req.Name, req.Permissions)
	if err != nil {
		fail(c, http.StatusInternalServerError, "paldefender_token_failed", err.Error())
		return
	}
	ok(c, token)
}

func (s *Server) palDefenderReloadConfig(c *gin.Context) {
	if err := s.defender.ReloadConfig(c.Request.Context()); err != nil {
		fail(c, http.StatusBadGateway, "paldefender_reload_failed", err.Error())
		return
	}
	ok(c, gin.H{"reloaded": true})
}

func playerActionPayload(c *gin.Context, userID string) (map[string]any, error) {
	payload := map[string]any{"userid": userID}
	if c.Request.ContentLength > 0 {
		var raw map[string]any
		if err := c.ShouldBindJSON(&raw); err != nil {
			return nil, err
		}
		for _, key := range []string{"nickname", "reason", "message"} {
			if value, ok := raw[key]; ok {
				payload[key] = value
			}
		}
	}
	if _, hasMessage := payload["message"]; !hasMessage {
		if reason := stringFromMap(payload, "reason"); reason != "" {
			payload["message"] = reason
		}
	}
	return payload, nil
}

func stringFromMap(payload map[string]any, key string) string {
	value, ok := payload[key]
	if !ok || value == nil {
		return ""
	}
	if s, ok := value.(string); ok {
		return strings.TrimSpace(s)
	}
	return strings.TrimSpace(fmt.Sprint(value))
}
