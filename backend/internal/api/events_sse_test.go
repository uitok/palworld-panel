package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"palpanel/internal/events"
)

func TestSSEAdminStreamDeliveryAndCleanup(t *testing.T) {
	gin.SetMode(gin.TestMode)
	bus := events.NewBus()
	s := Server{events: bus}
	router := gin.New()
	router.Use(GzipMiddleware())
	router.GET("/api/events", s.adminEventStream)

	// Pre-publish an event to test Last-Event-ID replay
	first := bus.Publish(events.TopicJobs, map[string]string{"id": "job-1"})
	bus.Publish(events.TopicJobs, map[string]string{"id": "job-2"})

	ctx, cancel := context.WithCancel(context.Background())
	req := httptest.NewRequest(http.MethodGet, "/api/events?topics=jobs", nil).WithContext(ctx)
	req.Header.Set("Accept-Encoding", "gzip")
	req.Header.Set("Last-Event-ID", first.ID)
	rec := httptest.NewRecorder()

	done := make(chan struct{})
	go func() {
		router.ServeHTTP(rec, req)
		close(done)
	}()

	time.Sleep(50 * time.Millisecond)
	bus.Publish(events.TopicJobs, map[string]string{"id": "job-3"})
	time.Sleep(50 * time.Millisecond)
	cancel()
	<-done

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/event-stream") {
		t.Fatalf("Content-Type = %q, want text/event-stream", ct)
	}
	if enc := rec.Header().Get("Content-Encoding"); enc != "" {
		t.Fatalf("Content-Encoding = %q, want empty (no gzip on SSE)", enc)
	}
	body := rec.Body.String()
	if !strings.Contains(body, "job-2") || !strings.Contains(body, "job-3") || strings.Contains(body, "job-1") {
		t.Fatalf("unexpected SSE body: %s", body)
	}
	if bus.SubscriberCount() != 0 {
		t.Fatalf("subscriber leaked: count = %d", bus.SubscriberCount())
	}
}

func TestSSEBreedStreamRequiresPrincipal(t *testing.T) {
	gin.SetMode(gin.TestMode)
	bus := events.NewBus()
	s := Server{events: bus}
	router := gin.New()
	router.GET("/api/breed/events", s.breedEventStream)

	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/breed/events", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", rec.Code)
	}
}
