package catalogsync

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
	"testing"

	"palpanel/internal/appconfig"
	"palpanel/internal/pallocalize"
)

func buildTestCatalogZip(t *testing.T, files map[string][]byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(content); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestSyncLatestAndReset(t *testing.T) {
	t.Cleanup(pallocalize.ResetOverlay)
	zipBytes := buildTestCatalogZip(t, map[string][]byte{
		"manifest.json":       []byte(`{"version":"1.1.0","game_version":"1.1"}`),
		"pals.zh-CN.json":     []byte(`[{"id":"V11_BossCompanion","name":"高塔同伴测试"}]`),
		"assets/pals/v11.png": []byte("pngdata"),
		"../escape.txt":       []byte("blocked"),
	})
	sum := sha256.Sum256(zipBytes)
	digest := "sha256:" + hex.EncodeToString(sum[:])

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/releases":
			_ = json.NewEncoder(w).Encode([]ghRelease{{
				TagName: "catalog-v1.1.0", Name: "Catalog v1.1.0", PublishedAt: "2026-12-16T00:00:00Z",
				Assets: []ghAsset{{Name: "palpanel-catalog-v1.1.0.zip", Size: int64(len(zipBytes)), Digest: digest, BrowserDownloadURL: srv.URL + "/dl"}},
			}})
		case "/dl":
			_, _ = w.Write(zipBytes)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	cfg := appconfig.Config{DataDir: t.TempDir()}
	mgr := NewManager(cfg)
	mgr.releasesURL = srv.URL + "/releases"
	mgr.proxyURL = nil

	status, err := mgr.SyncLatest(context.Background())
	if err != nil {
		t.Fatalf("SyncLatest failed: %v", err)
	}
	if !status.Installed || status.Manifest == nil || status.Manifest.Version != "1.1.0" || status.AssetCounts["pals"] != 1 {
		t.Fatalf("unexpected status: %+v", status)
	}
	if got := pallocalize.PalName("V11_BossCompanion"); got != "高塔同伴测试" {
		t.Fatalf("PalName = %q", got)
	}
	if _, err := os.Stat(filepath.Join(cfg.DataDir, "escape.txt")); !os.IsNotExist(err) {
		t.Fatalf("traversal file should not exist")
	}
	afterReset, err := mgr.Reset(context.Background())
	if err != nil {
		t.Fatalf("Reset failed: %v", err)
	}
	if afterReset.Installed || afterReset.Stats.OverlayActive {
		t.Fatalf("expected clean state after reset: %+v", afterReset)
	}
}
