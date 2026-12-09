package paldefender

import (
	"archive/zip"
	"bytes"
	"context"
	"os"
	"path/filepath"
	"testing"

	"palpanel/internal/appconfig"
	"palpanel/internal/db"
)

func buildTestZip(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("create zip entry %s: %v", name, err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatalf("write zip entry %s: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("close zip: %v", err)
	}
	return buf.Bytes()
}

func TestInstallArchiveAndCapabilities(t *testing.T) {
	root := t.TempDir()
	cfg := appconfig.Config{
		RuntimeRoot: root,
		DataDir:     filepath.Join(root, "data"),
		ServerDir:   filepath.Join(root, "server"),
		BackupsDir:  filepath.Join(root, "backups"),
	}
	if err := os.MkdirAll(cfg.DataDir, 0o755); err != nil {
		t.Fatal(err)
	}
	store, err := db.Open(filepath.Join(root, "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	mgr := NewManager(cfg, store)

	archive := buildTestZip(t, map[string]string{
		"release/Win64/d3d9.dll":        "loader-bytes",
		"release/Win64/PalDefender.dll": "defender-bytes",
	})
	status, err := mgr.InstallArchive(context.Background(), "PalDefender-v2.0.0.zip", archive)
	if err != nil {
		t.Fatalf("InstallArchive failed: %v", err)
	}
	if !status.Installed {
		t.Fatalf("expected status.Installed=true after archive install")
	}

	report, err := mgr.Capabilities(context.Background())
	if err != nil {
		t.Fatalf("Capabilities failed: %v", err)
	}
	if !report.Installed || !report.Features["templates"] || len(report.MissingPerms) == 0 {
		t.Fatalf("unexpected capabilities report: %+v", report)
	}
}
