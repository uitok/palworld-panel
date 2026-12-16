package server

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"palpanel/internal/appconfig"
	"palpanel/internal/db"
	"palpanel/internal/docker"
)

func TestLogsGameChannelUsesLatestPalDefenderMainLog(t *testing.T) {
	m, cleanup := newLogTestManager(t, "")
	defer cleanup()
	logsDir := filepath.Join(m.cfg.PalDefenderDir(), "Logs")
	oldPath := filepath.Join(logsDir, "2026-07-22.log")
	latestPath := filepath.Join(logsDir, "2026-07-23.log")
	writeFile(t, oldPath, "old game event\n")
	writeFile(t, latestPath, "latest game event\n")
	writeFile(t, filepath.Join(logsDir, "Cheats", "2026-07-24.log"), "cheat event\n")
	writeFile(t, filepath.Join(logsDir, "RESTAPI", "PD_2026-07-24.log"), "rest event\n")
	oldTime := time.Now().Add(-time.Hour)
	if err := os.Chtimes(oldPath, oldTime, oldTime); err != nil {
		t.Fatal(err)
	}

	result, err := m.Logs(context.Background(), LogQuery{Channel: "game", Tail: 80})
	if err != nil {
		t.Fatal(err)
	}
	if result.Source != "paldefender-game" || !result.Available || !strings.Contains(result.Logs, "latest game event") || strings.Contains(result.Logs, "rest event") || strings.Contains(result.Logs, "cheat event") {
		t.Fatalf("unexpected game log result: %#v", result)
	}
}

func TestLogsPalDefenderRESTChannelUsesLatestRESTLog(t *testing.T) {
	m, cleanup := newLogTestManager(t, "")
	defer cleanup()
	restDir := filepath.Join(m.cfg.PalDefenderDir(), "Logs", "RESTAPI")
	oldPath := filepath.Join(restDir, "PD_2026-07-22.log")
	latestPath := filepath.Join(restDir, "RESTAPI_2026-07-23.log")
	writeFile(t, oldPath, "old rest event\n")
	writeFile(t, latestPath, "latest rest event\n")
	oldTime := time.Now().Add(-time.Hour)
	if err := os.Chtimes(oldPath, oldTime, oldTime); err != nil {
		t.Fatal(err)
	}

	result, err := m.Logs(context.Background(), LogQuery{Channel: "paldefender-rest", Tail: 80})
	if err != nil {
		t.Fatal(err)
	}
	if result.Source != "paldefender-rest" || !result.Available || !strings.Contains(result.Logs, "latest rest event") {
		t.Fatalf("unexpected REST log result: %#v", result)
	}
}

func TestLogsPalDefenderDamageChannelsUseDedicatedDirectories(t *testing.T) {
	m, cleanup := newLogTestManager(t, "")
	defer cleanup()

	for _, tc := range []struct {
		channel string
		dir     string
	}{
		{channel: "paldefender-summon-damage", dir: "SummonDamage"},
		{channel: "paldefender-damage", dir: "Damage"},
	} {
		t.Run(tc.channel, func(t *testing.T) {
			missing, err := m.Logs(context.Background(), LogQuery{Channel: tc.channel, Tail: 80})
			if err != nil {
				t.Fatal(err)
			}
			if missing.Available || missing.Source != "none" || missing.Reason != "no_collection_source" {
				t.Fatalf("expected missing source before logs exist, got %#v", missing)
			}

			logDir := filepath.Join(m.cfg.PalDefenderDir(), "Logs", tc.dir)
			oldPath := filepath.Join(logDir, "2026-12-14.log")
			latestPath := filepath.Join(logDir, "2026-12-15.log")
			writeFile(t, oldPath, "older "+tc.channel+" hit\n")
			writeFile(t, latestPath, "latest "+tc.channel+" hit\n")
			oldTime := time.Now().Add(-time.Hour)
			if err := os.Chtimes(oldPath, oldTime, oldTime); err != nil {
				t.Fatal(err)
			}

			result, err := m.Logs(context.Background(), LogQuery{Channel: tc.channel, Tail: 80})
			if err != nil {
				t.Fatal(err)
			}
			if result.Source != tc.channel || !result.Available || !strings.Contains(result.Logs, "latest "+tc.channel+" hit") || strings.Contains(result.Logs, "older ") {
				t.Fatalf("unexpected %s log result: %#v", tc.channel, result)
			}
		})
	}
}

