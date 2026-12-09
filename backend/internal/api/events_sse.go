package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"palpanel/internal/events"
)

const defaultSSEHeartbeat = 20 * time.Second

func (s *Server) adminEventStream(c *gin.Context) {
	rawTopics := strings.TrimSpace(c.Query("topics"))
	var topics []string
	if rawTopics != "" {
		for _, part := range strings.Split(rawTopics, ",") {
			if trimmed := strings.TrimSpace(part); trimmed != "" {
				topics = append(topics, trimmed)
			}
		}
	}
	s.serveSSE(c, topics, "")
}

func (s *Server) breedEventStream(c *gin.Context) {
	principal := currentBreedPrincipal(c)
	scope := strings.TrimSpace(principal.Subject)
	if scope == "" {
		fail(c, http.StatusUnauthorized, "breed_auth_required", "breeding session required")
		return
	}
	s.serveSSE(c, []string{events.TopicBreeding}, scope)
}

func (s *Server) serveSSE(c *gin.Context, topics []string, scope string) {
	bus := s.events
	if bus == nil {
		fail(c, http.StatusServiceUnavailable, "events_unavailable", "event stream is not initialized")
		return
	}
	lastEventID := strings.TrimSpace(c.GetHeader("Last-Event-ID"))
	if lastEventID == "" {
		lastEventID = strings.TrimSpace(c.Query("last_event_id"))
	}
	ch, unsubscribe := bus.Subscribe(topics, scope, lastEventID)
	defer unsubscribe()

	c.Header("Content-Type", "text/event-stream; charset=utf-8")
	c.Header("Cache-Control", "no-cache, no-transform")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)

	flusher, _ := c.Writer.(http.Flusher)
	_, _ = fmt.Fprint(c.Writer, ": connected\n\n")
	if flusher != nil {
		flusher.Flush()
	}

	heartbeat := time.NewTicker(defaultSSEHeartbeat)
	defer heartbeat.Stop()

	ctx := c.Request.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case <-heartbeat.C:
			if _, err := fmt.Fprint(c.Writer, ": ping\n\n"); err != nil {
				return
			}
			if flusher != nil {
				flusher.Flush()
			}
		case ev := <-ch:
			encoded, err := json.Marshal(ev)
			if err != nil {
				continue
			}
			if _, err := fmt.Fprintf(c.Writer, "id: %s\nevent: %s\ndata: %s\n\n", ev.ID, ev.Topic, encoded); err != nil {
				return
			}
			if flusher != nil {
				flusher.Flush()
			}
		}
	}
}
