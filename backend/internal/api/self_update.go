package api

import (
	"context"
	"errors"
	"log"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"palpanel/internal/buildinfo"
	"palpanel/internal/db"
	"palpanel/internal/id"
	"palpanel/internal/selfupdate"
)

func (s *Server) registerSelfUpdateRoutes(api *gin.RouterGroup) {
	service := selfupdate.New(buildinfo.Current().Version, s.cfg.RuntimeRoot, s.networkProxy)
	api.GET("/system/update/check", Require(PermServerControl), requireSelfUpdateAdmin, func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		if c.Query("local_only") == "true" {
			ok(c, service.LocalStatus())
			return
		}
		result, err := service.Check(c.Request.Context(), c.Query("mirror"))
		if err != nil {
			failSelfUpdate(c, err)
			return
		}
		ok(c, result)
	})
	api.POST("/system/update/apply", Require(PermServerControl), requireSelfUpdateAdmin, func(c *gin.Context) {
		var request selfupdate.ApplyRequest
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
		if err := c.ShouldBindJSON(&request); err != nil {
			fail(c, http.StatusBadRequest, "invalid_json", "invalid update request")
			return
		}
		principal, ip := CurrentPrincipal(c), c.ClientIP()
		action, version := "panel_update", request.Version
		if request.Rollback {
			action, version = "panel_update_rollback", "previous"
		}
		audit := func(status, message string) {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			err := s.store.CreateAuditLog(ctx, db.AuditLog{
				ID: id.New("audit"), Actor: principal.Name, Role: string(principal.Role), IP: ip,
				Action: action, Target: version, Status: status, Message: message,
			})
			if err != nil {
				log.Printf("could not write panel update audit entry: %v", err)
			}
		}
		result, err := service.Apply(c.Request.Context(), request, func(runErr error) {
			if runErr != nil {
				audit("failed", "Local updater failed")
				return
			}
			audit("dispatched", "Local updater handed off the operation")
		})
		if err != nil {
			failSelfUpdate(c, err)
			return
		}
		audit("accepted", "Panel update requested")
		accepted(c, result)
	})
}

func requireSelfUpdateAdmin(c *gin.Context) {
	if CurrentPrincipal(c).Role != RoleAdmin {
		fail(c, http.StatusForbidden, "admin_required", "panel updates require an administrator")
		c.Abort()
		return
	}
	c.Next()
}

func failSelfUpdate(c *gin.Context, err error) {
	switch {
	case errors.Is(err, selfupdate.ErrInput), errors.Is(err, selfupdate.ErrMirror):
		fail(c, http.StatusBadRequest, "panel_update_invalid", err.Error())
	case errors.Is(err, selfupdate.ErrBusy), errors.Is(err, selfupdate.ErrUnavailable):
		fail(c, http.StatusConflict, "panel_update_unavailable", err.Error())
	case errors.Is(err, selfupdate.ErrUpstream):
		fail(c, http.StatusBadGateway, "panel_update_upstream", err.Error())
	default:
		fail(c, http.StatusInternalServerError, "panel_update_failed", "panel update could not be scheduled")
	}
}
