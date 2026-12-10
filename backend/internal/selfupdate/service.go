package selfupdate

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"palpanel/internal/networkproxy"
)

const (
	repository  = "uitok/palworld-panel"
	releaseBase = "https://github.com/" + repository + "/releases/download"
)

var (
	ErrInput       = errors.New("invalid update version or rollback options")
	ErrMirror      = errors.New("mirror must match the HTTPS prefix configured by the host administrator")
	ErrBusy        = errors.New("a panel update is already running")
	ErrUnavailable = errors.New("the requested panel update or rollback is not available")
	ErrUpstream    = errors.New("could not check the official GitHub release")

	versionPattern  = regexp.MustCompile(`^v?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[a-zA-Z0-9]+([.-][a-zA-Z0-9]+)*)?$`)
	hostnamePattern = regexp.MustCompile(`^([a-zA-Z0-9-]+\.)+[a-zA-Z][a-zA-Z0-9-]*$`)
)

type CheckItem struct {
	ID string `json:"id"`
	OK bool   `json:"ok"`
}

type CheckResult struct {
	CurrentVersion    string      `json:"current_version"`
	LatestTag         string      `json:"latest_tag"`
	ReleaseNotes      string      `json:"release_notes"`
	Platform          string      `json:"platform"`
	AssetName         string      `json:"asset_name"`
	AssetAvailable    bool        `json:"asset_available"`
	ChecksumAvailable bool        `json:"checksum_available"`
	UpdateAvailable   bool        `json:"update_available"`
	ApplyAvailable    bool        `json:"apply_available"`
	RollbackAvailable bool        `json:"rollback_available"`
	ConfiguredMirror  string      `json:"configured_mirror"`
	Busy              bool        `json:"busy"`
	Checks            []CheckItem `json:"checks"`
}

type ApplyRequest struct {
	Version  string `json:"version"`
	Mirror   string `json:"mirror"`
	Rollback bool   `json:"rollback"`
}

type ApplyResult struct {
	TargetVersion string `json:"target_version"`
	Rollback      bool   `json:"rollback"`
}

type release struct {
	Tag        string `json:"tag_name"`
	Body       string `json:"body"`
	Draft      bool   `json:"draft"`
	Prerelease bool   `json:"prerelease"`
	Assets     []struct {
		Name  string `json:"name"`
		State string `json:"state"`
	} `json:"assets"`
}

func (r release) hasAsset(name string) bool {
	for _, asset := range r.Assets {
		if asset.Name == name && asset.State == "uploaded" {
			return true
		}
	}
	return false
}

type Service struct {
	current       string
	platform      string
	runtimeRoot   string
	allowedMirror string
	proxy         *networkproxy.Service
	latestURL     string

	cacheMu sync.Mutex
	etag    string
	cached  release

	runMu sync.Mutex
	busy  bool
}

func New(current, runtimeRoot string, proxy *networkproxy.Service) *Service {
	mirror, _ := normalizeMirror(os.Getenv("PALPANEL_UPDATE_MIRROR"))
	return &Service{
		current: current, platform: runtime.GOOS, runtimeRoot: runtimeRoot,
		allowedMirror: mirror, proxy: proxy,
		latestURL: "https://api.github.com/repos/" + repository + "/releases/latest",
	}
}

func (s *Service) Check(ctx context.Context, rawMirror string) (CheckResult, error) {
	if _, err := s.mirror(rawMirror); err != nil {
		return CheckResult{}, err
	}
	latest, err := s.latest(ctx)
	if err != nil {
		return CheckResult{}, err
	}
	local := s.local()
	result := s.localStatus(local)
	asset := s.assetName(latest.Tag)
	available := asset != "" && latest.hasAsset(asset)
	hasChecksum := latest.hasAsset("checksums.txt") || latest.hasAsset("SHA256SUMS")
	update := newer(s.current, latest.Tag)
	result.LatestTag, result.ReleaseNotes = latest.Tag, latest.Body
	result.AssetName, result.AssetAvailable, result.ChecksumAvailable = asset, available, hasChecksum
	result.UpdateAvailable = update
	result.ApplyAvailable = local.launcher != "" && available && hasChecksum && update && !result.Busy
	result.Checks = append(result.Checks,
		CheckItem{ID: "platform_asset", OK: available},
		CheckItem{ID: "checksum_manifest", OK: hasChecksum},
	)
	return result, nil
}

func (s *Service) LocalStatus() CheckResult {
	return s.localStatus(s.local())
}

func (s *Service) localStatus(local localUpdater) CheckResult {
	s.runMu.Lock()
	busy := s.busy || local.pending
	s.runMu.Unlock()
	return CheckResult{
		CurrentVersion: s.current, Platform: s.platform, ConfiguredMirror: s.allowedMirror,
		Busy: busy, RollbackAvailable: local.launcher != "" && local.previous != "" && !busy,
		Checks: []CheckItem{
			{ID: "installed_version", OK: validVersion(s.current)},
			{ID: "local_updater", OK: local.launcher != ""},
			{ID: "rollback_release", OK: local.previous != ""},
		},
	}
}

