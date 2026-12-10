package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"

	"palpanel/internal/appconfig"
	"palpanel/internal/db"
	"palpanel/internal/docker"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"palpanel/internal/palconfig"
	"palpanel/internal/server"
)

func TestStartupRoomSettings(t *testing.T) {
	root := t.TempDir()
	s, cfg := newStartupTestServer(t, root)
	router := gin.New()
	router.GET("/startup", s.getStartup)
	router.PUT("/startup", s.putStartup)

	request := func(method, body, name string, configured bool, port int) {
		t.Helper()
		res := httptest.NewRecorder()
		router.ServeHTTP(res, httptest.NewRequest(method, "/startup", strings.NewReader(body)))
		if res.Code != http.StatusOK {
			t.Fatalf("%s startup: HTTP %d: %s", method, res.Code, res.Body)
		}
		var response struct {
			Data struct {
				Startup    server.StartupConfig
				Name       string  `json:"server_name"`
				Configured *bool   `json:"server_password_configured"`
				Password   *string `json:"server_password"`
				Pending    bool    `json:"pending_restart"`
			}
		}
		if err := json.Unmarshal(res.Body.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		data := response.Data
		if data.Name != name || data.Configured == nil || *data.Configured != configured || data.Startup.Port != port ||
			data.Password != nil || data.Pending || strings.Contains(res.Body.String(), "test-secret") {
			t.Fatalf("unexpected response: %s", res.Body)
		}
	}

	path := cfg.PalWorldSettingsPath()
	request(http.MethodGet, "", "Default Palworld Server", false, 8211)
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("GET should not initialize config, stat error: %v", err)
	}
	request(http.MethodPut, `{"port":8222,"server_name":"First Room","server_password":"test-secret"}`, "First Room", true, 8222)
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.server.InitializeConfig(t.Context()); err != nil {
		t.Fatal(err)
	}
	after, err := os.ReadFile(path)
	if err != nil || string(after) != string(before) {
		t.Fatalf("InitializeConfig changed an existing file, read error: %v", err)
	}
	request(http.MethodGet, "", "First Room", true, 8222)

	fixture := "; Example: OptionSettings=(ServerName=\"Example\")\r\n" + palconfig.SectionHeader + "\r\n" +
		`OptionSettings = (ServerName = "First Room", Unknown = (Nested="a,b"), DayTimeSpeedRate=1.0000, ServerPassword="test-secret", ServerDescription="ServerName=example")` +
		"\r\n\r\n[OtherSection]\r\nOtherKey=Old\r\n"
	if err := os.WriteFile(path, []byte(fixture), 0o600); err != nil {
		t.Fatal(err)
	}
	request(http.MethodGet, "", "First Room", true, 8222)
	request(http.MethodPut, `{"server_name":"Room, \"Two\"","server_password":""}`, `Room, "Two"`, true, 8222)
	request(http.MethodPut, `{"clear_server_password":true}`, `Room, "Two"`, false, 8222)
	want := strings.NewReplacer(`"First Room"`, `"Room, \"Two\""`, `"test-secret"`, `""`).Replace(fixture)
	after, err = os.ReadFile(path)
	if err != nil || string(after) != want {
		t.Fatalf("INI update failed to preserve unrelated bytes, read error: %v\n got %q\nwant %q", err, after, want)
	}
}

func newStartupTestServer(t *testing.T, root string) (*Server, appconfig.Config) {
	t.Helper()
	cfg := appconfig.Config{
		DataDir: root, DBPath: filepath.Join(root, "test.db"), ServerDir: filepath.Join(t.TempDir(), "separate-server"),
		GamePort: 8211, RESTPort: 8212, DockerBinary: filepath.Join(root, "missing-docker"),
	}
	store, err := db.Open(cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	manager := server.NewManager(cfg, store, docker.NewRunner(cfg))
	if err := manager.SetRuntimeMode(t.Context(), server.RuntimeWindowsSteamCMD); err != nil {
		t.Fatal(err)
	}
	return &Server{cfg: cfg, server: manager, cache: newTTLCache()}, cfg
}
