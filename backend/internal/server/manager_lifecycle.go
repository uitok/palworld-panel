package server

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"palpanel/internal/db"
	"palpanel/internal/docker"
)

type windowsProcessRecord struct {
	PID          int    `json:"pid"`
	Executable   string `json:"executable"`
	CreationTime uint64 `json:"creation_time"`
}

type windowsProcessInfo struct {
	Running      bool
	Executable   string
	CreationTime uint64
}

type Status struct {
	Installed      bool                   `json:"installed"`
	PendingRestart bool                   `json:"pending_restart"`
	RuntimeMode    string                 `json:"runtime_mode"`
	SetupStep      string                 `json:"setup_step"`
	ConfigExists   bool                   `json:"config_exists"`
	Container      docker.ContainerStatus `json:"container"`
	StartupArgs    []string               `json:"startup_args"`
	Ports          map[string]int         `json:"ports"`
	Warnings       []string               `json:"warnings"`
	Paths          map[string]string      `json:"paths"`
	ServerImported bool                   `json:"server_imported"`
}

type RestartNotifier func(ctx context.Context, wait int, message string) error

func (m Manager) Start(ctx context.Context) error {
	m.operationMu.Lock()
	defer m.operationMu.Unlock()
	return m.startUnlocked(ctx)
}

func (m Manager) startUnlocked(ctx context.Context) error {
	if issues := m.ValidateStartup(ctx); hasErrors(issues) {
		return fmt.Errorf("startup validation failed: %s", validationIssueSummary(issues))
	}
	startup, err := m.StartupConfig(ctx)
	if err != nil {
		return err
	}
	mode, err := m.RuntimeMode(ctx)
	if err != nil {
		return err
	}
	if mode == RuntimeWindowsSteamCMD {
		err = m.startWindows(ctx, startup.Args(m.cfg))
	} else {
		err = m.runner.StartWithArgs(ctx, startup.Args(m.cfg))
	}
	if err == nil {
		_ = m.store.SetKV(ctx, "pending_restart", "false")
	}
	return err
}

func validationIssueSummary(issues []ValidationIssue) string {
	var parts []string
	for _, issue := range issues {
		if issue.Severity != "error" {
			continue
		}
		if issue.Field != "" {
			parts = append(parts, issue.Field+": "+issue.Message)
		} else {
			parts = append(parts, issue.Message)
		}
	}
	if len(parts) == 0 {
		return "unknown validation error"
	}
	return strings.Join(parts, "; ")
}

func (m Manager) Stop(ctx context.Context) error {
	m.operationMu.Lock()
	defer m.operationMu.Unlock()
	return m.stopUnlocked(ctx)
}

func (m Manager) stopUnlocked(ctx context.Context) error {
	mode, err := m.RuntimeMode(ctx)
	if err != nil {
		return err
	}
	if mode == RuntimeWindowsSteamCMD {
		return m.stopWindows(ctx)
	}
	return m.runner.Stop(ctx)
}

func (m Manager) Restart(ctx context.Context) error {
	m.operationMu.Lock()
	defer m.operationMu.Unlock()
	return m.restartUnlocked(ctx)
}

func (m Manager) restartUnlocked(ctx context.Context) error {
	mode, err := m.RuntimeMode(ctx)
	if err != nil {
		return err
	}
	startup, err := m.StartupConfig(ctx)
	if err != nil {
		return err
	}
	if mode == RuntimeWindowsSteamCMD {
		if err := m.stopWindows(ctx); err != nil {
			return fmt.Errorf("stop before restart: %w", err)
		}
		err = m.startWindows(ctx, startup.Args(m.cfg))
	} else {
		err = m.runner.RestartWithArgs(ctx, startup.Args(m.cfg))
	}
	if err == nil {
		_ = m.store.SetKV(ctx, "pending_restart", "false")
	}
	return err
}

