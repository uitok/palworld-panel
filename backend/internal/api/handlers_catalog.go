package api

import (
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"
)

func (s *Server) catalogSyncStatus(c *gin.Context) {
	checkRemote := strings.EqualFold(strings.TrimSpace(c.Query("check")), "true") || strings.TrimSpace(c.Query("check")) == "1"
	ok(c, s.catalog.Status(c.Request.Context(), checkRemote))
}

func (s *Server) catalogSyncLatest(c *gin.Context) {
	status, err := s.catalog.SyncLatest(c.Request.Context())
	if err != nil {
		fail(c, http.StatusBadGateway, "catalog_sync_failed", err.Error())
		return
	}
	ok(c, status)
}

func (s *Server) catalogUploadArchive(c *gin.Context) {
	const maxUploadBytes = 128 << 20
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
	status, err := s.catalog.InstallArchive(c.Request.Context(), fileHeader.Filename, data)
	if err != nil {
		fail(c, http.StatusBadRequest, "catalog_upload_failed", err.Error())
		return
	}
	ok(c, status)
}

func (s *Server) catalogReset(c *gin.Context) {
	status, err := s.catalog.Reset(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, "catalog_reset_failed", err.Error())
		return
	}
	ok(c, status)
}

func (s *Server) tryServeCatalogAsset(c *gin.Context, requested string) bool {
	cleaned := path.Clean(strings.TrimPrefix(strings.ReplaceAll(requested, "\\", "/"), "/"))
	parts := strings.Split(cleaned, "/")
	if len(parts) != 2 || (parts[0] != "pals" && parts[0] != "items" && parts[0] != "skins") {
		return false
	}
	if parts[1] == "" || parts[1] == "." || parts[1] == ".." || strings.HasPrefix(parts[1], ".") {
		return false
	}
	fullPath := filepath.Join(s.catalog.AssetsDir(), parts[0], parts[1])
	info, err := os.Stat(fullPath)
	if err != nil || info.IsDir() {
		return false
	}
	file, err := os.Open(fullPath)
	if err != nil {
		return false
	}
	defer file.Close()
	c.Header("Cache-Control", "public, max-age=3600")
	http.ServeContent(c.Writer, c.Request, info.Name(), info.ModTime(), file)
	return true
}
