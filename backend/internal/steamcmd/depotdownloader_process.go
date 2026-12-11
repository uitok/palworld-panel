package steamcmd

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"palpanel/internal/networkproxy"
)

var errDepotSetup = errors.New("prepare DepotDownloader")

type depotCommand func(ctx context.Context, binary, directory string, env, args []string, output io.Writer) error

func runDepotCommand(ctx context.Context, binary, directory string, env, args []string, output io.Writer) error {
	cmd := exec.CommandContext(ctx, binary, args...)
	cmd.Dir, cmd.Env = directory, env
	cmd.Stdout, cmd.Stderr = output, output
	cmd.WaitDelay = 2 * time.Second
	return cmd.Run()
}

func (d *DepotDownloader) withDepotProcess(ctx context.Context, binary string, cache []byte, args []string, line func(string), result func(string, error) error) (err error) {
	directory, err := d.createDepotHome(ctx)
	if err != nil {
		return errors.Join(errDepotSetup, err)
	}
	defer d.files.removeManagedDirectory(directory)
	cachePath, cleanup, err := d.prepareCache(ctx, directory, binary)
	if err != nil {
		return errors.Join(errDepotSetup, err)
	}
	defer func() { err = errors.Join(err, cleanup()) }()
	if cache != nil {
		if err := os.WriteFile(cachePath, cache, 0o600); err != nil {
			return errors.Join(errDepotSetup, err)
		}
	}
	proxy, err := d.files.network.InstallProxyURL()
	if err == nil && proxy == "" {
		proxy, err = d.files.network.CommunityProxyURL()
	}
	if err != nil {
		return errors.Join(errDepotSetup, err)
	}
	bridgeURL := ""
	if proxy != "" {
		bridge, err := networkproxy.StartBridge(proxy)
		if err != nil {
			return errors.Join(errDepotSetup, err)
		}
		defer bridge.Close()
		bridgeURL = "http://" + bridge.Address()
	}
	output := &depotStream{line: line}
	runErr := d.run(ctx, binary, directory, depotEnvironment(os.Environ(), directory, bridgeURL), args, output)
	output.flush()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return result(cachePath, runErr)
}

func (d *DepotDownloader) createDepotHome(ctx context.Context) (string, error) {
	root, err := filepath.Abs(d.sessionDir())
	if err != nil {
		return "", err
	}
	if err := d.files.cfg.ValidateRuntimePath(root); err != nil {
		return "", err
	}
	if err := os.MkdirAll(root, 0o700); err != nil {
		return "", err
	}
	info, err := os.Lstat(root)
	if err != nil {
		return "", err
	}
	if !info.IsDir() || info.Mode()&(os.ModeSymlink|os.ModeIrregular) != 0 {
		return "", errors.New("invalid DepotDownloader session directory")
	}
	if err := secureDepotHome(ctx, root); err != nil {
		return "", err
	}
	return os.MkdirTemp(root, "run-")
}

func depotEnvironment(base []string, directory, proxy string) []string {
	values := map[string]string{
		"HOME": directory, "USERPROFILE": directory, "APPDATA": directory, "LOCALAPPDATA": directory,
		"XDG_CONFIG_HOME": directory, "XDG_DATA_HOME": directory, "XDG_CACHE_HOME": directory,
		"HTTP_PROXY": proxy, "HTTPS_PROXY": proxy, "ALL_PROXY": proxy, "NO_PROXY": "",
	}
	env := make([]string, 0, len(base)+len(values))
	for _, entry := range base {
		key, _, _ := strings.Cut(entry, "=")
		if _, replaced := values[strings.ToUpper(key)]; !replaced {
			env = append(env, entry)
		}
	}
	for key, value := range values {
		env = append(env, key+"="+value)
	}
	return env
}

// Limit partial lines. Console output can contain challenge URLs or secrets.
type depotStream struct {
	line    func(string)
	partial []byte
	tooLong bool
}