func (m Manager) SafeRestart(ctx context.Context, waitSeconds int, message string, notify RestartNotifier) (db.Job, error) {
	if waitSeconds < 5 || waitSeconds > 300 {
		return db.Job{}, fmt.Errorf("waittime must be between 5 and 300 seconds")
	}
	if strings.TrimSpace(message) == "" {
		message = "Server maintenance restart"
	}
	return m.startLifecycleJob(ctx, "safe_restart", "queued safe restart", func(jobCtx context.Context, jobID string) {
		m.update(jobID, "running", 10, "saving world and notifying players", "")
		if notify != nil {
			if err := notify(jobCtx, waitSeconds, message); err != nil {
				m.update(jobID, "running", 20, "notification failed; continuing with managed restart", err.Error())
			}
		}
		m.update(jobID, "running", 35, "waiting for player countdown", "")
		select {
		case <-time.After(time.Duration(waitSeconds) * time.Second):
		case <-jobCtx.Done():
			m.update(jobID, "failed", 35, "restart interrupted", jobCtx.Err().Error())
			return
		}
		m.update(jobID, "running", 55, "stopping server", "")
		if err := m.stopUnlocked(jobCtx); err != nil {
			m.update(jobID, "failed", 55, "stop failed", err.Error())
			return
		}
		m.update(jobID, "running", 75, "starting server", "")
		if err := m.startUnlocked(jobCtx); err != nil {
			m.update(jobID, "failed", 75, "start failed", err.Error())
			return
		}
		m.update(jobID, "completed", 100, "safe restart completed", "")
	})
}

// SafeStop asks Palworld to save and shut down gracefully, then verifies that
// the managed process exited. If the official REST shutdown path is
// unavailable or the process remains alive after the grace period, PalPanel
// falls back to its normal managed stop operation.
func (m Manager) SafeStop(ctx context.Context, waitSeconds int, message string, notify RestartNotifier) (db.Job, error) {
	if waitSeconds < 5 || waitSeconds > 300 {
		return db.Job{}, fmt.Errorf("waittime must be between 5 and 300 seconds")
	}
	if strings.TrimSpace(message) == "" {
		message = "Server is shutting down"
	}
	return m.startLifecycleJob(ctx, "safe_stop", "queued safe stop", func(jobCtx context.Context, jobID string) {
		if status, err := m.Status(jobCtx); err == nil && !serverStatusRunning(status) {
			m.update(jobID, "completed", 100, "server is already stopped", "")
			return
		}

		m.update(jobID, "running", 10, "saving world and notifying players", "")
		if notify != nil {
			if err := notify(jobCtx, waitSeconds, message); err != nil {
				m.update(jobID, "running", 20, "graceful shutdown request failed; managed stop fallback remains armed", err.Error())
			}
		}

		m.update(jobID, "running", 35, "waiting for player countdown", "")
		wait := m.lifecycleWait
		if wait == nil {
			wait = waitForLifecycleDuration
		}
		if err := wait(jobCtx, time.Duration(waitSeconds)*time.Second); err != nil {
			m.update(jobID, "failed", 35, "safe stop interrupted", err.Error())
			return
		}

		m.update(jobID, "running", 60, "waiting for graceful server exit", "")
		deadline := time.Now().Add(m.gracefulStopTimeout)
		for {
			status, err := m.Status(jobCtx)
			if err == nil && !serverStatusRunning(status) {
				m.update(jobID, "completed", 100, "safe stop completed", "")
				return
			}
			if !time.Now().Before(deadline) {
				break
			}
			if err := wait(jobCtx, m.gracefulStopPoll); err != nil {
				m.update(jobID, "failed", 60, "safe stop interrupted", err.Error())
				return
			}
		}

		m.update(jobID, "running", 85, "graceful shutdown timed out; applying managed stop", "")
		if err := m.stopUnlocked(jobCtx); err != nil {
			m.update(jobID, "failed", 85, "managed stop fallback failed", err.Error())
			return
		}
		m.update(jobID, "completed", 100, "safe stop completed with managed stop fallback", "")
	})
}

