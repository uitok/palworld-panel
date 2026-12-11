package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

func TestResolveHelperPath(t *testing.T) {
	for _, name := range []string{"palpanel-server.exe", "sav-cli.exe", "palcalc-bridge.exe"} {
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			legacy := filepath.Join(root, name)
			bundled := filepath.Join(root, "bin", name)
			if _, err := resolveHelperPath(root, name); err == nil {
				t.Fatal("missing helper was accepted")
			}
			if err := os.WriteFile(legacy, nil, 0o600); err != nil {
				t.Fatal(err)
			}
			if got, err := resolveHelperPath(root, name); err != nil || got != legacy {
				t.Fatalf("legacy helper = %q, %v; want %q", got, err, legacy)
			}
			if err := os.MkdirAll(bundled, 0o700); err != nil {
				t.Fatal(err)
			}
			if got, err := resolveHelperPath(root, name); err != nil || got != legacy {
				t.Fatalf("helper with directory at bin path = %q, %v; want %q", got, err, legacy)
			}
			if err := os.Remove(bundled); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(bundled, nil, 0o600); err != nil {
				t.Fatal(err)
			}
			if got, err := resolveHelperPath(root, name); err != nil || got != bundled {
				t.Fatalf("bundled helper = %q, %v; want %q", got, err, bundled)
			}
		})
	}
}

func TestStartChildRedirectsOutputToSavCLILog(t *testing.T) {
	job, err := createKillOnCloseJob()
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(job)

	logPath := filepath.Join(t.TempDir(), "sav-cli.log")
	child, err := startChild(
		job,
		os.Args[0],
		[]string{"-test.run=TestLauncherChildHelper"},
		map[string]string{"PALPANEL_LAUNCHER_CHILD_HELPER": "1"},
		logPath,
	)
	if err != nil {
		t.Fatal(err)
	}
	if err := <-child.done; err != nil {
		t.Fatalf("helper process failed: %v", err)
	}
	child.closeLog()

	body, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatal(err)
	}
	text := string(body)
	if !strings.Contains(text, "sav-cli stdout marker") || !strings.Contains(text, "sav-cli stderr marker") {
		t.Fatalf("sav-cli.log did not receive both output streams: %q", text)
	}
}

func TestLauncherChildHelper(t *testing.T) {
	if os.Getenv("PALPANEL_LAUNCHER_CHILD_HELPER") != "1" {
		return
	}
	fmt.Fprintln(os.Stdout, "sav-cli stdout marker")
	fmt.Fprintln(os.Stderr, "sav-cli stderr marker")
	os.Exit(0)
}

func TestLoadTrayIconAndTooltipCopy(t *testing.T) {
	pngBytes, err := renderPalPanelIconPNG(32)
	if err != nil || len(pngBytes) < 32 {
		t.Fatalf("renderPalPanelIconPNG failed: len=%d err=%v", len(pngBytes), err)
	}
	hicon, owned := loadTrayIcon()
	if hicon == 0 {
		t.Fatal("loadTrayIcon returned zero handle")
	}
	if owned {
		destroyIconProc.Call(hicon)
	}

	var buf [8]uint16
	copyUTF16(buf[:], "PalPanel-LongTooltip")
	if buf[len(buf)-1] != 0 {
		t.Fatal("copyUTF16 did not null-terminate truncated buffer")
	}
	if got := windows.UTF16ToString(buf[:]); got != "PalPane" {
		t.Fatalf("copyUTF16 = %q, want %q", got, "PalPane")
	}
}

func TestTrayControllerRunAndClose(t *testing.T) {
	tray := newTrayController("PalPanel Test", nil, nil)
	done := make(chan error, 1)
	go func() {
		done <- tray.Run()
	}()

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		tray.mu.Lock()
		hwnd := tray.hwnd
		tray.mu.Unlock()
		if hwnd != 0 {
			break
		}
		select {
		case err := <-done:
			if errors.Is(err, errTrayUnavailable) {
				t.Skip("system tray unavailable in this session")
			}
			t.Fatalf("tray exited early: %v", err)
		default:
			time.Sleep(20 * time.Millisecond)
		}
	}

	tray.Close()
	select {
	case err := <-done:
		if err != nil && !errors.Is(err, errTrayUnavailable) {
			t.Fatalf("tray Run returned error after Close: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("tray Run did not exit after Close")
	}
}
