package steamcmd

import (
	"archive/zip"
	"bytes"
	"compress/flate"
	"context"
	"crypto/sha256"
	"debug/elf"
	"debug/pe"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"google.golang.org/protobuf/encoding/protowire"

	"palpanel/internal/appconfig"
	"palpanel/internal/networkproxy"
)

func newWorkshopDepotFixture(t *testing.T, installOffline bool) *DepotDownloader {
	t.Helper()
	root := t.TempDir()
	d := NewDepotDownloader(appconfig.Config{RuntimeRoot: root, DataDir: root, ToolsDir: filepath.Join(root, "tools")})
	if !d.Supported() {
		t.Skip("native DepotDownloader platform required")
	}
	if installOffline {
		if err := os.MkdirAll(d.files.cfg.DepotDownloaderDir(), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(d.files.cfg.DepotDownloaderBinaryPath(), workshopDepotFixtureBinary(t), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	d.prepareCache = func(_ context.Context, directory, _ string) (string, func() error, error) {
		return filepath.Join(directory, "account.config"), func() error { return nil }, nil
	}
	t.Cleanup(func() { d.CancelQR() })
	return d
}

func workshopDepotFixtureBinary(t *testing.T) []byte {
	t.Helper()
	// The process is stubbed, so the installer fixture only needs the native
	// image headers. This avoids copying and scanning the running test binary.
	var image bytes.Buffer
	write := func(value any) {
		if err := binary.Write(&image, binary.LittleEndian, value); err != nil {
			t.Fatal(err)
		}
	}
	if runtime.GOOS == "windows" {
		var dos [64]byte
		copy(dos[:], "MZ")
		binary.LittleEndian.PutUint32(dos[0x3c:], uint32(len(dos)))
		image.Write(dos[:])
		image.WriteString("PE\x00\x00")
		optional := pe.OptionalHeader64{Magic: 0x20b, AddressOfEntryPoint: 0x1000}
		optional.NumberOfRvaAndSizes = uint32(len(optional.DataDirectory))
		write(pe.FileHeader{
			Machine: pe.IMAGE_FILE_MACHINE_AMD64, SizeOfOptionalHeader: uint16(binary.Size(optional)),
			Characteristics: pe.IMAGE_FILE_EXECUTABLE_IMAGE,
		})
		write(optional)
	} else {
		header := elf.Header64{Type: uint16(elf.ET_EXEC), Machine: uint16(elf.EM_X86_64), Version: 1, Entry: 0x1000}
		if runtime.GOARCH == "arm64" {
			header.Machine = uint16(elf.EM_AARCH64)
		}
		copy(header.Ident[:], elf.ELFMAG)
		header.Ident[elf.EI_CLASS] = byte(elf.ELFCLASS64)
		header.Ident[elf.EI_DATA] = byte(elf.ELFDATA2LSB)
		header.Ident[elf.EI_VERSION] = byte(elf.EV_CURRENT)
		header.Ehsize = uint16(binary.Size(header))
		write(header)
	}
	return image.Bytes()
}

func TestWorkshopDepotInstallsPinnedZipThroughInstallProxy(t *testing.T) {
	d := newWorkshopDepotFixture(t, false)
	binary := workshopDepotFixtureBinary(t)
	var archive bytes.Buffer
	writer := zip.NewWriter(&archive)
	file, err := writer.Create(filepath.Base(d.files.cfg.DepotDownloaderBinaryPath()))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := file.Write(binary); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}

	urls := make(chan string, 3)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		urls <- req.URL.String()
		_, _ = w.Write(archive.Bytes())
	}))
	defer upstream.Close()
	setDepotFixtureProxy(t, d, upstream.URL, true)
	d.release = depotRelease{"http://release.invalid/depot.zip", strings.Repeat("0", 64)}
	if _, err := d.ensure(t.Context()); err == nil || !strings.Contains(err.Error(), "SHA-256") {
		t.Fatalf("invalid checksum accepted: %v", err)
	}
	if _, err := os.Stat(d.files.cfg.DepotDownloaderBinaryPath()); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("failed verification installed binary: %v", err)
	}
	d.release.sha256 = fmt.Sprintf("%x", sha256.Sum256(archive.Bytes()))
	installed, err := d.ensure(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(installed)
	if err != nil || !bytes.Equal(got, binary) {
		t.Fatalf("installed executable differs: %v", err)
	}
	if runtime.GOOS != "windows" {
		info, err := os.Stat(installed)
		if err != nil || info.Mode().Perm() != 0o755 {
			t.Fatalf("installed permissions: %v, %v", info, err)
		}
	}
	if _, err := d.ensure(t.Context()); err != nil {
		t.Fatalf("offline reuse: %v", err)
	}
	if len(urls) != 2 || <-urls != d.release.url || <-urls != d.release.url {
		t.Fatal("expected two proxied downloads and offline reuse on the third call")
	}
}

