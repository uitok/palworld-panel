package catalogsync

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"palpanel/internal/appconfig"
	"palpanel/internal/networkproxy"
	"palpanel/internal/pallocalize"
)

const (
	defaultRepo        = "uitok/palworld-panel"
	defaultReleasesURL = "https://api.github.com/repos/uitok/palworld-panel/releases?per_page=20"
	maxArchiveBytes    = 128 << 20
	maxExtractedBytes  = 256 << 20
)

type Manifest struct {
	Version     string `json:"version"`
	GameVersion string `json:"game_version,omitempty"`
	PublishedAt string `json:"published_at,omitempty"`
	Source      string `json:"source,omitempty"`
	AssetName   string `json:"asset_name,omitempty"`
	SHA256      string `json:"sha256,omitempty"`
}

type ReleaseInfo struct {
	TagName     string `json:"tag_name"`
	Name        string `json:"name"`
	PublishedAt string `json:"published_at"`
	AssetName   string `json:"asset_name"`
	AssetSize   int64  `json:"asset_size"`
	Digest      string `json:"digest,omitempty"`
	DownloadURL string `json:"download_url"`
}

type Status struct {
	Repo            string                   `json:"repo"`
	Installed       bool                     `json:"installed"`
	Manifest        *Manifest                `json:"manifest,omitempty"`
	Stats           pallocalize.CatalogStats `json:"stats"`
	AssetCounts     map[string]int           `json:"asset_counts"`
	LatestRelease   *ReleaseInfo             `json:"latest_release,omitempty"`
	UpdateAvailable bool                     `json:"update_available"`
	CheckError      string                   `json:"check_error,omitempty"`
}

type Manager struct {
	cfg         appconfig.Config
	client      *http.Client
	proxyURL    func() (string, error)
	releasesURL string
	mu          *sync.Mutex
}

func NewManager(cfg appconfig.Config) Manager {
	transport, _ := networkproxy.Transport("")
	proxyService := networkproxy.New(cfg)
	url := strings.TrimSpace(os.Getenv("PALPANEL_CATALOG_RELEASES_URL"))
	if url == "" {
		url = defaultReleasesURL
	}
	return Manager{
		cfg:         cfg,
		client:      &http.Client{Transport: transport, Timeout: 60 * time.Second},
		proxyURL:    proxyService.InstallProxyURL,
		releasesURL: url,
		mu:          &sync.Mutex{},
	}
}

func (m Manager) CatalogDir() string {
	return filepath.Join(m.cfg.DataDir, "catalog")
}

func (m Manager) AssetsDir() string {
	return filepath.Join(m.CatalogDir(), "assets")
}

func (m Manager) LoadInstalled() error {
	return pallocalize.LoadOverlay(m.CatalogDir())
}

func (m Manager) Status(ctx context.Context, checkRemote bool) Status {
	manifest := m.readManifest()
	assetCounts := map[string]int{
		"pals":  countFiles(filepath.Join(m.AssetsDir(), "pals")),
		"items": countFiles(filepath.Join(m.AssetsDir(), "items")),
		"skins": countFiles(filepath.Join(m.AssetsDir(), "skins")),
	}
	stats := pallocalize.Stats()
	installed := manifest != nil || stats.OverlayActive || assetCounts["pals"] > 0 || assetCounts["items"] > 0 || assetCounts["skins"] > 0
	status := Status{
		Repo:        defaultRepo,
		Installed:   installed,
		Manifest:    manifest,
		Stats:       stats,
		AssetCounts: assetCounts,
	}
	if checkRemote {
		rel, err := m.LatestRelease(ctx)
		if err != nil {
			status.CheckError = err.Error()
		} else if rel != nil {
			status.LatestRelease = rel
			currentVer := ""
			if manifest != nil {
				currentVer = strings.TrimSpace(manifest.Version)
			}
			remoteVer := normalizeCatalogTag(rel.TagName)
			status.UpdateAvailable = !installed || (remoteVer != "" && !strings.EqualFold(currentVer, remoteVer))
		}
	}
	return status
}

func (m Manager) SyncLatest(ctx context.Context) (Status, error) {
	rel, err := m.LatestRelease(ctx)
	if err != nil {
		return Status{}, err
	}
	if rel == nil {
		return Status{}, fmt.Errorf("no catalog release package (palpanel-catalog*.zip) found in %s", defaultRepo)
	}
	data, err := m.downloadBytes(ctx, rel.DownloadURL, maxArchiveBytes)
	if err != nil {
		return Status{}, err
	}
	if err := verifyDigest(rel.AssetName, rel.Digest, data); err != nil {
		return Status{}, err
	}
	return m.installBytes(ctx, rel.AssetName, data, normalizeCatalogTag(rel.TagName), "github_release", rel.PublishedAt)
}

