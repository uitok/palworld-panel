package selfupdate

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode/utf16"

	"palpanel/internal/appconfig"
)

const maxArchiveBytes = 2 << 30

type previousRelease struct {
	Current  string `json:"current"`
	Previous string `json:"previous"`
}

func (s *Service) local() localUpdater {
	exe, err := os.Executable()
	if err != nil {
		return localUpdater{}
	}
	root := appconfig.ApplicationRootForExecutable(exe)
	if s.runtimeRoot != "" && !strings.EqualFold(filepath.Clean(s.runtimeRoot), root) {
		// The existing helper validates the runtime in the same install root.
		return localUpdater{}
	}
	systemRoot := os.Getenv("SystemRoot")
	powershell := filepath.Join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	if !filepath.IsAbs(systemRoot) || !regularFile(powershell) {
		return localUpdater{}
	}
	for _, name := range []string{"PalPanel.exe", "checksums.txt", "maintenance/upgrade-windows.ps1", "maintenance/windows-maintenance.psm1"} {
		if !regularFile(filepath.Join(root, name)) {
			return localUpdater{}
		}
	}
	var previous previousRelease
	state, err := os.Open(filepath.Join(root, ".palpanel-maintenance", "web-previous.json"))
	if err == nil {
		_ = json.NewDecoder(io.LimitReader(state, 4096)).Decode(&previous)
		_ = state.Close()
	}
	_, pendingErr := os.Lstat(filepath.Join(root, ".palpanel-maintenance", "web-update.pending"))
	local := localUpdater{root: root, launcher: powershell, pending: !os.IsNotExist(pendingErr)}
	if previous.Current == s.current && previous.Previous != s.current && validVersion(previous.Previous) {
		local.previous = previous.Previous
	}
	return local
}

func regularFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular()
}

