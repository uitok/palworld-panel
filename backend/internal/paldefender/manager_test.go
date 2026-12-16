package paldefender

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"palpanel/internal/appconfig"
	"palpanel/internal/db"
)

func TestInstallReleaseFromZip(t *testing.T) {
	zipBytes := makePalDefenderZip(t)
	sum := sha256.Sum256(zipBytes)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write(zipBytes)
	}))
	defer server.Close()

	manager, cleanup := testManager(t)
	defer cleanup()
	release := Release{
		TagName: "v-test",
		Assets: []Asset{{
			Name:               "PalDefender.zip",
			Digest:             "sha256:" + hex.EncodeToString(sum[:]),
			BrowserDownloadURL: server.URL + "/PalDefender.zip",
		}},
	}
	if err := manager.installRelease(context.Background(), release); err != nil {
		t.Fatalf("installRelease returned error: %v", err)
	}
	for _, name := range []string{"PalDefender.dll", "d3d9.dll"} {
		if !fileExists(filepath.Join(manager.cfg.Win64Dir(), name)) {
			t.Fatalf("%s was not installed", name)
		}
	}
	installed, err := os.ReadFile(filepath.Join(manager.cfg.Win64Dir(), "PalDefender.dll"))
	if err != nil {
		t.Fatal(err)
	}
	if string(installed) != "paldefender" {
		t.Fatalf("zip PalDefender.dll was not installed: %q", installed)
	}
}

func TestPublicHTTPClientUsesManagedDownloadProxy(t *testing.T) {
	manager := Manager{
		client:   &http.Client{},
		proxyURL: func() (string, error) { return "http://proxy-user:proxy-secret@127.0.0.1:7890", nil },
	}
	client, err := manager.publicHTTPClient()
	if err != nil {
		t.Fatal(err)
	}
	transport, ok := client.Transport.(*http.Transport)
	if !ok || transport.Proxy == nil {
		t.Fatal("PalDefender client did not configure the managed proxy")
	}
	request, _ := http.NewRequest(http.MethodGet, latestURL, nil)
	proxyURL, err := transport.Proxy(request)
	if err != nil {
		t.Fatal(err)
	}
	if proxyURL == nil || proxyURL.Host != "127.0.0.1:7890" || proxyURL.User == nil {
		t.Fatalf("proxy URL = %#v", proxyURL)
	}
}

func TestInstallReleasePrefersDirectGitHubAssets(t *testing.T) {
	assets := map[string][]byte{
		"d3d9.dll":        []byte("direct-loader"),
		"PalDefender.dll": []byte("direct-paldefender"),
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, ok := assets[strings.TrimPrefix(r.URL.Path, "/")]
		if !ok {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write(body)
	}))
	defer server.Close()

	releaseAssets := make([]Asset, 0, len(assets)+1)
	for name, body := range assets {
		sum := sha256.Sum256(body)
		releaseAssets = append(releaseAssets, Asset{
			Name:               name,
			Size:               int64(len(body)),
			Digest:             "sha256:" + hex.EncodeToString(sum[:]),
			BrowserDownloadURL: server.URL + "/" + name,
		})
	}
	zipBytes := makePalDefenderZip(t)
	zipSum := sha256.Sum256(zipBytes)
	releaseAssets = append(releaseAssets, Asset{
		Name:               "PalDefender.zip",
		Digest:             "sha256:" + hex.EncodeToString(zipSum[:]),
		BrowserDownloadURL: server.URL + "/PalDefender.zip",
	})

	manager, cleanup := testManager(t)
	defer cleanup()
	if err := manager.installRelease(t.Context(), Release{TagName: "v1.8.3", Assets: releaseAssets}); err != nil {
		t.Fatalf("installRelease returned error: %v", err)
	}
	for name, want := range assets {
		got, err := os.ReadFile(filepath.Join(manager.cfg.Win64Dir(), name))
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(got, want) {
			t.Fatalf("%s = %q, want direct asset %q", name, got, want)
		}
	}
}

