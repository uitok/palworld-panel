package catalogsync

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"palpanel/internal/networkproxy"
)

func (m Manager) publicHTTPClient() (*http.Client, error) {
	if m.proxyURL == nil {
		return m.client, nil
	}
	rawProxy, err := m.proxyURL()
	if err != nil {
		return nil, fmt.Errorf("read managed download proxy: %w", err)
	}
	if strings.TrimSpace(rawProxy) == "" {
		return m.client, nil
	}
	return networkproxy.HTTPClient(m.client, rawProxy, 60*time.Second)
}

func (m Manager) downloadBytes(ctx context.Context, url string, maxBytes int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "PalPanel")
	client, err := m.publicHTTPClient()
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("GET %s returned status %d", url, resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if int64(len(body)) > maxBytes {
		return nil, fmt.Errorf("download exceeds %d bytes", maxBytes)
	}
	return body, nil
}

func verifyDigest(name, digest string, data []byte) error {
	if strings.TrimSpace(digest) == "" {
		return fmt.Errorf("%s release asset has no SHA-256 digest", name)
	}
	want, ok := strings.CutPrefix(strings.TrimSpace(digest), "sha256:")
	if !ok {
		return fmt.Errorf("%s release asset uses an unsupported digest", name)
	}
	sum := sha256.Sum256(data)
	if !strings.EqualFold(hex.EncodeToString(sum[:]), want) {
		return fmt.Errorf("%s sha256 mismatch", name)
	}
	return nil
}

func (m Manager) readManifest() *Manifest {
	raw, err := os.ReadFile(filepath.Join(m.CatalogDir(), "manifest.json"))
	if err != nil {
		return nil
	}
	var manifest Manifest
	if err := json.Unmarshal(raw, &manifest); err != nil {
		return nil
	}
	return &manifest
}

func countFiles(dir string) int {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return 0
	}
	n := 0
	for _, entry := range entries {
		if !entry.IsDir() {
			n++
		}
	}
	return n
}

func normalizeCatalogTag(tag string) string {
	trimmed := strings.TrimSpace(tag)
	trimmed = strings.TrimPrefix(trimmed, "catalog-")
	trimmed = strings.TrimPrefix(trimmed, "v")
	trimmed = strings.TrimPrefix(trimmed, "V")
	return strings.TrimSpace(trimmed)
}
