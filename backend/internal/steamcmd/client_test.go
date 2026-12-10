package steamcmd

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"palpanel/internal/appconfig"
	"palpanel/internal/networkproxy"
)

func TestDownloadUsesManagedInstallProxyWithoutLeakingCredentials(t *testing.T) {
	client, cfg := newTestClient(t)
	var authorization string
	proxyServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		authorization = r.Header.Get("Proxy-Authorization")
		_, _ = w.Write([]byte("steamcmd-fixture"))
	}))
	defer proxyServer.Close()
	parsed, _ := url.Parse(proxyServer.URL)
	parsed.User = url.UserPassword("proxy-user", "proxy-secret")
	rawProxy := parsed.String()
	enabled := true
	if _, err := networkproxy.New(cfg).Update(networkproxy.ConfigUpdate{InstallEnabled: &enabled, InstallProxyURL: &rawProxy}); err != nil {
		t.Fatal(err)
	}
	client.network = networkproxy.New(cfg)
	client.cfg.SteamCMDDownloadURL = "http://unresolvable.invalid/steamcmd.zip"
	destination := filepath.Join(cfg.ToolsDir, "download.zip")
	if err := client.download(t.Context(), destination); err != nil {
		t.Fatal(err)
	}
	if authorization == "" {
		t.Fatal("proxy authentication was not sent")
	}
	body, err := os.ReadFile(destination)
	if err != nil || string(body) != "steamcmd-fixture" {
		t.Fatalf("download = %q, %v", body, err)
	}
}

func TestDownloadWorkshopToActivatesOnlyVerifiedResult(t *testing.T) {
	client, cfg := newTestClient(t)
	var captured string
	client.runCommand = func(_ context.Context, _, _ string, args ...string) ([]byte, error) {
		captured = credentialScript(t, args)
		stage := scriptArgumentAfter(t, captured, "force_install_dir")
		item := filepath.Join(stage, "steamapps", "workshop", "content", "1623730", "123456789")
		if err := os.MkdirAll(item, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(item, "Info.json"), []byte(`{"Name":"Fixture","PackageName":"Fixture"}`), 0o644); err != nil {
			t.Fatal(err)
		}
		return []byte("Success. Downloaded item 123456789"), nil
	}

	destination := filepath.Join(cfg.RuntimeRoot, "mods", "staging", "download with space")
	if err := client.DownloadWorkshopTo(t.Context(), "1623730", "123456789", destination); err != nil {
		t.Fatalf("DownloadWorkshopTo returned error: %v", err)
	}
	if body, err := os.ReadFile(filepath.Join(destination, "123456789", "Info.json")); err != nil || !strings.Contains(string(body), "Fixture") {
		t.Fatalf("activated result = %q, %v", body, err)
	}
	if scriptArgumentAfter(t, captured, "workshop_download_item") != "1623730" {
		t.Fatalf("command script = %q", captured)
	}
	if strings.Contains(captured, "fixture password") {
		t.Fatalf("Workshop download script exposed the saved password: %q", captured)
	}
	if strings.Index(captured, "force_install_dir") > strings.Index(captured, "login ") {
		t.Fatalf("force_install_dir must be configured before cached login: %q", captured)
	}
	stages, err := filepath.Glob(filepath.Join(destination, ".steamcmd-workshop-*"))
	if err != nil || len(stages) != 0 {
		t.Fatalf("command staging was retained: %#v, %v", stages, err)
	}
}

func TestDownloadWorkshopToRejectsMissingResultWithoutReplacingPrevious(t *testing.T) {
	client, cfg := newTestClient(t)
	client.runCommand = func(context.Context, string, string, ...string) ([]byte, error) {
		return []byte("Success. Downloaded item 123456789"), nil
	}
	destination := filepath.Join(cfg.RuntimeRoot, "mods", "staging", "missing")
	previous := filepath.Join(destination, "123456789")
	if err := os.MkdirAll(previous, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(previous, "keep.txt"), []byte("keep"), 0o644); err != nil {
		t.Fatal(err)
	}

	err := client.DownloadWorkshopTo(t.Context(), "1623730", "123456789", destination)
	if err == nil || !strings.Contains(err.Error(), "did not produce a complete Workshop item") {
		t.Fatalf("DownloadWorkshopTo error = %v", err)
	}
	if body, readErr := os.ReadFile(filepath.Join(previous, "keep.txt")); readErr != nil || string(body) != "keep" {
		t.Fatalf("previous item changed after incomplete download: %q, %v", body, readErr)
	}
}