func waitForLifecycleDuration(ctx context.Context, duration time.Duration) error {
	if duration <= 0 {
		return nil
	}
	timer := time.NewTimer(duration)
	defer timer.Stop()
	select {
	case <-timer.C:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func serverStatusRunning(status Status) bool {
	state := strings.ToLower(strings.TrimSpace(status.Container.Status))
	if !status.Container.Exists {
		return false
	}
	switch state {
	case "exited", "dead", "missing", "stopped":
		return false
	default:
		return true
	}
}

func (m Manager) Status(ctx context.Context) (Status, error) {
	mode, err := m.RuntimeMode(ctx)
	if err != nil {
		return Status{}, err
	}
	container := docker.ContainerStatus{Exists: false, Status: "missing"}
	var statusErr error
	if mode == RuntimeWineDocker {
		container, err = m.runner.Status(ctx)
		if err != nil {
			statusErr = err
			container = docker.ContainerStatus{Exists: false, Status: "error"}
		}
	} else {
		container, statusErr = m.windowsStatus(ctx)
	}
	installedValue, ok, err := m.store.GetKV(ctx, kvInstalled)
	if err != nil {
		return Status{}, err
	}
	pendingValue, _, err := m.store.GetKV(ctx, "pending_restart")
	if err != nil {
		return Status{}, err
	}
	installed := ok && installedValue == "true"
	var installErr error
	if mode == RuntimeWindowsSteamCMD {
		installErr = m.validateWindowsServerInstall()
		installed = installErr == nil
	} else if !installed {
		installed = fileExists(m.cfg.PalServerExePath())
	}
	configExists := fileExists(m.cfg.PalWorldSettingsPath())
	startup, _ := m.StartupConfig(ctx)
	warnings := m.statusWarnings(mode, installed, configExists)
	if statusErr != nil {
		warnings = append(warnings, statusErr.Error())
	}
	if installErr != nil {
		warnings = append(warnings, installErr.Error())
	}
	return Status{
		Installed:      installed,
		PendingRestart: parseBool(pendingValue),
		RuntimeMode:    mode,
		SetupStep:      setupStep(installed, configExists, container.Status),
		ConfigExists:   configExists,
		Container:      container,
		StartupArgs:    startup.Args(m.cfg),
		Ports: map[string]int{
			"game":  startup.Normalize(m.cfg).Port,
			"query": m.cfg.QueryPort,
			"rcon":  m.cfg.EffectiveRCONPort(),
			"rest":  m.cfg.RESTPort,
		},
		Warnings:       warnings,
		ServerImported: m.cfg.ServerDirectoryImported(),
		Paths: map[string]string{
			"data":               m.cfg.DataDir,
			"server":             m.cfg.ServerDirectory(),
			"palworld_settings":  m.cfg.PalWorldSettingsPath(),
			"default_settings":   m.cfg.DefaultPalWorldSettingsPath(),
			"pal_mod_settings":   m.cfg.PalModSettingsPath(),
			"workshop_mods":      m.cfg.WorkshopModsDir(),
			"legacy_mods":        m.cfg.LegacyModsDir(),
			"steamcmd":           m.cfg.SteamCMDBinaryPath(),
			"paldefender":        m.cfg.PalDefenderDir(),
			"windows_server_log": m.cfg.ServerLogPath(),
			"paldefender_win64":  m.cfg.Win64Dir(),
		},
	}, nil
}

func (m Manager) MarkPendingRestart(ctx context.Context) error {
	return m.store.SetKV(ctx, "pending_restart", "true")
}

func (m Manager) startWindows(ctx context.Context, args []string) error {
	if runtime.GOOS != "windows" {
		return fmt.Errorf("windows_steamcmd runtime requires Windows host")
	}
	if !fileExists(m.cfg.PalServerExePath()) {
		return fmt.Errorf("PalServer.exe not found")
	}
	if err := os.MkdirAll(filepath.Dir(m.cfg.ServerLogPath()), 0o755); err != nil {
		return err
	}
	logFile, err := newRollingLogWriter(m.cfg.ServerLogPath(), 20*1024*1024, 5)
	if err != nil {
		return err
	}
	if _, err := fmt.Fprintf(logFile, "%s [palpanel] starting PalServer.exe\n", time.Now().UTC().Format(time.RFC3339Nano)); err != nil {
		_ = logFile.Close()
		return fmt.Errorf("write PalServer lifecycle log: %w", err)
	}
	if err := ctx.Err(); err != nil {
		_ = logFile.Close()
		return err
	}
	cmd := exec.Command(m.cfg.PalServerExePath(), args...)
	cmd.Dir = m.cfg.ServerDirectory()
	cmd.Stdout = logFile
	cmd.Stderr = logFile
	prepareWindowsProcess(cmd)
	if err := cmd.Start(); err != nil {
		_ = logFile.Close()
		return err
	}
	tracked, trackingErr := trackWindowsProcess(cmd.Process)
	if tracked == nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		_ = logFile.Close()
		return fmt.Errorf("track started PalServer process: %w", trackingErr)
	}
	if trackingErr != nil {
		log.Printf("PalServer PID %d could not be assigned to a Windows Job Object; using native tree cleanup: %v", cmd.Process.Pid, trackingErr)
	}
	info, err := m.processInfo(cmd.Process.Pid)
	if err != nil || !info.Running {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		_ = logFile.Close()
		finishTrackedWindowsProcess(tracked)
		if err != nil {
			return fmt.Errorf("inspect started PalServer process: %w", err)
		}
		return fmt.Errorf("PalServer exited before its process identity could be recorded")
	}
	record := windowsProcessRecord{PID: cmd.Process.Pid, Executable: info.Executable, CreationTime: info.CreationTime}
	if err := m.persistWindowsProcess(record); err != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		_ = logFile.Close()
		finishTrackedWindowsProcess(tracked)
		return fmt.Errorf("persist PalServer process identity: %w", err)
	}
	go func() {
		waitErr := cmd.Wait()
		if waitErr != nil {
			_, _ = fmt.Fprintf(logFile, "%s [palpanel] PalServer.exe exited: %v\n", time.Now().UTC().Format(time.RFC3339Nano), waitErr)
		} else {
			_, _ = fmt.Fprintf(logFile, "%s [palpanel] PalServer.exe exited normally\n", time.Now().UTC().Format(time.RFC3339Nano))
		}
		_ = logFile.Close()
		finishTrackedWindowsProcess(tracked)
		m.clearWindowsProcessIfMatch(record)
	}()
	return nil
}

