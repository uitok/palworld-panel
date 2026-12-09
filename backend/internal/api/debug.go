package api

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

type debugLoggingUpdate struct {
	Enabled bool `json:"enabled"`
}

func (s *Server) debugLoggingStatus(c *gin.Context) {
	logger := s.cfg.DebugLogger()
	if logger == nil {
		ok(c, gin.H{
			"enabled":   false,
			"path":      s.cfg.DebugLogPath(),
			"size":      0,
			"max_bytes": 20 * 1024 * 1024,
			"max_files": 5,
		})
		return
	}
	ok(c, logger.Status())
}

func (s *Server) putDebugLogging(c *gin.Context) {
	logger := s.cfg.DebugLogger()
	if logger == nil {
		fail(c, http.StatusServiceUnavailable, "debug_logging_unavailable", "debug logging is unavailable")
		return
	}
	var request debugLoggingUpdate
	if err := c.ShouldBindJSON(&request); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	status, err := s.cfg.RuntimeConfig().SetDebugLogging(c.Request.Context(), s.store, request.Enabled)
	if err != nil {
		fail(c, http.StatusInternalServerError, "debug_logging_update_failed", err.Error())
		return
	}
	ok(c, status)
}