func (s *Service) run(local localUpdater, tag, mirror string, _ bool) error {
	base := filepath.Join(local.root, ".palpanel-maintenance")
	if err := os.MkdirAll(base, 0o700); err != nil {
		return err
	}
	work, err := os.MkdirTemp(base, "web-update-")
	if err != nil {
		return err
	}
	// If we fail before handing off to Task Scheduler, no updater owns this directory.
	launched := false
	defer func() {
		if !launched {
			_ = os.RemoveAll(work)
		}
	}()
	name := s.assetName(tag)
	if name == "" {
		return ErrUnavailable
	}
	client, err := s.httpClient(10 * time.Minute)
	if err != nil {
		return err
	}
	defer client.CloseIdleConnections()
	expected, err := windowsChecksum(client, tag, name)
	if err != nil {
		return err
	}
	archive := filepath.Join(work, name)
	download := releaseBase + "/" + tag + "/" + name
	if mirror != "" {
		download = mirror + "/" + download
	}
	if err := windowsArchive(client, download, archive, expected); err != nil {
		return err
	}
	state, err := json.Marshal(previousRelease{Current: tag, Previous: s.current})
	if err != nil {
		return err
	}
	taskName := "PalPanel-WebUpdate-" + filepath.Base(work)
	logPath := filepath.Join(work, "updater.log")
	markerPath := filepath.Join(base, "web-previous.json")
	pendingPath := filepath.Join(base, "web-update.pending")
	helper := filepath.Join(local.root, "maintenance", "upgrade-windows.ps1")
	launcher := filepath.Join(local.root, "PalPanel.exe")
	worker := fmt.Sprintf(`
$ErrorActionPreference = 'Stop'
try {
  & %s -NoProfile -NonInteractive -ExecutionPolicy Bypass -File %s -InstallRoot %s -Archive %s -ExpectedSHA256 %s *> %s
  if ($LASTEXITCODE -eq 0) {
    $next = %s
    [IO.File]::WriteAllBytes($next, [Convert]::FromBase64String(%s))
    if ([IO.File]::Exists(%s)) {
      [IO.File]::Replace($next, %s, $null)
    } else {
      [IO.File]::Move($next, %s)
    }
  }
} catch {
  $_ | Out-String | Add-Content -LiteralPath %s
} finally {
  Remove-Item -LiteralPath %s -Force -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName %s -Confirm:$false -ErrorAction SilentlyContinue
  try {
    Start-Process -FilePath %s -WorkingDirectory %s -ArgumentList '--no-browser', '--no-prompt' -WindowStyle Hidden
  } finally {
    Remove-Item -LiteralPath %s -Force -ErrorAction SilentlyContinue
  }
}
`, ps(local.launcher), ps(helper), ps(local.root), ps(archive), ps(expected), ps(logPath),
		ps(markerPath+".tmp"), ps(base64.StdEncoding.EncodeToString(state)), ps(markerPath), ps(markerPath),
		ps(markerPath), ps(logPath), ps(archive), ps(taskName), ps(launcher), ps(local.root), ps(pendingPath))
	// Task Scheduler starts the updater outside the launcher's kill-on-close job.
	// Use the same interactive user and the normal run level. This grants no additional privileges.
	task := fmt.Sprintf(`
$ErrorActionPreference = 'Stop'
$name = %s
$action = New-ScheduledTaskAction -Execute %s -Argument %s
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Principal $principal -Settings $settings | Out-Null
try { Start-ScheduledTask -TaskName $name } catch { Unregister-ScheduledTask -TaskName $name -Confirm:$false; throw }
`, ps(taskName), ps(local.launcher), ps("-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand "+encodedPowerShell(worker)))
	pending, err := os.OpenFile(pendingPath, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	_, writeErr := pending.WriteString(taskName)
	closeErr := pending.Close()
	if writeErr != nil || closeErr != nil {
		_ = os.Remove(pendingPath)
		return errors.Join(writeErr, closeErr)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, local.launcher, "-NoProfile", "-NonInteractive", "-EncodedCommand", encodedPowerShell(task))
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := cmd.Run(); err != nil {
		if ctx.Err() == nil {
			_ = os.Remove(pendingPath)
		} else {
			// Registration may have succeeded before the timeout. Preserve the lock and archive.
			launched = true
		}
		return err
	}
	launched = true
	return nil
}

func ps(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }

func encodedPowerShell(script string) string {
	runes := utf16.Encode([]rune(script))
	data := make([]byte, 2*len(runes))
	for i, value := range runes {
		binary.LittleEndian.PutUint16(data[2*i:], value)
	}
	return base64.StdEncoding.EncodeToString(data)
}

func windowsChecksum(client *http.Client, tag, name string) (string, error) {
	for _, manifest := range []string{"checksums.txt", "SHA256SUMS"} {
		response, err := client.Get(releaseBase + "/" + tag + "/" + manifest)
		if err != nil {
			return "", ErrUpstream
		}
		if response.StatusCode == http.StatusNotFound {
			response.Body.Close()
			continue
		}
		if response.StatusCode != http.StatusOK {
			response.Body.Close()
			return "", ErrUpstream
		}
		sum, err := archiveChecksum(response.Body, name)
		response.Body.Close()
		return sum, err
	}
	return "", ErrUpstream
}

func archiveChecksum(reader io.Reader, name string) (string, error) {
	data, err := io.ReadAll(io.LimitReader(reader, (1<<20)+1))
	if err != nil || len(data) > 1<<20 {
		return "", ErrUpstream
	}
	scanner := bufio.NewScanner(strings.NewReader(string(data)))
	var digest string
	for scanner.Scan() {
		fields := strings.Fields(scanner.Text())
		if len(fields) != 2 || strings.TrimPrefix(fields[1], "*") != name {
			continue
		}
		raw, err := hex.DecodeString(fields[0])
		if err != nil || len(raw) != sha256.Size || digest != "" {
			return "", ErrUpstream
		}
		digest = strings.ToLower(fields[0])
	}
	if digest == "" || scanner.Err() != nil {
		return "", ErrUpstream
	}
	return digest, nil
}

func windowsArchive(client *http.Client, download, archive, expected string) error {
	response, err := client.Get(download)
	if err != nil {
		return ErrUpstream
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK || response.ContentLength > maxArchiveBytes {
		return ErrUpstream
	}
	file, err := os.OpenFile(archive, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	defer file.Close()
	hash := sha256.New()
	size, err := io.Copy(io.MultiWriter(file, hash), io.LimitReader(response.Body, maxArchiveBytes+1))
	if err != nil {
		return err
	}
	if size == 0 || size > maxArchiveBytes || hex.EncodeToString(hash.Sum(nil)) != expected {
		return errors.New("official package failed SHA-256 verification")
	}
	return file.Close()
}