func (m Manager) stopWindows(ctx context.Context) error {
	record, ok, err := m.loadWindowsProcess(ctx)
	if err != nil {
		return err
	}
	if !ok {
		return nil
	}
	running, err := m.verifyWindowsProcess(record)
	if err != nil {
		return err
	}
	if running {
		if err := m.terminateProcessTree(ctx, record.PID); err != nil {
			return err
		}
	}
	return m.clearWindowsProcess(ctx)
}

func (m Manager) windowsStatus(ctx context.Context) (docker.ContainerStatus, error) {
	record, ok, err := m.loadWindowsProcess(ctx)
	if err != nil {
		return docker.ContainerStatus{Exists: false, Status: "error"}, err
	}
	if !ok {
		return docker.ContainerStatus{Exists: false, Status: "missing"}, nil
	}
	running, err := m.verifyWindowsProcess(record)
	if err != nil {
		return docker.ContainerStatus{Exists: false, Status: "error"}, err
	}
	if !running {
		_ = m.clearWindowsProcess(ctx)
		return docker.ContainerStatus{Exists: false, Status: "missing"}, nil
	}
	return docker.ContainerStatus{Exists: true, Status: "running"}, nil
}

func (m Manager) processInfo(pid int) (windowsProcessInfo, error) {
	inspect := m.inspectProcess
	if inspect == nil {
		inspect = inspectWindowsProcess
	}
	return inspect(pid)
}

func (m Manager) terminateProcessTree(ctx context.Context, pid int) error {
	terminate := m.terminateProcess
	if terminate == nil {
		terminate = terminateWindowsProcessTree
	}
	return terminate(ctx, pid)
}

func (m Manager) persistWindowsProcess(record windowsProcessRecord) error {
	raw, err := json.Marshal(record)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := m.store.SetKV(ctx, kvProcess, string(raw)); err != nil {
		return err
	}
	if err := m.store.SetKV(ctx, kvPID, strconv.Itoa(record.PID)); err != nil {
		_ = m.store.SetKV(context.Background(), kvProcess, "")
		return err
	}
	return nil
}