func TestDownloadWorkshopToRejectsZeroExitSteamCMDFailure(t *testing.T) {
	client, cfg := newTestClient(t)
	client.runCommand = func(context.Context, string, string, ...string) ([]byte, error) {
		return []byte("ERROR! Download item 123456789 failed (Failure) for fixture_user with fixture password."), nil
	}
	destination := filepath.Join(cfg.RuntimeRoot, "mods", "staging", "zero-exit-failure")

	err := client.DownloadWorkshopTo(t.Context(), "1623730", "123456789", destination)
	if err == nil || !strings.Contains(err.Error(), "failed to download") || !strings.Contains(err.Error(), "decryption key") {
		t.Fatalf("DownloadWorkshopTo error = %v", err)
	}
	if strings.Contains(err.Error(), "fixture_user") || strings.Contains(err.Error(), "fixture password") {
		t.Fatalf("Workshop failure leaked credentials: %v", err)
	}
	if _, statErr := os.Stat(filepath.Join(destination, "123456789")); !os.IsNotExist(statErr) {
		t.Fatalf("failed item became visible: %v", statErr)
	}
}

func TestDownloadWorkshopToCancellationLeavesNoVisibleItem(t *testing.T) {
	client, cfg := newTestClient(t)
	started := make(chan struct{})
	client.runCommand = func(ctx context.Context, _, _ string, _ ...string) ([]byte, error) {
		close(started)
		<-ctx.Done()
		return []byte("partial"), ctx.Err()
	}
	destination := filepath.Join(cfg.RuntimeRoot, "mods", "staging", "cancel")
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan error, 1)
	go func() {
		done <- client.DownloadWorkshopTo(ctx, "1623730", "123456789", destination)
	}()
	<-started
	cancel()
	err := <-done
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("DownloadWorkshopTo error = %v", err)
	}
	if _, statErr := os.Stat(filepath.Join(destination, "123456789")); !os.IsNotExist(statErr) {
		t.Fatalf("cancelled item became visible: %v", statErr)
	}
}

func TestDownloadWorkshopToAppliesCommandTimeout(t *testing.T) {
	client, cfg := newTestClient(t)
	client.timeout = 30 * time.Millisecond
	client.runCommand = func(ctx context.Context, _, _ string, _ ...string) ([]byte, error) {
		<-ctx.Done()
		return nil, ctx.Err()
	}
	err := client.DownloadWorkshopTo(t.Context(), "1623730", "123456789", filepath.Join(cfg.RuntimeRoot, "mods", "staging", "timeout"))
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("DownloadWorkshopTo error = %v", err)
	}
}

func TestDownloadWorkshopToSerializesClientsSharingSteamCMD(t *testing.T) {
	first, cfg := newTestClient(t)
	second := New(cfg)
	second.goos = "windows"
	var active atomic.Int32
	var maximum atomic.Int32
	run := func(_ context.Context, _, _ string, args ...string) ([]byte, error) {
		current := active.Add(1)
		for {
			observed := maximum.Load()
			if current <= observed || maximum.CompareAndSwap(observed, current) {
				break
			}
		}
		defer active.Add(-1)
		time.Sleep(40 * time.Millisecond)
		script := credentialScript(t, args)
		stage := scriptArgumentAfter(t, script, "force_install_dir")
		values := scriptValuesAfter(script, "workshop_download_item", 2)
		item := filepath.Join(stage, "steamapps", "workshop", "content", values[0], values[1])
		if err := os.MkdirAll(item, 0o755); err != nil {
			return nil, err
		}
		return nil, os.WriteFile(filepath.Join(item, "Info.json"), []byte(`{"PackageName":"Fixture"}`), 0o644)
	}
	first.runCommand = run
	second.runCommand = run

	var wait sync.WaitGroup
	errorsFound := make(chan error, 2)
	for index, client := range []*Client{first, second} {
		wait.Add(1)
		go func(index int, client *Client) {
			defer wait.Done()
			errorsFound <- client.DownloadWorkshopTo(t.Context(), "1623730", "12345678"+string(rune('0'+index)), filepath.Join(cfg.RuntimeRoot, "mods", "staging", string(rune('a'+index))))
		}(index, client)
	}
	wait.Wait()
	close(errorsFound)
	for err := range errorsFound {
		if err != nil {
			t.Fatal(err)
		}
	}
	if maximum.Load() != 1 {
		t.Fatalf("maximum concurrent SteamCMD commands = %d, want 1", maximum.Load())
	}
}

func TestDownloadWorkshopToRejectsEscapingDestinationBeforeCommand(t *testing.T) {
	client, cfg := newTestClient(t)
	called := false
	client.runCommand = func(context.Context, string, string, ...string) ([]byte, error) {
		called = true
		return nil, nil
	}
	err := client.DownloadWorkshopTo(t.Context(), "1623730", "123456789", filepath.Join(cfg.RuntimeRoot, "..", "outside"))
	if err == nil || !strings.Contains(err.Error(), "escapes runtime root") {
		t.Fatalf("DownloadWorkshopTo error = %v", err)
	}
	if called {
		t.Fatal("SteamCMD ran for an escaping destination")
	}
}