func TestWorkshopDepotRejectsUnsafeZipEntries(t *testing.T) {
	for _, name := range []string{"../escape", "sub/../../escape", "/absolute", "C:escape", "sub\\escape"} {
		t.Run(name, func(t *testing.T) {
			var data bytes.Buffer
			writer := zip.NewWriter(&data)
			for _, path := range []string{"DepotDownloader", name} {
				if _, err := writer.Create(path); err != nil {
					t.Fatal(err)
				}
			}
			if err := writer.Close(); err != nil {
				t.Fatal(err)
			}
			if _, err := depotZipEntry(bytes.NewReader(data.Bytes()), int64(data.Len()), "DepotDownloader"); err == nil {
				t.Fatal("unsafe archive accepted")
			}
		})
	}
}

func setDepotFixtureProxy(t *testing.T, d *DepotDownloader, upstream string, install bool) {
	t.Helper()
	enabled := true
	update := networkproxy.ConfigUpdate{CommunityProxyURL: &upstream, CommunityEnabled: &enabled}
	if install {
		update = networkproxy.ConfigUpdate{InstallProxyURL: &upstream, InstallEnabled: &enabled}
	}
	if _, err := d.files.network.Update(update); err != nil {
		t.Fatal(err)
	}
}

func workshopDepotFixtureCache(t *testing.T, account string) []byte {
	t.Helper()
	entry := protowire.AppendString(protowire.AppendTag(nil, 1, protowire.BytesType), account)
	entry = protowire.AppendString(protowire.AppendTag(entry, 2, protowire.BytesType), "fixture-only-token")
	body := protowire.AppendBytes(protowire.AppendTag(nil, 4, protowire.BytesType), entry)
	var packed bytes.Buffer
	deflate, err := flate.NewWriter(&packed, flate.DefaultCompression)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = deflate.Write(body)
	if err := deflate.Close(); err != nil {
		t.Fatal(err)
	}
	return packed.Bytes()
}

