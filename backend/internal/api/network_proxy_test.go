package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"palpanel/internal/appconfig"
	"palpanel/internal/db"
	"palpanel/internal/docker"
	"palpanel/internal/networkproxy"
	"palpanel/internal/server"
)

func TestNetworkProxyUsesOnlyHostOnWindowsRuntime(t *testing.T) {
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

func TestNetworkProxyAllReportsBothChecks(t *testing.T) {
	for _, tc := range []struct {
		name            string
		installStatus   int
		communityStatus int
		wantStage       string
		dockerMode      bool
	}{
		{"success", http.StatusPartialContent, http.StatusOK, "", false},
		{"install fails", http.StatusForbidden, http.StatusOK, "install.host_target_http", false},
		{"community fails", http.StatusPartialContent, http.StatusBadGateway, "community.host_target_http", false},
		{"Linux Docker runner unavailable", http.StatusPartialContent, http.StatusOK, "install.runner_image_unavailable", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if tc.dockerMode && runtime.GOOS != "linux" {
				t.Skip("requires the Linux Docker probe path")
			}
			proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Host {
				case "steamcmd.test":
					if r.Header.Get("Range") != "bytes=0-0" {
						t.Errorf("missing install range header")
					}
					w.WriteHeader(tc.installStatus)
				case "community.test":
					if r.URL.Path != "/servers" || r.URL.Query().Get("page[size]") != "1" {
						t.Errorf("unexpected community request: %s", r.URL)
					}
					w.WriteHeader(tc.communityStatus)
				default:
					t.Errorf("unexpected probe: %s", r.URL)
					w.WriteHeader(http.StatusNotFound)
				}
			}))
			defer proxy.Close()

			root := t.TempDir()
			cfg := appconfig.Config{
				DataDir: root, DBPath: filepath.Join(root, "test.db"),
				SteamCMDDownloadURL:        "http://steamcmd.test/steamcmd.zip",
				CommunityServersAPIBaseURL: "http://community.test",
				DockerBinary:               filepath.Join(root, "missing-docker"),
			}
			store, err := db.Open(cfg.DBPath)
			if err != nil {
				t.Fatal(err)
			}
			defer store.Close()
			manager := server.NewManager(cfg, store, docker.NewRunner(cfg))
			mode := server.RuntimeWindowsSteamCMD
			if tc.dockerMode || runtime.GOOS == "windows" {
				// Windows must skip Docker even when the stored mode requests it.
				mode = server.RuntimeWineDocker
			}
			if err := manager.SetRuntimeMode(t.Context(), mode); err != nil {
				t.Fatal(err)
			}

			service := networkproxy.New(cfg)
			enabled, proxyURL := true, proxy.URL
			if _, err := service.Update(networkproxy.ConfigUpdate{
				InstallEnabled: &enabled, InstallProxyURL: &proxyURL,
				CommunityEnabled: &enabled, CommunityProxyURL: &proxyURL,
			}); err != nil {
				t.Fatal(err)
			}
			s := &Server{cfg: cfg, server: manager, networkProxy: service}
			router := gin.New()
			router.POST("/test", s.testNetworkProxy)
			res := httptest.NewRecorder()
			router.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/test", strings.NewReader(`{"scope":"all"}`)))
			var payload struct {
				Data networkproxy.TestResult
			}
			if err := json.Unmarshal(res.Body.Bytes(), &payload); err != nil {
				t.Fatal(err)
			}
			result := payload.Data
			if res.Code != http.StatusOK || result.Scope != "all" || result.OK != (tc.wantStage == "") || result.FailureStage != tc.wantStage || len(result.Checks) != 2 {
				t.Fatalf("unexpected aggregate, HTTP %d: %s", res.Code, res.Body)
			}
			install, community := result.Checks[0], result.Checks[1]
			if install.Scope != "install" || install.HTTPStatus != tc.installStatus || install.DockerOK ||
				community.Scope != "community" || community.HTTPStatus != tc.communityStatus {
				t.Fatalf("unexpected checks: %+v", result.Checks)
			}
			if tc.dockerMode && (!install.HostOK || !install.BridgeEnabled || !community.OK) {
				t.Fatalf("expected successful host checks and an attempted Docker probe: %+v", result.Checks)
			}
			if tc.wantStage != "" {
				wantStatus := tc.communityStatus
				if strings.HasPrefix(tc.wantStage, "install.") {
					wantStatus = tc.installStatus
				}
				if result.HTTPStatus != wantStatus || result.Message == "" {
					t.Fatalf("missing aggregate failure details: %+v", result)
				}
			}
		})
	}
}
