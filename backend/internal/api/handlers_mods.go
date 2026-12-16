package api

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"palpanel/internal/mods"
)

func (s *Server) listMods(c *gin.Context) {
	list, err := s.mods.List(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, "mods_list_failed", err.Error())
		return
	}
	ok(c, list)
}

func (s *Server) scanLocalMods(c *gin.Context) {
	result, err := s.mods.ScanLocal(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, "mods_local_scan_failed", err.Error())
		return
	}
	ok(c, result)
}

func (s *Server) actOnLocalModFinding(c *gin.Context) {
	var request mods.LocalModActionRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		fail(c, http.StatusBadRequest, "invalid_local_action", err.Error())
		return
	}
	result, err := s.mods.ActOnLocalFinding(c.Request.Context(), c.Param("id"), request)
	if err != nil {
		var actionErr mods.LocalModActionError
		if errors.As(err, &actionErr) {
			status := http.StatusConflict
			switch actionErr.Code {
			case "invalid_local_action", "local_action_confirmation_required":
				status = http.StatusBadRequest
			case "local_scan_failed", "local_ignore_failed", "local_import_staging_failed", "local_import_copy_failed", "local_import_failed", "local_repair_failed", "local_delete_failed", "local_rescan_failed":
				status = http.StatusInternalServerError
			}
			fail(c, status, actionErr.Code, actionErr.Error())
			return
		}
		fail(c, http.StatusInternalServerError, "local_action_failed", err.Error())
		return
	}
	ok(c, result)
}

func (s *Server) workshopStatus(c *gin.Context) {
	ok(c, gin.H{
		"configured": s.cfg.SteamWebAPIKeyConfigured(),
		"key_source": s.cfg.SteamWebAPIKeySourceName(),
		"app_id":     s.cfg.WorkshopAppID,
	})
}

func (s *Server) searchWorkshopMods(c *gin.Context) {
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "24"))
	params := mods.WorkshopSearchParams{
		Query:    c.Query("q"),
		Sort:     c.DefaultQuery("sort", "popular"),
		Cursor:   c.Query("cursor"),
		PageSize: pageSize,
		Tags:     queryTags(c.Query("tags")),
	}
	result, err := s.mods.SearchWorkshop(c.Request.Context(), params)
	if err != nil {
		failWorkshop(c, err)
		return
	}
	ok(c, result)
}

func (s *Server) workshopPreview(c *gin.Context) {
	data, contentType, err := s.mods.FetchWorkshopPreview(c.Request.Context(), c.Query("url"))
	if err != nil {
		failWorkshop(c, err)
		return
	}
	c.Header("Cache-Control", "private, max-age=3600")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Data(http.StatusOK, contentType, data)
}

func (s *Server) getWorkshopMod(c *gin.Context) {
	item, err := s.mods.WorkshopDetail(c.Request.Context(), c.Param("id"))
	if err != nil {
		failWorkshop(c, err)
		return
	}
	translation, err := s.ai.Cached(c.Request.Context(), item.ID, item.Summary)
	if err != nil {
		fail(c, http.StatusInternalServerError, "ai_translation_cache_read_failed", err.Error())
		return
	}
	item.Translation = translation
	ok(c, item)
}

func (s *Server) uploadMod(c *gin.Context) {
	if s.cfg.MaxUploadBytes > 0 {
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, s.cfg.MaxUploadBytes)
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		fail(c, http.StatusBadRequest, "upload_missing_file", err.Error())
		return
	}
	if s.cfg.MaxUploadBytes > 0 && header.Size > s.cfg.MaxUploadBytes {
		fail(c, http.StatusRequestEntityTooLarge, "upload_too_large", "uploaded mod exceeds PALPANEL_MAX_UPLOAD_MB")
		return
	}
	defer file.Close()
	enable := strings.EqualFold(c.PostForm("enable"), "true")
	mod, err := s.mods.UploadZip(c.Request.Context(), file, header.Filename, enable)
	if err != nil {
		fail(c, http.StatusBadRequest, "mod_upload_failed", err.Error())
		return
	}
	created(c, mod)
}

func (s *Server) downloadWorkshop(c *gin.Context) {
	if !s.requireWorkshopLogin(c) {
		return
	}
	var req struct {
		ItemID string `json:"item_id"`
		Enable *bool  `json:"enable"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	enable := false
	if req.Enable != nil {
		enable = *req.Enable
	}
	j, err := s.mods.DownloadWorkshop(c.Request.Context(), req.ItemID, enable)
	if err != nil {
		fail(c, http.StatusBadRequest, "workshop_failed", err.Error())
		return
	}
	accepted(c, j)
}

func queryTags(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		part = strings.TrimSpace(part)
		if part != "" {
			out = append(out, part)
		}
	}
	return out
}

func failWorkshop(c *gin.Context, err error) {
	if errors.Is(err, mods.ErrSteamAPIKeyMissing) {
		fail(c, http.StatusServiceUnavailable, "steam_api_key_missing", "Steam Web API key is not available")
		return
	}
	var steamErr mods.SteamAPIError
	if errors.As(err, &steamErr) {
		status := http.StatusBadGateway
		if steamErr.Code == "steam_timeout" {
			status = http.StatusGatewayTimeout
		}
		fail(c, status, steamErr.Code, steamErr.Error())
		return
	}
	fail(c, http.StatusBadRequest, "workshop_failed", err.Error())
}

func (s *Server) enableMod(c *gin.Context) {
	mod, err := s.mods.SetEnabled(c.Request.Context(), c.Param("id"), true)
	if errors.Is(err, sql.ErrNoRows) {
		fail(c, http.StatusNotFound, "mod_not_found", "mod not found")
		return
	}
	if err != nil {
		fail(c, http.StatusInternalServerError, "mod_enable_failed", err.Error())
		return
	}
	ok(c, mod)
}

func (s *Server) disableMod(c *gin.Context) {
	mod, err := s.mods.SetEnabled(c.Request.Context(), c.Param("id"), false)
	if errors.Is(err, sql.ErrNoRows) {
		fail(c, http.StatusNotFound, "mod_not_found", "mod not found")
		return
	}
	if err != nil {
		fail(c, http.StatusInternalServerError, "mod_disable_failed", err.Error())
		return
	}
	ok(c, mod)
}

func (s *Server) deleteMod(c *gin.Context) {
	err := s.mods.Delete(c.Request.Context(), c.Param("id"))
	if errors.Is(err, sql.ErrNoRows) {
		fail(c, http.StatusNotFound, "mod_not_found", "mod not found")
		return
	}
	if err != nil {
		fail(c, http.StatusInternalServerError, "mod_delete_failed", err.Error())
		return
	}
	ok(c, gin.H{"deleted": true})
}