func TestWorkshopDepotQRSupportsProxyPersistsCacheAndDownloadsAtomically(t *testing.T) {
	d := newWorkshopDepotFixture(t, true)
	const account = "legacy.user-1@example.com"
	const challenge = "https://s.team/q/1/fixture-only"
	const rotated = "https://s.team/q/1/fixture-rotated"
	cache := workshopDepotFixtureCache(t, account)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.Method != http.MethodConnect || req.Host != "steam.fixture.invalid:443" {
			http.Error(w, "unexpected proxy target", http.StatusBadRequest)
			return
		}
		conn, _, err := w.(http.Hijacker).Hijack()
		if err == nil {
			defer conn.Close()
			_, _ = io.WriteString(conn, "HTTP/1.1 200 Connection Established\r\n\r\npong")
		}
	}))
	defer upstream.Close()
	setDepotFixtureProxy(t, d, upstream.URL, false) // Community fallback
	rotate, approve := make(chan struct{}), make(chan struct{})
	d.run = func(ctx context.Context, _ string, directory string, env, args []string, out io.Writer) error {
		bridge, err := checkDepotFixtureEnv(ctx, env, directory)
		if err != nil {
			return err
		}
		if err := checkDepotFixtureTunnel(ctx, bridge); err != nil {
			return err
		}
		if !slices.Equal(args, []string{"-qr", "-remember-password", "-app", "1623730", "-pubfile", "0"}) {
			return fmt.Errorf("unexpected args: %v", args)
		}
		fmt.Fprintln(out, "Scan", challenge)
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-rotate:
			fmt.Fprintln(out, "Scan", rotated)
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-approve:
			if err := os.WriteFile(filepath.Join(directory, "account.config"), cache, 0o600); err != nil {
				return err
			}
			// The stock probe can exit before the separate license callback.
			fmt.Fprintln(out, " Done!\nUsing Steam3 suggested CellID: 42")
			return errors.New("pubfile 0 has no item")
		}
	}
	started, err := d.StartQR(t.Context(), "1623730")
	if err != nil || started.State != QRPendingScan || started.ChallengeURL != challenge || started.SessionID == "" {
		t.Fatalf("start = %+v, %v", started, err)
	}
	if _, err := time.Parse(time.RFC3339, started.ExpiresAt); err != nil {
		t.Fatalf("invalid expiry: %v", err)
	}
	close(rotate)
	if state := waitWorkshopDepotQR(t, d, func(state QRStatus) bool { return state.ChallengeURL == rotated }); state.SessionID != started.SessionID {
		t.Fatal("rotation replaced the session")
	}
	close(approve)
	verified := waitWorkshopDepotQR(t, d, func(state QRStatus) bool { return state.State == QRAuthorized })
	if verified.AccountName != account || verified.ChallengeURL != "" {
		t.Fatalf("authorized = %+v", verified)
	}

	d = NewDepotDownloader(d.files.cfg)
	d.prepareCache = func(_ context.Context, directory, _ string) (string, func() error, error) {
		return filepath.Join(directory, "account.config"), func() error { return nil }, nil
	}
	persisted, err := d.LoginStatus()
	if err != nil || !persisted.LoggedIn || persisted.AuthMethod != "qr" || persisted.LastVerifiedAt == "" {
		t.Fatalf("reloaded = %+v, %v", persisted, err)
	}
	const item = "123456789"
	destination := filepath.Join(d.files.cfg.DataDir, "workshop")
	active := filepath.Join(destination, item)
	if err := os.MkdirAll(active, 0o700); err != nil {
		t.Fatal(err)
	}
	existing := filepath.Join(active, "old.pak")
	if err := os.WriteFile(existing, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	complete := false
	d.run = func(ctx context.Context, _ string, directory string, env, args []string, out io.Writer) error {
		bridge, err := checkDepotFixtureEnv(ctx, env, directory)
		if err != nil {
			return err
		}
		if err := checkDepotFixtureTunnel(ctx, bridge); err != nil {
			return err
		}
		if len(args) != 9 || !slices.Equal(args, []string{"-app", "1623730", "-pubfile", item, "-dir", args[5], "-username", account, "-remember-password"}) {
			return fmt.Errorf("unexpected args: %v", args)
		}
		reloaded, err := os.ReadFile(filepath.Join(directory, "account.config"))
		if err != nil || !bytes.Equal(cache, reloaded) {
			return errors.New("cached token was not restored")
		}
		if err := os.WriteFile(filepath.Join(args[5], "new.pak"), []byte("new"), 0o600); err != nil {
			return err
		}
		if complete {
			fmt.Fprintln(out, "Total downloaded: 3 bytes")
		}
		return nil
	}
	if err := d.DownloadWorkshopTo(t.Context(), "1623730", item, destination); err == nil {
		t.Fatal("incomplete download was activated")
	}
	if old, err := os.ReadFile(existing); err != nil || string(old) != "old" {
		t.Fatalf("previous item changed: %s, %v", old, err)
	}
	complete = true
	if err := d.DownloadWorkshopTo(t.Context(), "1623730", item, destination); err != nil {
		t.Fatal(err)
	}
	if got, err := os.ReadFile(filepath.Join(active, "new.pak")); err != nil || string(got) != "new" {
		t.Fatalf("activated contents = %q, %v", got, err)
	}
	if _, err := os.Stat(existing); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("previous item still present after activation")
	}
	if err := d.Clear(t.Context()); err != nil {
		t.Fatal(err)
	}
	if status, err := d.LoginStatus(); err != nil || status.LoggedIn {
		t.Fatalf("cleared status = %+v, %v", status, err)
	}
}

