package steamcmd

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"debug/elf"
	"debug/pe"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"palpanel/internal/appconfig"
	"palpanel/internal/networkproxy"
)

const (
	depotReleaseBase = "https://github.com/SteamRE/DepotDownloader/releases/download/DepotDownloader_3.4.0/"
	maxDepotZip      = 96 << 20
	maxDepotExpanded = 192 << 20
)

var ErrDepotUnsupported = errors.New("DepotDownloader QR login is unavailable on this platform")

type depotRelease struct {
	url, sha256 string
}

var depotReleases = map[string]depotRelease{
	"linux/amd64":   {depotReleaseBase + "DepotDownloader-linux-x64.zip", "a999dec66b4850fc961bd50366696d23c2d0fad7b18790e6a5647b2f19097a53"},
	"linux/arm64":   {depotReleaseBase + "DepotDownloader-linux-arm64.zip", "d9fb612ccebc1db8eeea3b4045d2221ec70431381393ce908fb72f01d4f9c812"},
	"windows/amd64": {depotReleaseBase + "DepotDownloader-windows-x64.zip", "41c9e9f0df54b3ad02e67a11726756e5c73283bd7c2e1b04acfa5ae4c2ed3767"},
}

// DepotDownloader owns the native executable and the private QR account cache.
// Store one instance per panel, including across copies of the mods manager.
type DepotDownloader struct {
	files        *Client
	release      depotRelease
	run          depotCommand
	prepareCache func(context.Context, string, string) (string, func() error, error)

	gate   chan struct{}
	change sync.Mutex // serializes start, cancel, and clear
	state  sync.Mutex // protects the in-memory QR attempt and status snapshots
	active *depotAttempt
}

func NewDepotDownloader(cfg appconfig.Config) *DepotDownloader {
	return &DepotDownloader{
		files: New(cfg), release: depotReleases[runtime.GOOS+"/"+runtime.GOARCH],
		run: runDepotCommand, prepareCache: prepareDepotCache, gate: make(chan struct{}, 1),
	}
}

func (d *DepotDownloader) Supported() bool { return d.release.url != "" }

func (d *DepotDownloader) ensure(ctx context.Context) (string, error) {
	if !d.Supported() {
		return "", ErrDepotUnsupported
	}
	cfg := d.files.cfg
	binary, err := filepath.Abs(cfg.DepotDownloaderBinaryPath())
	if err != nil {
		return "", err
	}
	if err := cfg.ValidateRuntimePath(binary); err != nil {
		return "", err
	}
	if err := validateDepotBinary(binary); err == nil {
		if runtime.GOOS != "windows" {
			if err := os.Chmod(binary, 0o755); err != nil {
				return "", err
			}
		}
		return binary, nil
	}
	hash, err := hex.DecodeString(d.release.sha256)
	if err != nil || len(hash) != sha256.Size {
		return "", errors.New("invalid pinned DepotDownloader checksum")
	}
	directory := filepath.Dir(binary)
	if err := os.MkdirAll(directory, 0o755); err != nil {
		return "", err
	}
	rawProxy, err := d.files.network.InstallProxyURL()
	if err != nil {
		return "", err
	}
	client := d.files.httpClient
	if rawProxy != "" {
		client, err = networkproxy.HTTPClient(client, rawProxy, defaultDownloadTimeout)
		if err != nil {
			return "", err
		}
		defer client.CloseIdleConnections()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, d.release.url, nil)
	if err != nil {
		return "", err
	}
	response, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("download DepotDownloader: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK || response.ContentLength > maxDepotZip {
		return "", fmt.Errorf("unexpected DepotDownloader archive response (HTTP %d)", response.StatusCode)
	}
	archive, err := os.CreateTemp(directory, ".depot-download-*.zip")
	if err != nil {
		return "", err
	}
	defer os.Remove(archive.Name())
	defer archive.Close()
	digest := sha256.New()
	size, err := io.Copy(io.MultiWriter(archive, digest), io.LimitReader(response.Body, maxDepotZip+1))
	if err != nil {
		return "", err
	}
	if size > maxDepotZip || !strings.EqualFold(hex.EncodeToString(digest.Sum(nil)), d.release.sha256) {
		return "", errors.New("DepotDownloader archive exceeds size limit or failed SHA-256 verification")
	}
	entry, err := depotZipEntry(archive, size, filepath.Base(binary))
	if err != nil {
		return "", err
	}
	stage, err := os.CreateTemp(directory, ".depot-install-*")
	if err != nil {
		return "", err
	}
	defer os.Remove(stage.Name())
	if err := extractDepotBinary(stage, entry); err != nil {
		return "", err
	}
	if err := cfg.ValidateRuntimePath(binary); err != nil {
		return "", err
	}
	if err := os.Rename(stage.Name(), binary); err != nil {
		return "", fmt.Errorf("install verified DepotDownloader: %w", err)
	}
	return binary, nil
}

func depotZipEntry(reader io.ReaderAt, size int64, name string) (*zip.File, error) {
	archive, err := zip.NewReader(reader, size)
	if err != nil {
		return nil, err
	}
	var executable *zip.File
	var expanded uint64
	if len(archive.File) > 32 {
		return nil, errors.New("too many DepotDownloader archive entries")
	}
	for _, entry := range archive.File {
		path := entry.Name
		if !fs.ValidPath(path) || path == "." || strings.ContainsAny(path, "\\:") || !entry.Mode().IsRegular() {
			return nil, errors.New("unsafe DepotDownloader archive entry")
		}
		if entry.UncompressedSize64 > maxDepotExpanded-expanded {
			return nil, errors.New("DepotDownloader archive exceeds extraction limit")
		}
		expanded += entry.UncompressedSize64
		if path == name {
			if executable != nil {
				return nil, errors.New("duplicate DepotDownloader executable")
			}
			executable = entry
		}
	}
	if executable == nil {
		return nil, errors.New("DepotDownloader archive has no native executable")
	}
	return executable, nil
}

func extractDepotBinary(target *os.File, entry *zip.File) error {
	defer target.Close()
	source, err := entry.Open()
	if err != nil {
		return err
	}
	defer source.Close()
	size, err := io.Copy(target, io.LimitReader(source, maxDepotExpanded+1))
	if err != nil || uint64(size) != entry.UncompressedSize64 {
		return errors.New("incomplete DepotDownloader extraction")
	}
	if err := target.Chmod(0o755); err != nil {
		return err
	}
	if err := target.Close(); err != nil {
		return err
	}
	return validateDepotBinary(target.Name())
}

func validateDepotBinary(path string) error {
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return errors.New("DepotDownloader executable must be a regular file")
	}
	if runtime.GOOS == "windows" {
		binary, err := pe.Open(path)
		if err != nil {
			return err
		}
		defer binary.Close()
		if binary.Machine == pe.IMAGE_FILE_MACHINE_AMD64 && binary.OptionalHeader != nil &&
			binary.Characteristics&pe.IMAGE_FILE_EXECUTABLE_IMAGE != 0 &&
			binary.Characteristics&pe.IMAGE_FILE_DLL == 0 {
			return nil
		}
	} else {
		binary, err := elf.Open(path)
		if err != nil {
			return err
		}
		defer binary.Close()
		machine := elf.EM_X86_64
		if runtime.GOARCH == "arm64" {
			machine = elf.EM_AARCH64
		}
		if binary.Machine == machine && binary.Entry != 0 && (binary.Type == elf.ET_EXEC || binary.Type == elf.ET_DYN) {
			return nil
		}
	}
	return errors.New("DepotDownloader executable does not match the native platform")
}