func TestInstallReleaseRollsBackWhenSecondDLLCannotBeReplaced(t *testing.T) {
	zipBytes := makePalDefenderZip(t)
	sum := sha256.Sum256(zipBytes)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write(zipBytes)
	}))
	defer server.Close()
	manager, cleanup := testManager(t)
	defer cleanup()
	loader := filepath.Join(manager.cfg.Win64Dir(), "d3d9.dll")
	if err := os.MkdirAll(filepath.Dir(loader), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(loader, []byte("old-loader"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(manager.cfg.Win64Dir(), "PalDefender.dll"), 0o755); err != nil {
		t.Fatal(err)
	}
	release := Release{TagName: "v-test", Assets: []Asset{{
		Name: "PalDefender.zip", Digest: "sha256:" + hex.EncodeToString(sum[:]), BrowserDownloadURL: server.URL,
	}}}

	err := manager.installRelease(t.Context(), release)
	if err == nil || !strings.Contains(err.Error(), "previous files were restored") {
		t.Fatalf("installRelease error = %v", err)
	}
	body, readErr := os.ReadFile(loader)
	if readErr != nil || string(body) != "old-loader" {
		t.Fatalf("loader was not rolled back: %q, %v", body, readErr)
	}
}

func TestInstallReleaseRequiresPublishedDigest(t *testing.T) {
	zipBytes := makePalDefenderZip(t)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write(zipBytes)
	}))
	defer server.Close()
	manager, cleanup := testManager(t)
	defer cleanup()
	release := Release{TagName: "v-test", Assets: []Asset{{Name: "PalDefender.zip", BrowserDownloadURL: server.URL}}}
	if err := manager.installRelease(t.Context(), release); err == nil || !strings.Contains(err.Error(), "no SHA-256 digest") {
		t.Fatalf("installRelease error = %v", err)
	}
}

func TestReleaseVersionUsesGitHubTag(t *testing.T) {
	if got := releaseVersion(Release{TagName: " v1.8.3 "}); got != "1.8.3" {
		t.Fatalf("releaseVersion = %q", got)
	}
	if got := releaseVersion(Release{Name: "1.8.3"}); got != "" {
		t.Fatalf("releaseVersion should require tag_name, got %q", got)
	}
}