func TestLogsLauncherChannelKeepsPersistentLauncherOutput(t *testing.T) {
	m, cleanup := newLogTestManager(t, "")
	defer cleanup()
	writeFile(t, m.cfg.ServerLogPath(), "[palpanel] launcher output\n")
	writeFile(t, filepath.Join(m.cfg.PalDefenderDir(), "Logs", "2026-07-23.log"), "game event\n")

	result, err := m.Logs(context.Background(), LogQuery{Channel: "launcher", Tail: 80})
	if err != nil {
		t.Fatal(err)
	}
	if result.Source != "file" || !strings.Contains(result.Logs, "launcher output") || strings.Contains(result.Logs, "game event") {
		t.Fatalf("unexpected launcher log result: %#v", result)
	}
}

func TestLogsPreferPersistentFileAndRemainAvailableWhenStopped(t *testing.T) {
	m, cleanup := newLogTestManager(t, `
case "$1" in
  logs) echo "docker output" ;;
  inspect) printf '%s\n' '[{"RestartCount":0,"State":{"Status":"exited","OOMKilled":false,"ExitCode":0,"StartedAt":"","FinishedAt":""}}]' ;;
esac`)
	defer cleanup()
	writeFile(t, m.cfg.ServerLogPath(), "[INFO] keep\n[ERROR] selected\n")

	result, err := m.Logs(context.Background(), LogQuery{Tail: 80, Level: "error"})
	if err != nil {
		t.Fatal(err)
	}
	if result.Source != "file" || !result.Available || !strings.Contains(result.Logs, "selected") || strings.Contains(result.Logs, "keep") {
		t.Fatalf("unexpected log result: %#v", result)
	}
	if result.UpdatedAt == "" {
		t.Fatal("file log result is missing updated_at")
	}
}

func TestLogsFallBackToDocker(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX shell fixture exercises Docker log fallback")
	}
	m, cleanup := newLogTestManager(t, `
case "$1" in
  logs) echo "docker fallback output" ;;
  inspect) printf '%s\n' '[{"RestartCount":0,"State":{"Status":"running","OOMKilled":false,"ExitCode":0,"StartedAt":"","FinishedAt":""}}]' ;;
esac`)
	defer cleanup()

	result, err := m.Logs(context.Background(), LogQuery{Tail: 80, Search: "fallback"})
	if err != nil {
		t.Fatal(err)
	}
	if result.Source != "docker" || !result.Available || !strings.Contains(result.Logs, "fallback") {
		t.Fatalf("unexpected Docker fallback: %#v", result)
	}
}

func TestLogsReturnMetadataInsteadOfErrorWithoutCollectionSource(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX shell fixture exercises Docker log fallback")
	}
	m, cleanup := newLogTestManager(t, `
echo "No such object" >&2
exit 1`)
	defer cleanup()

	result, err := m.Logs(context.Background(), LogQuery{Tail: 80})
	if err != nil {
		t.Fatalf("empty logs must not be an API failure: %v", err)
	}
	if result.Source != "none" || result.Available || result.Reason != "not_started" || result.Logs != "" {
		t.Fatalf("unexpected unavailable result: %#v", result)
	}
}

func TestRollingLogWriterKeepsBoundedBackups(t *testing.T) {
	path := filepath.Join(t.TempDir(), "palserver.log")
	writer, err := newRollingLogWriter(path, 10, 2)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := writer.Write([]byte("abcdefghijklmnopqrstuvwxyz")); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		path:        "uvwxyz",
		path + ".1": "klmnopqrst",
		path + ".2": "abcdefghij",
	}
	for file, expected := range want {
		body, err := os.ReadFile(file)
		if err != nil || string(body) != expected {
			t.Errorf("%s = %q, %v; want %q", file, body, err, expected)
		}
	}
	if _, err := os.Stat(path + ".3"); !os.IsNotExist(err) {
		t.Fatalf("unexpected extra backup: %v", err)
	}
}

func newLogTestManager(t *testing.T, scriptBody string) (Manager, func()) {
	t.Helper()
	root := t.TempDir()
	fakeDocker := filepath.Join(root, "docker")
	if err := os.WriteFile(fakeDocker, []byte("#!/bin/sh\n"+scriptBody+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	cfg := appconfig.Config{
		DataDir: root, ServerDir: filepath.Join(root, "server"), WinePrefixDir: filepath.Join(root, "wineprefix"),
		ToolsDir: filepath.Join(root, "tools"), SteamCMDDir: filepath.Join(root, "steamcmd"), UploadsDir: filepath.Join(root, "uploads"),
		BackupsDir: filepath.Join(root, "backups"), LogsDir: filepath.Join(root, "logs"), DBPath: filepath.Join(root, "test.db"),
		DockerBinary: fakeDocker, DockerImage: "image", DockerContainer: "container", GamePort: 8211, QueryPort: 27015, RESTPort: 8212,
	}
	if err := cfg.EnsureDirs(); err != nil {
		t.Fatal(err)
	}
	store, err := db.Open(cfg.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	return NewManager(cfg, store, docker.NewRunner(cfg)), func() { _ = store.Close() }
}