func checkDepotFixtureEnv(ctx context.Context, env []string, directory string) (string, error) {
	values := map[string]string{}
	for _, entry := range env {
		key, value, _ := strings.Cut(entry, "=")
		values[key] = value
	}
	for _, key := range []string{"HOME", "USERPROFILE", "XDG_CONFIG_HOME"} {
		if values[key] != directory {
			return "", fmt.Errorf("%s does not use the private session directory", key)
		}
	}
	bridge := values["HTTP_PROXY"]
	if !strings.HasPrefix(bridge, "http://127.0.0.1:") || bridge != values["HTTPS_PROXY"] || bridge != values["ALL_PROXY"] || values["NO_PROXY"] != "" {
		return "", errors.New("inconsistent child proxy environment")
	}
	return bridge, ctx.Err()
}

func checkDepotFixtureTunnel(ctx context.Context, bridge string) error {
	endpoint, err := url.Parse(bridge)
	if err != nil {
		return err
	}
	conn, err := (&net.Dialer{Timeout: time.Second}).DialContext(ctx, "tcp", endpoint.Host)
	if err != nil {
		return err
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(3 * time.Second))
	_, _ = io.WriteString(conn, "CONNECT steam.fixture.invalid:443 HTTP/1.1\r\nHost: steam.fixture.invalid:443\r\n\r\n")
	payload, err := io.ReadAll(conn)
	if err != nil || !bytes.Contains(payload, []byte("200 Connection Established\r\n\r\npong")) {
		return fmt.Errorf("bridge did not tunnel the upstream reply: %q, %v", payload, err)
	}
	return nil
}

func waitWorkshopDepotQR(t *testing.T, d *DepotDownloader, match func(QRStatus) bool) QRStatus {
	t.Helper()
	deadline := time.Now().Add(4 * time.Second)
	for {
		status := d.QRStatus()
		if match(status) {
			return status
		}
		if time.Now().After(deadline) {
			t.Fatalf("unexpected QR state: %+v", status)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestWorkshopDepotQRCancelClearsAttempt(t *testing.T) {
	d := newWorkshopDepotFixture(t, true)
	stopped := make(chan struct{})
	d.run = func(ctx context.Context, _, _ string, _, _ []string, out io.Writer) error {
		defer close(stopped)
		fmt.Fprintln(out, "https://s.team/q/1/pending")
		<-ctx.Done()
		return ctx.Err()
	}
	if status, err := d.StartQR(t.Context(), "1623730"); err != nil || status.State != QRPendingScan {
		t.Fatalf("start = %+v, %v", status, err)
	}
	if status := d.CancelQR(); status.State != QRIdle || status.ChallengeURL != "" {
		t.Fatalf("cancel = %+v", status)
	}
	select {
	case <-stopped:
	default:
		t.Fatal("cancel returned before the process stopped")
	}
}

func TestWorkshopDepotReadsOfficialTerminalQRFormat(t *testing.T) {
	// A version 3-L mask-3 fixture generated independently of the parser.
	const rows = `11111110110001100001001111111
10000010000000101110001000001
10111010100111010000001011101
10111010110101011110101011101
10111010111101010111101011101
10000010010011001011001000001
11111110101010101010101111111
00000000010100011111100000000
11110010100000000101110011101
01010101010000100001011110001
01100111000000101010000000110
10100101100111000001011100001
01111110110100011110100001100
01001101111101110111101000111
01001011010010101111110000111
11110101100011011001100110010
11100110110100001001100011010
01110000000011011110000101110
10101011100110011010101000100
00110001010010010100111010100
01110010111111000101111111100
00000000100011100101100011111
11111110000111000101101011010
10000010011000011011100011010
10111010001010111110111110100
10111010101110110111010111001
10111010101101000000110000101
10000010100100110010110101010
11111110101010101000110101010`
	var challenge string
	parser := depotQRParser{challenge: func(value string) { challenge = value }}
	stream := depotStream{line: parser.line}
	_, _ = io.WriteString(&stream, "Use the Steam Mobile App to sign in with this QR code:\r\n")
	for range 4 {
		_, _ = io.WriteString(&stream, strings.Repeat(" ", 74)+"\r\n")
	}
	pixels := strings.NewReplacer("1", "██", "0", "  ")
	for _, row := range strings.Split(rows, "\n") {
		_, _ = io.WriteString(&stream, "        "+pixels.Replace(row)+"        \r\n")
	}
	for range 4 {
		_, _ = io.WriteString(&stream, strings.Repeat(" ", 74)+"\r\n")
	}
	if challenge != "https://s.team/q/1/12345678901234567890" {
		t.Fatalf("decoded URL = %q", challenge)
	}
}
