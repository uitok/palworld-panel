package server

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"palpanel/internal/appconfig"
	"palpanel/internal/db"
	"palpanel/internal/docker"
	"palpanel/internal/palconfig"
)

func TestInitializeConfigEnablesRESTForPanelOverview(t *testing.T) {
	root := t.TempDir()
	cfg := appconfig.Config{
		DataDir:             root,
		ServerDir:           filepath.Join(root, "server"),
		WinePrefixDir:       filepath.Join(root, "wineprefix"),
		ToolsDir:            filepath.Join(root, "tools"),
		SteamCMDDir:         filepath.Join(root, "tools", "steamcmd"),
		UploadsDir:          filepath.Join(root, "uploads"),
		BackupsDir:          filepath.Join(root, "backups"),
		LogsDir:             filepath.Join(root, "logs"),
		DBPath:              filepath.Join(root, "test.db"),
		DockerBinary:        "docker",
		DockerImage:         "test-image",
		DockerContainer:     "test-container",
		GamePort:            8211,
		QueryPort:           27015,
		RCONPort:            35575,
		RESTPort:            63108,
		PalworldRESTBaseURL: "http://127.0.0.1:63108/v1/api",
		PalworldRESTUser:    "admin",
		PalworldRESTPass:    "secret-admin-password",
	}
	if err := cfg.EnsureDirs(); err != nil {
		t.Fatalf("EnsureDirs returned error: %v", err)
	}
	if err := palconfig.Write(cfg.DefaultPalWorldSettingsPath(), palconfig.Settings{
		"RESTAPIEnabled": "False",
		"RESTAPIPort":    "8212",
		"RCONEnabled":    "False",
		"RCONPort":       "25575",
		"AdminPassword":  "",
		"ServerName":     "Default Palworld Server",
	}); err != nil {
		t.Fatalf("writing default settings returned error: %v", err)
	}
	store, err := db.Open(cfg.DBPath)
	if err != nil {
		t.Fatalf("db.Open returned error: %v", err)
	}
	defer store.Close()

	manager := NewManager(cfg, store, docker.NewRunner(cfg))
	if err := manager.InitializeConfig(context.Background()); err != nil {
		t.Fatalf("InitializeConfig returned error: %v", err)
	}
	settings, err := palconfig.Read(cfg.PalWorldSettingsPath())
	if err != nil {
		t.Fatalf("reading initialized config returned error: %v", err)
	}
	if settings["RESTAPIEnabled"] != "True" {
		t.Fatalf("RESTAPIEnabled = %q", settings["RESTAPIEnabled"])
	}
	if settings["RESTAPIPort"] != strconv.Itoa(cfg.RESTPort) {
		t.Fatalf("RESTAPIPort = %q", settings["RESTAPIPort"])
	}
	if settings["AdminPassword"] != "secret-admin-password" {
		t.Fatalf("AdminPassword was not copied from config")
	}
	if settings["RCONEnabled"] != "True" || settings["RCONPort"] != strconv.Itoa(cfg.RCONPort) {
		t.Fatalf("RCON settings = enabled %q, port %q", settings["RCONEnabled"], settings["RCONPort"])
	}
}

