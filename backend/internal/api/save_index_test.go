package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"palpanel/internal/appconfig"
	"palpanel/internal/events"
	"palpanel/internal/saveindex"
)

func TestSaveIndexPublishesBackgroundRebuildResults(t *testing.T) {
	for _, tc := range []struct {
		source string
		fail   bool
	}{
		{source: "active"},
		{source: "server", fail: true},
	} {
		t.Run(tc.source, func(t *testing.T) {
			var fail atomic.Bool
			sidecar := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				if fail.Load() {
					w.WriteHeader(http.StatusUnprocessableEntity)
					_, _ = fmt.Fprint(w, `{"ok":false,"error":{"code":"index_failed","message":"test failure"}}`)
					return
				}
				_, _ = fmt.Fprint(w, `{"ok":true,"data":{"version":1,"players":[{"nickname":"Tester"}]}}`)
			}))
			defer sidecar.Close()

			root := t.TempDir()
			manager := saveindex.NewManager(appconfig.Config{
				SaveIndexerEnabled: true,
				SaveIndexCacheDir:  filepath.Join(root, "cache"),
				SaveIndexerURL:     sidecar.URL,
			})
			world := filepath.Join(root, "world")
			if err := os.Mkdir(world, 0o755); err != nil {
				t.Fatal(err)
			}
			manager.SetSourcePath(world)
			level := filepath.Join(world, "Level.sav")
			if err := os.WriteFile(level, []byte("original"), 0o644); err != nil {
				t.Fatal(err)
			}
			if _, _, err := manager.Rebuild(t.Context()); err != nil {
				t.Fatal(err)
			}

			s := &Server{events: events.NewBus(), cache: newTTLCache()}
			stream, unsubscribe := s.events.Subscribe([]string{events.TopicSaveIndex}, "", "")
			defer unsubscribe()
			manager.SetOnRebuild(s.publishSaveIndexRebuild(tc.source))
			fail.Store(tc.fail)
			if err := os.WriteFile(level, []byte("updated save"), 0o644); err != nil {
				t.Fatal(err)
			}
			manager.EnsureFresh(t.Context())

			select {
			case event := <-stream:
				body, err := json.Marshal(event.Payload)
				if err != nil {
					t.Fatal(err)
				}
				var payload struct {
					Type   string           `json:"type"`
					Source string           `json:"source"`
					Status saveindex.Status `json:"status"`
				}
				if err := json.Unmarshal(body, &payload); err != nil {
					t.Fatal(err)
				}
				if payload.Type != "save.index.updated" || payload.Source != tc.source ||
					payload.Status.Stale != tc.fail || (payload.Status.ErrorCode == "index_failed") != tc.fail {
					t.Fatalf("unexpected save index event: %s", body)
				}
				index, status, err := manager.Current(t.Context())
				if err != nil || status.Stale != tc.fail || status.State != payload.Status.State ||
					status.ErrorCode != payload.Status.ErrorCode || len(index.Players) != 1 {
					t.Fatalf("event arrived before cache was available: %+v, %v", status, err)
				}
			case <-time.After(3 * time.Second):
				t.Fatal("no save.index event after background rebuild")
			}
		})
	}
}