func (m Manager) InstallArchive(ctx context.Context, filename string, data []byte) (Status, error) {
	if !strings.HasSuffix(strings.ToLower(strings.TrimSpace(filename)), ".zip") {
		return Status{}, fmt.Errorf("catalog package must be a .zip archive")
	}
	if len(data) == 0 || len(data) > maxArchiveBytes {
		return Status{}, fmt.Errorf("catalog archive size must be between 1 byte and %d MiB", maxArchiveBytes>>20)
	}
	return m.installBytes(ctx, filepath.Base(filename), data, "", "offline_upload", time.Now().UTC().Format(time.RFC3339))
}

func (m Manager) Reset(ctx context.Context) (Status, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := os.RemoveAll(m.CatalogDir()); err != nil {
		return Status{}, err
	}
	pallocalize.ResetOverlay()
	return m.Status(ctx, false), nil
}

type ghRelease struct {
	TagName     string    `json:"tag_name"`
	Name        string    `json:"name"`
	PublishedAt string    `json:"published_at"`
	Draft       bool      `json:"draft"`
	Prerelease  bool      `json:"prerelease"`
	Assets      []ghAsset `json:"assets"`
}

type ghAsset struct {
	Name               string `json:"name"`
	Size               int64  `json:"size"`
	Digest             string `json:"digest,omitempty"`
	BrowserDownloadURL string `json:"browser_download_url"`
}

func (m Manager) LatestRelease(ctx context.Context) (*ReleaseInfo, error) {
	raw, err := m.downloadBytes(ctx, m.releasesURL, 4<<20)
	if err != nil {
		return nil, err
	}
	var releases []ghRelease
	if err := json.Unmarshal(raw, &releases); err != nil {
		return nil, fmt.Errorf("decode GitHub releases: %w", err)
	}
	var fallback *ReleaseInfo
	for _, rel := range releases {
		if rel.Draft || rel.Prerelease {
			continue
		}
		for _, asset := range rel.Assets {
			lower := strings.ToLower(strings.TrimSpace(asset.Name))
			if !strings.HasSuffix(lower, ".zip") || !strings.Contains(lower, "palpanel-catalog") {
				continue
			}
			info := &ReleaseInfo{
				TagName: rel.TagName, Name: rel.Name, PublishedAt: rel.PublishedAt,
				AssetName: asset.Name, AssetSize: asset.Size, Digest: asset.Digest, DownloadURL: asset.BrowserDownloadURL,
			}
			if strings.HasPrefix(strings.ToLower(strings.TrimSpace(rel.TagName)), "catalog-") {
				return info, nil
			}
			if fallback == nil {
				fallback = info
			}
		}
	}
	return fallback, nil
}

func (m Manager) installBytes(ctx context.Context, assetName string, data []byte, fallbackVersion, source, publishedAt string) (Status, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := os.MkdirAll(m.cfg.DataDir, 0o755); err != nil {
		return Status{}, err
	}
	stage, err := os.MkdirTemp(m.cfg.DataDir, ".catalog-stage-*")
	if err != nil {
		return Status{}, err
	}
	defer os.RemoveAll(stage)
	if _, err := extractCatalogZip(data, stage); err != nil {
		return Status{}, err
	}
	sum := sha256.Sum256(data)
	manifest := Manifest{Source: source, AssetName: assetName, PublishedAt: publishedAt, SHA256: hex.EncodeToString(sum[:])}
	if raw, err := os.ReadFile(filepath.Join(stage, "manifest.json")); err == nil {
		_ = json.Unmarshal(raw, &manifest)
		manifest.Source = source
		manifest.AssetName = assetName
		manifest.SHA256 = hex.EncodeToString(sum[:])
		if manifest.PublishedAt == "" {
			manifest.PublishedAt = publishedAt
		}
	}
	if strings.TrimSpace(manifest.Version) == "" {
		manifest.Version = fallbackVersion
	}
	if strings.TrimSpace(manifest.Version) == "" {
		manifest.Version = "custom"
	}
	encoded, _ := json.MarshalIndent(manifest, "", "  ")
	if err := os.WriteFile(filepath.Join(stage, "manifest.json"), append(encoded, '\n'), 0o644); err != nil {
		return Status{}, err
	}
	if err := pallocalize.LoadOverlay(stage); err != nil {
		_ = pallocalize.LoadOverlay(m.CatalogDir())
		return Status{}, fmt.Errorf("validate catalog overlay: %w", err)
	}
	target := m.CatalogDir()
	backup := target + ".old"
	_ = os.RemoveAll(backup)
	hadTarget := false
	if _, err := os.Stat(target); err == nil {
		hadTarget = true
		if err := os.Rename(target, backup); err != nil {
			_ = pallocalize.LoadOverlay(target)
			return Status{}, err
		}
	}
	if err := os.Rename(stage, target); err != nil {
		if hadTarget {
			_ = os.Rename(backup, target)
		}
		_ = pallocalize.LoadOverlay(target)
		return Status{}, err
	}
	_ = os.RemoveAll(backup)
	_ = pallocalize.LoadOverlay(target)
	return m.Status(ctx, false), nil
}