func TestStatusDistinguishesInstalledFilesFromStartupLogEvidence(t *testing.T) {
	manager, cleanup := testManager(t)
	defer cleanup()
	if err := os.MkdirAll(manager.cfg.Win64Dir(), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(manager.cfg.Win64Dir(), "PalDefender.dll"), []byte("fixture"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(manager.cfg.Win64Dir(), "d3d9.dll"), []byte("fixture"), 0o600); err != nil {
		t.Fatal(err)
	}
	status, err := manager.Status(t.Context())
	if err != nil || !status.Installed || status.LoadVerified || status.ReleaseSource != "github_latest" {
		t.Fatalf("status before startup evidence = %#v, %v", status, err)
	}
	if err := os.WriteFile(manager.cfg.ServerLogPath(), []byte("PalDefender version 1.8.1 loaded"), 0o600); err != nil {
		t.Fatal(err)
	}
	status, err = manager.Status(t.Context())
	if err != nil || !status.LoadVerified || status.LoadEvidence != "palserver_log" {
		t.Fatalf("status after startup evidence = %#v, %v", status, err)
	}
}

func TestStatusRecognizesNativePalDefenderStartupLog(t *testing.T) {
	manager, cleanup := testManager(t)
	defer cleanup()
	if err := os.MkdirAll(filepath.Join(manager.cfg.PalDefenderDir(), "Logs"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(manager.cfg.Win64Dir(), "PalDefender.dll"), []byte("fixture"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(manager.cfg.Win64Dir(), "d3d9.dll"), []byte("fixture"), 0o600); err != nil {
		t.Fatal(err)
	}
	logPath := filepath.Join(manager.cfg.PalDefenderDir(), "Logs", "startup.log")
	if err := os.WriteFile(logPath, []byte("[info] Starting PalDefender Anti Cheat v1.8.1 (console)"), 0o600); err != nil {
		t.Fatal(err)
	}
	status, err := manager.Status(t.Context())
	if err != nil || !status.LoadVerified || status.LoadEvidence != "paldefender_log" {
		t.Fatalf("native startup-log evidence was not detected: %#v, %v", status, err)
	}
}

func TestBalancedPresetAndRESTToken(t *testing.T) {
	manager, cleanup := testManager(t)
	defer cleanup()
	cfg, err := manager.ApplyPreset("balanced")
	if err != nil {
		t.Fatalf("ApplyPreset returned error: %v", err)
	}
	if cfg["shouldKickCheaters"] != true || cfg["shouldBanCheaters"] != false || cfg["exitServerOnStartupFailure"] != false {
		t.Fatalf("unexpected balanced preset: %#v", cfg)
	}
	token, err := manager.CreateRESTToken(context.Background(), "Panel", nil)
	if err != nil {
		t.Fatalf("CreateRESTToken returned error: %v", err)
	}
	if token.Token == "" || !fileExists(token.Path) || !manager.restEnabled() {
		t.Fatalf("unexpected token result: %#v", token)
	}
	if len(token.Permissions) != len(panelRESTPermissions) || token.Permissions[0] != "REST.Version.Read" {
		t.Fatalf("default permissions = %#v", token.Permissions)
	}
	for _, permission := range token.Permissions {
		if permission == "REST.*" {
			t.Fatal("default panel token must not grant REST.*")
		}
	}
}

func TestCreateRESTTokenUsesConfiguredRESTPort(t *testing.T) {
	manager, cleanup := testManager(t)
	defer cleanup()
	manager.cfg.PalDefenderRESTPort = 28080

	if _, err := manager.CreateRESTToken(context.Background(), "Panel", nil); err != nil {
		t.Fatalf("CreateRESTToken returned error: %v", err)
	}
	b, err := os.ReadFile(manager.restConfigPath())
	if err != nil {
		t.Fatal(err)
	}
	var cfg map[string]any
	if err := json.Unmarshal(b, &cfg); err != nil {
		t.Fatal(err)
	}
	if cfg["Port"] != float64(28080) {
		t.Fatalf("Port = %#v", cfg["Port"])
	}
}

func TestCreateRESTTokenUsesRuntimeAddressAndPreservesRESTConfig(t *testing.T) {
	tests := []struct {
		name    string
		mode    string
		address string
	}{
		{name: "wine docker", mode: runtimeWineDocker, address: "0.0.0.0"},
		{name: "windows steamcmd", mode: runtimeWindowsSteamCMD, address: "127.0.0.1"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			manager, cleanup := testManager(t)
			defer cleanup()
			if err := manager.store.SetKV(t.Context(), kvRuntimeMode, tt.mode); err != nil {
				t.Fatal(err)
			}
			if err := os.MkdirAll(filepath.Dir(manager.restConfigPath()), 0o755); err != nil {
				t.Fatal(err)
			}
			existing := map[string]any{
				"Enabled":    false,
				"Address":    "192.0.2.10",
				"Port":       28080,
				"LogConsole": true,
				"Cors":       map[string]any{"Allowed-Origins": []string{"https://panel.example"}},
			}
			body, err := json.Marshal(existing)
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(manager.restConfigPath(), body, 0o600); err != nil {
				t.Fatal(err)
			}

			if _, err := manager.CreateRESTToken(t.Context(), "Panel", nil); err != nil {
				t.Fatalf("CreateRESTToken returned error: %v", err)
			}
			body, err = os.ReadFile(manager.restConfigPath())
			if err != nil {
				t.Fatal(err)
			}
			var cfg map[string]any
			if err := json.Unmarshal(body, &cfg); err != nil {
				t.Fatal(err)
			}
			if cfg["Enabled"] != true || cfg["Address"] != tt.address {
				t.Fatalf("runtime REST settings = %#v", cfg)
			}
			if cfg["Port"] != float64(28080) || cfg["LogConsole"] != true {
				t.Fatalf("existing scalar settings were not preserved: %#v", cfg)
			}
			cors, ok := cfg["Cors"].(map[string]any)
			if !ok {
				t.Fatalf("Cors = %#v", cfg["Cors"])
			}
			origins, ok := cors["Allowed-Origins"].([]any)
			if !ok || len(origins) != 2 || origins[0] != "https://panel.example" || origins[1] != panelRESTOrigin {
				t.Fatalf("Cors was not preserved: %#v", cors)
			}
		})
	}
}

func testManager(t *testing.T) (Manager, func()) {
	t.Helper()
	root := t.TempDir()
	cfg := appconfig.Config{
		DataDir:       root,
		ServerDir:     filepath.Join(root, "server"),
		ToolsDir:      filepath.Join(root, "tools"),
		SteamCMDDir:   filepath.Join(root, "tools", "steamcmd"),
		BackupsDir:    filepath.Join(root, "backups"),
		UploadsDir:    filepath.Join(root, "uploads"),
		WinePrefixDir: filepath.Join(root, "wineprefix"),
		LogsDir:       filepath.Join(root, "logs"),
		DBPath:        filepath.Join(root, "test.db"),
	}
	if err := cfg.EnsureDirs(); err != nil {
		t.Fatalf("EnsureDirs returned error: %v", err)
	}
	store, err := db.Open(cfg.DBPath)
	if err != nil {
		t.Fatalf("db.Open returned error: %v", err)
	}
	return NewManager(cfg, store), func() { _ = store.Close() }
}

func makePalDefenderZip(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range map[string]string{
		"PalDefender.dll": "paldefender",
		"d3d9.dll":        "loader",
	} {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestVerifyDigestRejectsMismatch(t *testing.T) {
	err := verifyDigest(Asset{Name: "x", Digest: "sha256:deadbeef"}, []byte("content"))
	if err == nil {
		t.Fatal("expected digest mismatch")
	}
}

func TestRollbackRestoresBackup(t *testing.T) {
	manager, cleanup := testManager(t)
	defer cleanup()
	if err := os.MkdirAll(filepath.Join(manager.cfg.BackupsDir, "paldefender-20260101T000000Z"), 0o755); err != nil {
		t.Fatal(err)
	}
	backupFile := filepath.Join(manager.cfg.BackupsDir, "paldefender-20260101T000000Z", "PalDefender.dll")
	if err := os.WriteFile(backupFile, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.Rollback(context.Background()); err != nil {
		t.Fatalf("Rollback returned error: %v", err)
	}
	b, err := os.ReadFile(filepath.Join(manager.cfg.Win64Dir(), "PalDefender.dll"))
	if err != nil {
		t.Fatal(err)
	}
	if string(b) != "old" {
		t.Fatalf("unexpected restored file: %q", string(b))
	}
}

func TestReloadConfigUsesOfficialEndpoint(t *testing.T) {
	manager, cleanup := testManager(t)
	defer cleanup()
	if err := manager.store.SetKV(context.Background(), kvRESTToken, "secret"); err != nil {
		t.Fatal(err)
	}

	var paths []string
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		paths = append(paths, r.URL.Path)
		if r.URL.Path != "/v1/pdapi/ReloadConfig" {
			http.NotFound(w, r)
			return
		}
		if r.Header.Get("Authorization") != "Bearer secret" {
			t.Fatalf("missing bearer token")
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	defer api.Close()
	manager.restBaseURL = api.URL

	if err := manager.ReloadConfig(context.Background()); err != nil {
		t.Fatalf("ReloadConfig returned error: %v", err)
	}
	if len(paths) != 1 || paths[0] != "/v1/pdapi/ReloadConfig" {
		t.Fatalf("unexpected paths: %#v", paths)
	}
}

func TestReloadConfigFallsBackToLegacyEndpoint(t *testing.T) {
	manager, cleanup := testManager(t)
	defer cleanup()
	if err := manager.store.SetKV(context.Background(), kvRESTToken, "secret"); err != nil {
		t.Fatal(err)
	}

	var paths []string
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		paths = append(paths, r.URL.Path)
		if r.URL.Path == "/v1/pdapi/ReloadConfig" {
			http.NotFound(w, r)
			return
		}
		if r.URL.Path == "/ReloadConfig" {
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
			return
		}
		http.NotFound(w, r)
	}))
	defer api.Close()
	manager.restBaseURL = api.URL

	if err := manager.ReloadConfig(context.Background()); err != nil {
		t.Fatalf("ReloadConfig returned error: %v", err)
	}
	if len(paths) != 2 || paths[0] != "/v1/pdapi/ReloadConfig" || paths[1] != "/ReloadConfig" {
		t.Fatalf("unexpected paths: %#v", paths)
	}
}

func TestSelectWindowsReleaseZipPriorities(t *testing.T) {
	tests := []struct {
		name   string
		assets []Asset
		want   string
		ok     bool
	}{
		{
			name: "v1.10.0 linux first then windows exact match",
			assets: []Asset{
				{Name: "PalDefender_Linux.zip"},
				{Name: "PalDefender_Windows.zip"},
			},
			want: "PalDefender_Windows.zip",
			ok:   true,
		},
		{
			name: "case insensitive exact PalDefender_Windows.zip beats generic win64 zip",
			assets: []Asset{
				{Name: "PalDefender_Linux.zip"},
				{Name: "PalDefender-win64.zip"},
				{Name: "paldefender_windows.zip"},
			},
			want: "paldefender_windows.zip",
			ok:   true,
		},
		{
			name: "priority 2 win64 zip beats legacy PalDefender.zip",
			assets: []Asset{
				{Name: "PalDefender_Linux.zip"},
				{Name: "PalDefender.zip"},
				{Name: "PalDefender_Win64_v1.10.zip"},
			},
			want: "PalDefender_Win64_v1.10.zip",
			ok:   true,
		},
		{
			name: "priority 3 legacy PalDefender.zip beats generic non-linux zip",
			assets: []Asset{
				{Name: "PalDefender_v1.9.3.zip"},
				{Name: "PalDefender.zip"},
			},
			want: "PalDefender.zip",
			ok:   true,
		},
		{
			name: "priority 4 generic non-linux paldefender zip",
			assets: []Asset{
				{Name: "PalDefender_Linux_x86_64.zip"},
				{Name: "PalDefender_v1.9.3.zip"},
			},
			want: "PalDefender_v1.9.3.zip",
			ok:   true,
		},
		{
			name: "linux-only release returns false",
			assets: []Asset{
				{Name: "PalDefender_Linux.zip"},
				{Name: "PalDefender_linux_win_compat.zip"},
			},
			want: "",
			ok:   false,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, ok := selectWindowsReleaseZip(tt.assets)
			if ok != tt.ok || got.Name != tt.want {
				t.Fatalf("selectWindowsReleaseZip() = (%q, %v), want (%q, %v)", got.Name, ok, tt.want, tt.ok)
			}
		})
	}
}

func TestInstallReleaseSelectsWindowsZipInV110AssetOrder(t *testing.T) {
	var linuxBuf bytes.Buffer
	linuxZip := zip.NewWriter(&linuxBuf)
	w, err := linuxZip.Create("PalDefender.so")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.Write([]byte("linux-shared-object")); err != nil {
		t.Fatal(err)
	}
	if err := linuxZip.Close(); err != nil {
		t.Fatal(err)
	}
	linuxBytes := linuxBuf.Bytes()
	linuxSum := sha256.Sum256(linuxBytes)

	winBytes := makePalDefenderZip(t)
	winSum := sha256.Sum256(winBytes)

	var requested []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requested = append(requested, r.URL.Path)
		switch r.URL.Path {
		case "/PalDefender_Linux.zip":
			_, _ = w.Write(linuxBytes)
		case "/PalDefender_Windows.zip":
			_, _ = w.Write(winBytes)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	manager, cleanup := testManager(t)
	defer cleanup()
	release := Release{
		TagName: "v1.10.0",
		Assets: []Asset{
			{
				Name:               "PalDefender_Linux.zip",
				Size:               int64(len(linuxBytes)),
				Digest:             "sha256:" + hex.EncodeToString(linuxSum[:]),
				BrowserDownloadURL: server.URL + "/PalDefender_Linux.zip",
			},
			{
				Name:               "PalDefender_Windows.zip",
				Size:               int64(len(winBytes)),
				Digest:             "sha256:" + hex.EncodeToString(winSum[:]),
				BrowserDownloadURL: server.URL + "/PalDefender_Windows.zip",
			},
		},
	}

	if err := manager.installRelease(t.Context(), release); err != nil {
		t.Fatalf("installRelease failed on v1.10.0 asset layout: %v", err)
	}
	if len(requested) != 1 || requested[0] != "/PalDefender_Windows.zip" {
		t.Fatalf("unexpected asset downloads: %#v", requested)
	}
	for name, want := range map[string]string{
		"PalDefender.dll": "paldefender",
		"d3d9.dll":        "loader",
	} {
		got, readErr := os.ReadFile(filepath.Join(manager.cfg.Win64Dir(), name))
		if readErr != nil || string(got) != want {
			t.Fatalf("%s = %q, %v; want %q", name, got, readErr, want)
		}
	}
}

func TestInstallReleaseReportsClearErrorWhenReleaseOnlyHasLinuxZip(t *testing.T) {
	manager, cleanup := testManager(t)
	defer cleanup()
	release := Release{
		TagName: "v1.10.0",
		Assets: []Asset{{
			Name:               "PalDefender_Linux.zip",
			Digest:             "sha256:d9862bce25864656b8b70e5ddec552aa8b851fca16e95e2fb67215b40b31e457",
			BrowserDownloadURL: "https://example.invalid/PalDefender_Linux.zip",
		}},
	}
	err := manager.installRelease(t.Context(), release)
	if err == nil || !strings.Contains(err.Error(), "only provides Linux packages") || !strings.Contains(err.Error(), "Windows") {
		t.Fatalf("expected clear Linux-only error, got: %v", err)
	}
}