func (s *Service) Apply(ctx context.Context, req ApplyRequest, report func(error)) (ApplyResult, error) {
	if req.Rollback && (req.Version != "" || req.Mirror != "") || !req.Rollback && !validVersion(req.Version) {
		return ApplyResult{}, ErrInput
	}
	mirror, err := s.mirror(req.Mirror)
	if err != nil {
		return ApplyResult{}, err
	}
	local := s.local()
	if local.launcher == "" {
		return ApplyResult{}, ErrUnavailable
	}
	if local.pending {
		return ApplyResult{}, ErrBusy
	}
	tag := req.Version
	if req.Rollback {
		tag = local.previous
		if tag == "" {
			return ApplyResult{}, ErrUnavailable
		}
	} else {
		ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
		defer cancel()
		latest, err := s.latest(ctx)
		if err != nil {
			return ApplyResult{}, err
		}
		if tag != latest.Tag || !newer(s.current, tag) || !latest.hasAsset(s.assetName(tag)) ||
			(!latest.hasAsset("checksums.txt") && !latest.hasAsset("SHA256SUMS")) {
			return ApplyResult{}, ErrUnavailable
		}
	}
	s.runMu.Lock()
	if s.busy {
		s.runMu.Unlock()
		return ApplyResult{}, ErrBusy
	}
	s.busy = true
	s.runMu.Unlock()

	go func() {
		err := s.run(local, tag, mirror, req.Rollback)
		if err != nil {
			// Do not log network URLs or subprocess output. Download proxy configuration can contain credentials.
			log.Printf("panel update target %s: updater failed (%T)", tag, err)
		}
		if report != nil {
			report(err)
		}
		s.runMu.Lock()
		s.busy = false
		s.runMu.Unlock()
	}()
	return ApplyResult{TargetVersion: tag, Rollback: req.Rollback}, nil
}

func (s *Service) latest(ctx context.Context) (release, error) {
	s.cacheMu.Lock()
	cached, etag := s.cached, s.etag
	s.cacheMu.Unlock()
	client, err := s.httpClient(10 * time.Second)
	if err != nil {
		return release{}, ErrUpstream
	}
	defer client.CloseIdleConnections()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.latestURL, nil)
	if err != nil {
		return release{}, ErrUpstream
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "PalPanel-SelfUpdate")
	if etag != "" {
		req.Header.Set("If-None-Match", etag)
	}
	resp, err := client.Do(req)
	if err != nil {
		return release{}, ErrUpstream
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotModified && etag != "" {
		return cached, nil
	}
	var candidate release
	if resp.StatusCode != http.StatusOK ||
		json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&candidate) != nil ||
		!validVersion(candidate.Tag) || strings.Contains(candidate.Tag, "-") || candidate.Draft || candidate.Prerelease {
		return release{}, ErrUpstream
	}
	s.cacheMu.Lock()
	s.etag, s.cached = resp.Header.Get("ETag"), candidate
	s.cacheMu.Unlock()
	return candidate, nil
}

func (s *Service) proxyURL() (string, error) {
	if s.proxy == nil {
		return "", nil
	}
	return s.proxy.InstallProxyURL()
}

func (s *Service) httpClient(timeout time.Duration) (*http.Client, error) {
	proxy, err := s.proxyURL()
	if err != nil {
		return nil, err
	}
	client, err := networkproxy.HTTPClient(nil, proxy, timeout)
	if err != nil {
		return nil, err
	}
	client.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		host := req.URL.Hostname()
		if len(via) >= 5 || req.URL.Scheme != "https" || req.URL.Port() != "" || req.URL.User != nil ||
			(host != "github.com" && host != "api.github.com" && host != "release-assets.githubusercontent.com" &&
				host != "objects.githubusercontent.com" && !strings.EqualFold(req.URL.Host, via[0].URL.Host)) {
			return ErrUpstream
		}
		return nil
	}
	return client, nil
}

func (s *Service) assetName(tag string) string {
	if runtime.GOARCH != "amd64" {
		return ""
	}
	switch s.platform {
	case "linux":
		return fmt.Sprintf("palpanel_%s_linux_amd64.tar.gz", tag)
	case "windows":
		return fmt.Sprintf("palpanel_%s_windows_amd64.zip", tag)
	default:
		return ""
	}
}

func (s *Service) mirror(raw string) (string, error) {
	if raw == "" {
		return "", nil
	}
	mirror, err := normalizeMirror(raw)
	if err != nil || mirror == "" || mirror != s.allowedMirror {
		return "", ErrMirror
	}
	return mirror, nil
}

func normalizeMirror(raw string) (string, error) {
	if raw == "" {
		return "", nil
	}
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || parsed.Scheme != "https" || parsed.User != nil || parsed.Port() != "" ||
		parsed.RawQuery != "" || parsed.ForceQuery || parsed.Fragment != "" || parsed.RawPath != "" ||
		!hostnamePattern.MatchString(parsed.Hostname()) || net.ParseIP(parsed.Hostname()) != nil ||
		!regexp.MustCompile(`^(?:/[a-zA-Z0-9_.-]+)*/?$`).MatchString(parsed.Path) {
		return "", ErrMirror
	}
	for _, part := range strings.Split(parsed.Path, "/") {
		if part == ".." || part == "." {
			return "", ErrMirror
		}
	}
	return "https://" + strings.ToLower(parsed.Hostname()) + strings.TrimRight(parsed.Path, "/"), nil
}

func validVersion(tag string) bool { return len(tag) <= 100 && versionPattern.MatchString(tag) }

func newer(current, candidate string) bool {
	if !validVersion(current) || !validVersion(candidate) || strings.Contains(candidate, "-") {
		return false
	}
	currentCore, suffix, _ := strings.Cut(strings.TrimPrefix(current, "v"), "-")
	old := strings.Split(currentCore, ".")
	next := strings.Split(strings.TrimPrefix(candidate, "v"), ".")
	for i := range old {
		// Core identifiers have no leading zero. Compare lengths first to avoid integer overflow.
		if len(next[i]) != len(old[i]) {
			return len(next[i]) > len(old[i])
		}
		if next[i] != old[i] {
			return next[i] > old[i]
		}
	}
	return suffix != ""
}

type localUpdater struct {
	launcher string
	root     string
	previous string
	system   bool
	pending  bool
}