func (s *depotStream) Write(p []byte) (int, error) {
	written := len(p)
	for len(p) > 0 {
		part, rest, newline := bytes.Cut(p, []byte{'\n'})
		if !s.tooLong && len(s.partial)+len(part) <= 8<<10 {
			s.partial = append(s.partial, part...)
		} else {
			s.tooLong = true
		}
		if newline {
			s.flush()
		}
		p = rest
	}
	return written, nil
}

func (s *depotStream) flush() {
	if !s.tooLong && len(s.partial) != 0 {
		s.line(strings.TrimSuffix(steamANSISequenceRegex.ReplaceAllString(string(s.partial), ""), "\r"))
	}
	s.partial = s.partial[:0]
	s.tooLong = false
}

func (d *DepotDownloader) DownloadWorkshopTo(ctx context.Context, appID, itemID, destination string) error {
	if err := validateNumericID("Workshop app", appID); err != nil {
		return err
	}
	if err := validateNumericID("Workshop item", itemID); err != nil {
		return err
	}
	release, err := d.acquire(ctx)
	if err != nil {
		return err
	}
	defer release()
	record, err := d.readDepotCredentials()
	if errors.Is(err, os.ErrNotExist) {
		return ErrLoginRequired
	}
	if err != nil {
		return err
	}
	destination, err = filepath.Abs(destination)
	if err != nil {
		return err
	}
	if err := d.files.validateManaged(destination); err != nil {
		return err
	}
	if err := os.MkdirAll(destination, 0o700); err != nil {
		return err
	}
	stage, err := os.MkdirTemp(destination, ".depot-workshop-")
	if err != nil {
		return err
	}
	defer d.files.removeManagedDirectory(stage)
	binary, err := d.ensure(ctx)
	if err != nil {
		return fmt.Errorf("prepare DepotDownloader: %w", err)
	}
	runCtx, cancel := d.files.commandContext(ctx)
	defer cancel()
	var failure error
	var complete bool
	args := []string{"-app", appID, "-pubfile", itemID, "-dir", stage, "-username", record.AccountName, "-remember-password"}
	err = d.withDepotProcess(runCtx, binary, record.Cache, args, func(line string) {
		lower := strings.ToLower(strings.TrimSpace(line))
		if authErr := steamServiceFailure(lower); authErr != nil {
			failure = authErr
		}
		if strings.Contains(lower, "access token was rejected") || strings.Contains(lower, "enter account password for") {
			failure = ErrLoginRequired
		}
		if strings.HasPrefix(lower, "total downloaded:") ||
			(strings.HasPrefix(lower, "downloading ") && !strings.HasPrefix(lower, "downloading depot ")) {
			complete = true
		}
	}, func(_ string, runErr error) error {
		if failure != nil {
			return failure
		}
		if runErr != nil || !complete {
			return errors.New("DepotDownloader did not complete the Workshop download")
		}
		return nil
	})
	if errors.Is(err, ErrLoginRequired) {
		if removeErr := os.Remove(d.sessionFile()); removeErr != nil && !errors.Is(removeErr, os.ErrNotExist) {
			return errors.Join(err, removeErr)
		}
		d.state.Lock()
		if attempt := d.active; attempt != nil && attempt.State == QRAuthorized {
			attempt.QRStatus = QRStatus{SessionID: attempt.SessionID, State: QRExpired}
		}
		d.state.Unlock()
	}
	if err != nil {
		return err
	}
	// DepotDownloader keeps manifests and partial chunks in .DepotDownloader.
	if err := d.files.removeManagedDirectory(filepath.Join(stage, ".DepotDownloader")); err != nil {
		return err
	}
	if err := d.files.validateDownloadedTree(stage); err != nil {
		return fmt.Errorf("verify DepotDownloader Workshop item: %w", err)
	}
	return d.files.activateWorkshopItem(stage, filepath.Join(destination, itemID))
}
