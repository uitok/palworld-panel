package api

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"palpanel/internal/buildinfo"
	"palpanel/internal/db"
)

func (s *Server) health(c *gin.Context) {
	info := buildinfo.Current()
	ok(c, gin.H{
		"status":     "ok",
		"version":    info.Version,
		"commit":     info.Commit,
		"build_time": info.BuildTime,
	})
}

func (s *Server) ready(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
	defer cancel()
	if err := s.store.Ping(ctx); err != nil {
		fail(c, http.StatusServiceUnavailable, "database_unavailable", "database is unavailable")
		return
	}
	for _, path := range []string{s.cfg.DataDir, s.cfg.ServerDirectory(), s.cfg.LogsDir, s.cfg.BackupsDir} {
		info, err := os.Stat(path)
		if err != nil || !info.IsDir() {
			fail(c, http.StatusServiceUnavailable, "data_directory_unavailable", "a required data directory is unavailable")
			return
		}
	}
	version, err := s.store.SchemaVersion(ctx)
	if err != nil {
		fail(c, http.StatusServiceUnavailable, "schema_unavailable", "database schema is unavailable")
		return
	}
	ok(c, gin.H{"status": "ready", "schema_version": version})
}

func (s *Server) listJobs(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	jobs, err := s.store.ListJobs(c.Request.Context(), limit)
	if err != nil {
		fail(c, http.StatusInternalServerError, "jobs_list_failed", err.Error())
		return
	}
	ok(c, jobs)
}

func (s *Server) getJob(c *gin.Context) {
	j, err := s.store.GetJob(c.Request.Context(), c.Param("id"))
	if errors.Is(err, sql.ErrNoRows) {
		fail(c, http.StatusNotFound, "job_not_found", "job not found")
		return
	}
	if err != nil {
		fail(c, http.StatusInternalServerError, "job_read_failed", err.Error())
		return
	}
	ok(c, j)
}

func (s *Server) listAuditLogs(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "100"))
	logs, err := s.store.ListAuditLogs(c.Request.Context(), limit)
	if err != nil {
		fail(c, http.StatusInternalServerError, "audit_list_failed", err.Error())
		return
	}
	ok(c, logs)
}

func (s *Server) listAlerts(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "100"))
	alerts, err := s.store.ListAlerts(c.Request.Context(), limit)
	if err != nil {
		fail(c, http.StatusInternalServerError, "alerts_list_failed", err.Error())
		return
	}
	ok(c, alerts)
}

func (s *Server) ackAlert(c *gin.Context) {
	if err := s.store.AckAlert(c.Request.Context(), c.Param("id")); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			fail(c, http.StatusNotFound, "alert_not_found", "alert not found")
			return
		}
		fail(c, http.StatusInternalServerError, "alert_ack_failed", err.Error())
		return
	}
	ok(c, gin.H{"acked": true})
}

func (s *Server) listSchedules(c *gin.Context) {
	items, err := s.scheduler.List(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, "schedules_list_failed", err.Error())
		return
	}
	ok(c, items)
}

func (s *Server) createSchedule(c *gin.Context) {
	var req db.Schedule
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	item, err := s.scheduler.Create(c.Request.Context(), req)
	if err != nil {
		fail(c, http.StatusBadRequest, "schedule_create_failed", err.Error())
		return
	}
	created(c, item)
}

func (s *Server) updateSchedule(c *gin.Context) {
	var req db.Schedule
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	item, err := s.scheduler.Update(c.Request.Context(), c.Param("id"), req)
	if errors.Is(err, sql.ErrNoRows) {
		fail(c, http.StatusNotFound, "schedule_not_found", "schedule not found")
		return
	}
	if err != nil {
		fail(c, http.StatusBadRequest, "schedule_update_failed", err.Error())
		return
	}
	ok(c, item)
}

func (s *Server) deleteSchedule(c *gin.Context) {
	if err := s.scheduler.Delete(c.Request.Context(), c.Param("id")); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			fail(c, http.StatusNotFound, "schedule_not_found", "schedule not found")
			return
		}
		fail(c, http.StatusInternalServerError, "schedule_delete_failed", err.Error())
		return
	}
	ok(c, gin.H{"deleted": true})
}

func (s *Server) runSchedule(c *gin.Context) {
	job, err := s.scheduler.RunNow(c.Request.Context(), c.Param("id"))
	if errors.Is(err, sql.ErrNoRows) {
		fail(c, http.StatusNotFound, "schedule_not_found", "schedule not found")
		return
	}
	if err != nil {
		fail(c, http.StatusBadRequest, "schedule_run_failed", err.Error())
		return
	}
	accepted(c, job)
}