func TestSaveStartupConfigMarksRestartOnlyWhenRunningRoomChanges(t *testing.T) {
	root := t.TempDir()
	cfg := appconfig.Config{DataDir: root, DBPath: filepath.Join(root, "test.db"), ServerDir: filepath.Join(root, "server"), GamePort: 8211}
	store, err := db.Open(cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	manager := NewManager(cfg, store, docker.NewRunner(cfg))
	ctx := t.Context()
	if err := manager.InitializeConfig(ctx); err != nil {
		t.Fatal(err)
	}
	manager.configApplyStatus = func(context.Context) (Status, error) {
		return Status{Container: docker.ContainerStatus{Exists: true, Status: "running"}}, nil
	}

	startup := DefaultStartupConfig(cfg)
	name := "Default Palworld Server"
	_, room, err := manager.SaveStartupConfig(ctx, startup, StartupRoomUpdate{ServerName: &name})
	if err != nil || room.PendingRestart {
		t.Fatalf("unchanged room: pending_restart=%t, err=%v", room.PendingRestart, err)
	}
	name = "New room"
	_, room, err = manager.SaveStartupConfig(ctx, startup, StartupRoomUpdate{ServerName: &name})
	if err != nil || !room.PendingRestart {
		t.Fatalf("changed name: pending_restart=%t, err=%v", room.PendingRestart, err)
	}

	if err := store.DeleteKV(ctx, "pending_restart"); err != nil {
		t.Fatal(err)
	}
	password := "example"
	_, room, err = manager.SaveStartupConfig(ctx, startup, StartupRoomUpdate{ServerPassword: &password})
	if err != nil || !room.PendingRestart || !room.ServerPasswordConfigured {
		t.Fatalf("changed password: room=%+v, err=%v", room, err)
	}
	pending, _, err := store.GetKV(ctx, "pending_restart")
	if err != nil || pending != "true" {
		t.Fatalf("persisted pending_restart=%q, err=%v", pending, err)
	}
}

func TestSetStartupConfigPersistsOnlyValidInput(t *testing.T) {
	m := newStartupConfigTestManager(t)
	ctx := t.Context()
	saved, err := m.SetStartupConfig(ctx, StartupConfig{Players: 12})
	if err != nil || saved.Port != 8211 || saved.Players != 12 || saved.LogFormat != "text" {
		t.Fatalf("normalized startup config = %+v, %v", saved, err)
	}
	invalid := saved
	invalid.Port = 65536
	if _, err := m.SetStartupConfig(ctx, invalid); err == nil {
		t.Fatal("SetStartupConfig accepted a port above 65535")
	}
	if got, err := m.StartupConfig(ctx); err != nil || got != saved {
		t.Fatalf("stored config = %+v, %v, want %+v", got, err, saved)
	}
}

func TestStartupRoomReadsSettingsAndPendingRestart(t *testing.T) {
	m := newStartupConfigTestManager(t)
	ctx := t.Context()
	if got, err := m.StartupRoom(ctx); err != nil || got != (StartupRoom{ServerName: "Default Palworld Server"}) {
		t.Fatalf("room without INI = %+v, %v", got, err)
	}

	writeFile(t, m.cfg.PalWorldSettingsPath(), startupOptionsMarker+"ServerName=\"My Room\",ServerPassword=\"example\")\n")
	if err := m.store.SetKV(ctx, "pending_restart", "true"); err != nil {
		t.Fatal(err)
	}
	want := StartupRoom{ServerName: "My Room", ServerPasswordConfigured: true, PendingRestart: true}
	if got, err := m.StartupRoom(ctx); err != nil || got != want {
		t.Fatalf("configured room = %+v, %v, want %+v", got, err, want)
	}

	writeFile(t, m.cfg.PalWorldSettingsPath(), startupOptionsMarker+"ServerName=\"unterminated)\n")
	if _, err := m.StartupRoom(ctx); err == nil {
		t.Fatal("StartupRoom accepted malformed settings")
	}
}

func TestValidateStartupReportsMissingFiles(t *testing.T) {
	m := newStartupConfigTestManager(t)
	ctx := t.Context()
	if err := m.SetRuntimeMode(ctx, RuntimeWineDocker); err != nil {
		t.Fatal(err)
	}
	issues := m.ValidateStartup(ctx)
	checkIssue := func(field, severity, file string) bool {
		return slices.ContainsFunc(issues, func(issue ValidationIssue) bool {
			return issue.Field == field && issue.Severity == severity && strings.Contains(issue.Message, file)
		})
	}
	if !checkIssue("server", "error", "PalServer.exe") || !checkIssue("config", "warning", "PalWorldSettings.ini") {
		t.Fatalf("expected missing server and config diagnostics: %+v", issues)
	}

	writeFile(t, m.cfg.PalServerExePath(), "server fixture")
	writeFile(t, m.cfg.PalWorldSettingsPath(), startupOptionsMarker+"ServerName=\"My Room\",DayTimeSpeedRate=not-a-number)\n")
	issues = m.ValidateStartup(ctx)
	if !checkIssue("DayTimeSpeedRate", "error", "") || checkIssue("server", "error", "PalServer.exe") {
		t.Fatalf("expected the invalid INI setting to be reported: %+v", issues)
	}

	writeFile(t, m.cfg.PalWorldSettingsPath(), startupOptionsMarker+"ServerName=\"My Room\",DayTimeSpeedRate=1)\n")
	if issues := m.ValidateStartup(ctx); len(issues) != 0 {
		t.Fatalf("valid startup produced issues: %+v", issues)
	}
}

func newStartupConfigTestManager(t *testing.T) Manager {
	t.Helper()
	root := t.TempDir()
	cfg := appconfig.Config{DataDir: root, ServerDir: filepath.Join(root, "server"), GamePort: 8211}
	store, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := store.Close(); err != nil {
			t.Error(err)
		}
	})
	return NewManager(cfg, store, docker.NewRunner(cfg))
}

func TestInitializeConfigPreservesExistingINI(t *testing.T) {
	m := newStartupConfigTestManager(t)
	path := m.cfg.PalWorldSettingsPath()
	const custom = "OptionSettings=(ServerName=\"Existing\")\n"
	writeFile(t, path, custom)
	if err := m.InitializeConfig(t.Context()); err != nil {
		t.Fatal(err)
	}
	assertMigrationFile(t, path, custom)

	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(path, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := m.InitializeConfig(t.Context()); err == nil || !strings.Contains(err.Error(), "is a directory") {
		t.Fatalf("InitializeConfig with an occupied INI path = %v", err)
	}
	if _, err := m.StartupRoom(t.Context()); err == nil {
		t.Fatal("StartupRoom accepted a directory in place of the INI")
	}
}

func TestStartRejectsInvalidStartupBeforeLaunching(t *testing.T) {
	m := newStartupConfigTestManager(t)
	ctx := t.Context()
	if err := m.SetRuntimeMode(ctx, RuntimeWineDocker); err != nil {
		t.Fatal(err)
	}
	if err := m.Start(ctx); err == nil || !strings.Contains(err.Error(), "startup validation failed: server: PalServer.exe not found") {
		t.Fatalf("start without server binary = %v", err)
	}
}

func TestValidateStartupReportsUnavailableStore(t *testing.T) {
	m := newStartupConfigTestManager(t)
	if err := m.store.Close(); err != nil {
		t.Fatal(err)
	}
	issues := m.ValidateStartup(t.Context())
	if len(issues) != 1 || issues[0].Severity != "error" || !strings.Contains(issues[0].Message, "database is closed") {
		t.Fatalf("startup diagnostics with closed store = %+v", issues)
	}
}
