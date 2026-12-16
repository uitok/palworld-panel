package paldefender

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestDisableAndEnablePreservePalDefenderData(t *testing.T) {
	manager, cleanup := testManager(t)
	defer cleanup()
	if err := os.WriteFile(manager.cfg.PalServerExePath(), []byte("server"), 0o600); err != nil {
		t.Fatal(err)
	}
	writeTestFile(t, filepath.Join(manager.cfg.Win64Dir(), "d3d9.dll"), "loader")
	writeTestFile(t, filepath.Join(manager.cfg.Win64Dir(), "PalDefender.dll"), "defender")
	writeTestFile(t, manager.configPath(), `{"enabled":true}`)
	writeTestFile(t, manager.restConfigPath(), `{"Enabled":true}`)
	writeTestFile(t, filepath.Join(manager.tokensDir(), "Panel.json"), `{"Token":"secret"}`)

	status, err := manager.Disable(context.Background())
	if err != nil {
		t.Fatalf("Disable returned error: %v", err)
	}
	if status.Installed || !status.Disabled {
		t.Fatalf("disabled status = %#v", status)
	}
	for _, name := range []string{"d3d9.dll", "PalDefender.dll"} {
		if fileExists(filepath.Join(manager.cfg.Win64Dir(), name)) {
			t.Fatalf("%s remained in Win64", name)
		}
		if !fileExists(filepath.Join(manager.disabledDir(), name)) {
			t.Fatalf("%s was not isolated", name)
		}
	}
	for _, path := range []string{manager.configPath(), manager.restConfigPath(), filepath.Join(manager.tokensDir(), "Panel.json")} {
		if !fileExists(path) {
			t.Fatalf("preserved file missing: %s", path)
		}
	}

	status, err = manager.Enable(context.Background())
	if err != nil {
		t.Fatalf("Enable returned error: %v", err)
	}
	if !status.Installed || status.Disabled {
		t.Fatalf("enabled status = %#v", status)
	}
}

func TestStatusDetectsLatestPalDefenderScanFailures(t *testing.T) {
	manager, cleanup := testManager(t)
	defer cleanup()
	logDir := filepath.Join(manager.cfg.PalDefenderDir(), "Logs")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	oldLog := filepath.Join(logDir, "old.log")
	newLog := filepath.Join(logDir, "new.log")
	writeTestFile(t, oldLog, "[SCAN] OldCaptureSuccess = N/A")
	writeTestFile(t, newLog, "[info] Starting PalDefender Anti Cheat\n[SCAN] PalCaptureSuccess = N/A\nsignature scan failed")
	now := time.Now()
	if err := os.Chtimes(oldLog, now.Add(-time.Hour), now.Add(-time.Hour)); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(newLog, now, now); err != nil {
		t.Fatal(err)
	}
	status, err := manager.Status(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !status.Degraded || status.IncompatibleReason == "" || len(status.ScanErrors) != 2 {
		t.Fatalf("degraded status = %#v", status)
	}
	if !strings.Contains(status.Warnings[0], "incompatible") {
		t.Fatalf("warnings = %#v", status.Warnings)
	}
}

func TestStatusIgnoresEarlierSessionScanFailuresInSameDayLog(t *testing.T) {
	manager, cleanup := testManager(t)
	defer cleanup()
	logDir := filepath.Join(manager.cfg.PalDefenderDir(), "Logs")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	logPath := filepath.Join(logDir, "2026-12-16.log")
	writeTestFile(t, logPath, strings.Join([]string{
		"[info] Starting PalDefender Anti Cheat",
		"[error] [PalDefender] [SCAN] PalCaptureSuccess = N/A",
		"[info] Starting PalDefender Anti Cheat",
		"[info] PalDefender v1.10.0 initialized successfully",
	}, "\n"))
	status, err := manager.Status(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if status.Degraded || len(status.ScanErrors) != 0 {
		t.Fatalf("expected clean status after restart in same-day log, got %#v", status)
	}
}