func (m Manager) loadWindowsProcess(ctx context.Context) (windowsProcessRecord, bool, error) {
	raw, ok, err := m.store.GetKV(ctx, kvProcess)
	if err != nil {
		return windowsProcessRecord{}, false, err
	}
	if ok && strings.TrimSpace(raw) != "" {
		var record windowsProcessRecord
		if err := json.Unmarshal([]byte(raw), &record); err != nil {
			return windowsProcessRecord{}, false, fmt.Errorf("invalid managed Windows process record: %w", err)
		}
		if record.PID <= 0 || strings.TrimSpace(record.Executable) == "" {
			return windowsProcessRecord{}, false, fmt.Errorf("invalid managed Windows process identity")
		}
		return record, true, nil
	}
	legacyPID, ok, err := m.store.GetKV(ctx, kvPID)
	if err != nil {
		return windowsProcessRecord{}, false, err
	}
	if !ok || strings.TrimSpace(legacyPID) == "" {
		return windowsProcessRecord{}, false, nil
	}
	pid, err := strconv.Atoi(strings.TrimSpace(legacyPID))
	if err != nil || pid <= 0 {
		return windowsProcessRecord{}, false, fmt.Errorf("invalid legacy Windows process ID")
	}
	return windowsProcessRecord{PID: pid, Executable: m.cfg.PalServerExePath()}, true, nil
}

func (m Manager) verifyWindowsProcess(record windowsProcessRecord) (bool, error) {
	info, err := m.processInfo(record.PID)
	if err != nil {
		if isWindowsProcessMissing(err) {
			return false, nil
		}
		return false, fmt.Errorf("inspect managed PalServer process %d: %w", record.PID, err)
	}
	if !info.Running {
		return false, nil
	}
	if !sameWindowsExecutable(info.Executable, record.Executable) || !sameWindowsExecutable(info.Executable, m.cfg.PalServerExePath()) {
		return false, fmt.Errorf("refusing to manage PID %d because its executable identity does not match PalServer.exe", record.PID)
	}
	if record.CreationTime != 0 && info.CreationTime != record.CreationTime {
		return false, fmt.Errorf("refusing to manage PID %d because its creation time changed", record.PID)
	}
	return true, nil
}

func (m Manager) clearWindowsProcess(ctx context.Context) error {
	if err := m.store.SetKV(ctx, kvPID, ""); err != nil {
		return err
	}
	return m.store.SetKV(ctx, kvProcess, "")
}

func (m Manager) clearWindowsProcessIfMatch(record windowsProcessRecord) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	current, ok, err := m.loadWindowsProcess(ctx)
	if err != nil || !ok || current.PID != record.PID {
		return
	}
	if current.CreationTime != 0 && record.CreationTime != 0 && current.CreationTime != record.CreationTime {
		return
	}
	_ = m.clearWindowsProcess(ctx)
}

func (m Manager) statusWarnings(mode string, installed, configExists bool) []string {
	var warnings []string
	if mode == RuntimeWineDocker && runtime.GOOS != "linux" {
		warnings = append(warnings, "Docker Desktop on Windows/macOS is not recommended by official docs for production save-data IO; create backups before updates.")
	}
	if !installed {
		warnings = append(warnings, "server is not installed")
	}
	if !configExists {
		warnings = append(warnings, "PalWorldSettings.ini is not initialized")
	}
	if dirExists(m.cfg.LegacyModsDir()) {
		warnings = append(warnings, "legacy mod path detected; official server mods now use server-root Mods/Workshop and Mods/PalModSettings.ini")
	}
	return warnings
}

func setupStep(installed, configExists bool, processState string) string {
	if !installed {
		return "prerequisites"
	}
	if !configExists {
		return "installed"
	}
	if processState == "running" {
		return "ready"
	}
	return "configured"
}

func parseBool(v string) bool {
	b, err := strconv.ParseBool(v)
	if err != nil {
		return false
	}
	return b
}