func TestDownloadWorkshopToRedactsAccountNameFromErrors(t *testing.T) {
	client, cfg := newTestClient(t)
	client.runCommand = func(context.Context, string, string, ...string) ([]byte, error) {
		return []byte("login failed for fixture_user"), errors.New("exit status 1")
	}
	err := client.DownloadWorkshopTo(t.Context(), "1623730", "123456789", filepath.Join(cfg.RuntimeRoot, "mods", "staging", "secret"))
	if err == nil || strings.Contains(err.Error(), "fixture_user") || !strings.Contains(err.Error(), "[REDACTED]") {
		t.Fatalf("redacted error = %v", err)
	}
}

// TestLiveDownloadWorkshop exercises the official SteamCMD binary only when a
// developer explicitly opts in. It keeps the downloaded SteamCMD installation
// in the configured runtime root and removes just its uniquely named fixture.
func TestLiveDownloadWorkshop(t *testing.T) {
	if os.Getenv("PALPANEL_LIVE_STEAMCMD") != "1" {
		t.Skip("set PALPANEL_LIVE_STEAMCMD=1 to run the live SteamCMD Workshop check")
	}
	if runtime.GOOS != "windows" {
		t.Skip("native SteamCMD live check requires Windows")
	}
	cfg, err := appconfig.Load()
	if err != nil {
		t.Fatal(err)
	}
	if err := cfg.EnsureDirs(); err != nil {
		t.Fatal(err)
	}
	client := New(cfg)
	fixtureRoot := filepath.Join(cfg.RuntimeRoot, "mods", "fixtures", "live-steamcmd-"+time.Now().UTC().Format("20060102T150405"))
	if err := client.validateManaged(fixtureRoot); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = client.removeManagedDirectory(fixtureRoot) }()
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Minute)
	defer cancel()
	accountName := strings.TrimSpace(os.Getenv("PALPANEL_LIVE_STEAM_ACCOUNT"))
	password := os.Getenv("PALPANEL_LIVE_STEAM_PASSWORD")
	if err := ValidateAccountName(accountName); err != nil || password == "" {
		t.Fatalf("set PALPANEL_LIVE_STEAM_ACCOUNT and PALPANEL_LIVE_STEAM_PASSWORD for explicit login: %v", err)
	}
	if _, err := client.Authenticate(ctx, LoginRequest{AccountName: accountName, Password: password, SteamGuardCode: os.Getenv("PALPANEL_LIVE_STEAM_GUARD_CODE")}); err != nil {
		t.Fatal(err)
	}
	if err := client.DownloadWorkshopTo(ctx, cfg.WorkshopAppID, "3625364851", fixtureRoot); err != nil {
		t.Fatal(err)
	}
	if err := client.validateDownloadedTree(filepath.Join(fixtureRoot, "3625364851")); err != nil {
		t.Fatalf("live Workshop result validation failed: %v", err)
	}
}

// TestLiveAuthenticate exercises only the native SteamCMD login flow so a
// developer can approve a Steam Mobile confirmation without a second login
// being triggered immediately by a Workshop download.
func TestLiveAuthenticate(t *testing.T) {
	if os.Getenv("PALPANEL_LIVE_STEAMCMD") != "1" {
		t.Skip("set PALPANEL_LIVE_STEAMCMD=1 to run the live SteamCMD login check")
	}
	if runtime.GOOS != "windows" {
		t.Skip("native SteamCMD live check requires Windows")
	}
	cfg, err := appconfig.Load()
	if err != nil {
		t.Fatal(err)
	}
	if err := cfg.EnsureDirs(); err != nil {
		t.Fatal(err)
	}
	accountName := strings.TrimSpace(os.Getenv("PALPANEL_LIVE_STEAM_ACCOUNT"))
	password := os.Getenv("PALPANEL_LIVE_STEAM_PASSWORD")
	if err := ValidateAccountName(accountName); err != nil || password == "" {
		t.Fatalf("set PALPANEL_LIVE_STEAM_ACCOUNT and PALPANEL_LIVE_STEAM_PASSWORD for explicit login: %v", err)
	}
	client := New(cfg)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Minute)
	defer cancel()
	status, err := client.Authenticate(ctx, LoginRequest{
		AccountName:    accountName,
		Password:       password,
		SteamGuardCode: os.Getenv("PALPANEL_LIVE_STEAM_GUARD_CODE"),
	})
	if err != nil {
		t.Fatal(err)
	}
	if !status.LoggedIn {
		t.Fatalf("SteamCMD login completed without a verified status: %#v", status)
	}
}

