package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"palpanel/internal/appconfig"
	"palpanel/internal/db"
	"palpanel/internal/docker"
	"palpanel/internal/networkproxy"
	"palpanel/internal/server"
)

func TestInstallNetworkProxyUsesOnlyHostOnWindowsRuntime(t *testing.T) {
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Host != "steamcmd.test" || r.Header.Get("Range") != "bytes=0-0" {
			t.Errorf("unexpected probe: %s %v", r.URL, r.Header)
		}
		w.WriteHeader(http.StatusPartialContent)
	}))
	defer proxy.Close()

	root := t.TempDir()
	cfg := appconfig.Config{
		DataDir: root, DBPath: filepath.Join(root, "test.db"),
		DockerBinary:        filepath.Join(root, "missing-docker"),
		SteamCMDDownloadURL: "http://steamcmd.test/steamcmd.zip",
	}
	store, err := db.Open(cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	manager := server.NewManager(cfg, store, docker.NewRunner(cfg))
	if err := manager.SetRuntimeMode(t.Context(), server.RuntimeWindowsSteamCMD); err != nil {
		t.Fatal(err)
	}

	service := networkproxy.New(cfg)
	enabled, proxyURL := true, proxy.URL
	if _, err := service.Update(networkproxy.ConfigUpdate{InstallEnabled: &enabled, InstallProxyURL: &proxyURL}); err != nil {
		t.Fatal(err)
	}

	s := &Server{cfg: cfg, server: manager, networkProxy: service}
	router := gin.New()
	router.POST("/test", s.testNetworkProxy)
	res := httptest.NewRecorder()
	router.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/test", strings.NewReader(`{"scope":"install"}`)))
	var payload struct {
		Data networkproxy.TestResult
	}
	if err := json.Unmarshal(res.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	result := payload.Data
	if res.Code != http.StatusOK || !result.OK || !result.HostOK || result.DockerOK ||
		result.HTTPStatus != http.StatusPartialContent || result.FailureStage != "" {
		t.Fatalf("expected successful host-only probe, got HTTP %d: %+v", res.Code, result)
	}
}