func TestLiveCachedDownloadWorkshop(t *testing.T) {
	if os.Getenv("PALPANEL_LIVE_STEAMCMD") != "1" {
		t.Skip("set PALPANEL_LIVE_STEAMCMD=1 to run the cached Workshop download check")
	}
	if runtime.GOOS != "windows" {
		t.Skip("native SteamCMD live check requires Windows")
	}
	cfg, err := appconfig.Load()
	if err != nil {
		t.Fatal(err)
	}
	if err := cfg.EnsureDirs(); err != nil {
		t.Fatal(err)
	}
	client := New(cfg)
	status, err := client.CredentialStatus("")
	if err != nil || !status.PasswordConfigured {
		t.Fatalf("configure and approve Steam credentials before the cached download check: %#v, %v", status, err)
	}
	fixtureRoot := filepath.Join(cfg.RuntimeRoot, "mods", "fixtures", "live-steamcmd-cached-"+time.Now().UTC().Format("20060102T150405"))
	if err := client.validateManaged(fixtureRoot); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = client.removeManagedDirectory(fixtureRoot) }()
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Minute)
	defer cancel()
	if err := client.DownloadWorkshopTo(ctx, cfg.WorkshopAppID, "3625364851", fixtureRoot); err != nil {
		t.Fatal(err)
	}
	if err := client.validateDownloadedTree(filepath.Join(fixtureRoot, "3625364851")); err != nil {
		t.Fatalf("cached Workshop result validation failed: %v", err)
	}
}

func newTestClient(t *testing.T) (*Client, appconfig.Config) {
	t.Helper()
	t.Setenv("PALPANEL_CREDENTIALS_KEY_FILE", "")
	runtimeRoot := filepath.Join(t.TempDir(), "runtime with space \u4e2d\u6587")
	cfg := appconfig.Config{
		RuntimeRoot: runtimeRoot,
		DataDir:     filepath.Join(runtimeRoot, "data"), ServerDir: filepath.Join(runtimeRoot, "palworld"),
		ToolsDir: filepath.Join(runtimeRoot, "temp"), SteamCMDDir: filepath.Join(runtimeRoot, "steamcmd"),
		UploadsDir: filepath.Join(runtimeRoot, "mods", "staging"), BackupsDir: filepath.Join(runtimeRoot, "data", "backups"),
		LogsDir: filepath.Join(runtimeRoot, "data", "logs"), DBPath: filepath.Join(runtimeRoot, "data", "database", "panel.db"),
		SaveIndexCacheDir: filepath.Join(runtimeRoot, "data", "save-index"), SteamCMDDownloadMaxBytes: 4 << 20,
	}
	if err := cfg.EnsureDirs(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(cfg.SteamCMDBinaryPath(), []byte("MZ-fixture"), 0o755); err != nil {
		t.Fatal(err)
	}
	client := New(cfg)
	client.goos = "windows"
	credentials := map[string]any{
		"version": 1, "account_name": "fixture_user", "password": "fixture password",
		"last_verified_at": time.Now().UTC().Format(time.RFC3339),
	}
	body, err := json.Marshal(credentials)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(cfg.SteamWorkshopCredentialsPath()), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(cfg.SteamWorkshopCredentialsPath(), body, 0o600); err != nil {
		t.Fatal(err)
	}
	return client, cfg
}

func credentialScript(t *testing.T, args []string) string {
	t.Helper()
	path := argumentAfter(t, args, "+runscript")
	body, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read SteamCMD script: %v", err)
	}
	return string(body)
}

func scriptArgumentAfter(t *testing.T, script, command string) string {
	t.Helper()
	values := scriptValuesAfter(script, command, 1)
	if len(values) != 1 {
		t.Fatalf("script command %s not found in %q", command, script)
	}
	return values[0]
}

func scriptValuesAfter(script, command string, count int) []string {
	for _, line := range strings.Split(script, "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(line, command+" ") {
			continue
		}
		rest := strings.TrimSpace(strings.TrimPrefix(line, command))
		if count == 1 && strings.HasPrefix(rest, `"`) {
			if decoded, err := strconv.Unquote(rest); err == nil {
				return []string{decoded}
			}
		}
		fields := strings.Fields(rest)
		if len(fields) < count {
			return nil
		}
		values := append([]string(nil), fields[:count]...)
		for index, value := range values {
			if decoded, err := strconv.Unquote(value); err == nil {
				values[index] = decoded
			}
		}
		return values
	}
	return nil
}

func argumentAfter(t *testing.T, args []string, name string) string {
	t.Helper()
	values := valuesAfter(args, name, 1)
	if len(values) != 1 {
		t.Fatalf("argument %s not found in %#v", name, args)
	}
	return values[0]
}

func valuesAfter(args []string, name string, count int) []string {
	for index, value := range args {
		if value == name && index+count < len(args) {
			return args[index+1 : index+1+count]
		}
	}
	return nil
}
