package server

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"

	"palpanel/internal/db"
)

type Prerequisite struct {
	ID       string `json:"id"`
	Label    string `json:"label"`
	OK       bool   `json:"ok"`
	Required bool   `json:"required"`
	Message  string `json:"message,omitempty"`
}

func (m Manager) Prerequisites(ctx context.Context) ([]Prerequisite, error) {
	mode, err := m.RuntimeMode(ctx)
	if err != nil {
		return nil, err
	}
	checks := []Prerequisite{
		{ID: "data_dir", Label: "Data directory", OK: dirExists(m.cfg.DataDir), Required: true, Message: m.cfg.DataDir},
		{ID: "server_dir", Label: "Server directory", OK: dirExists(m.cfg.ServerDirectory()), Required: true, Message: m.cfg.ServerDirectory()},
	}
	if mode == RuntimeWineDocker {
		dockerCapability := detectDocker(ctx, m.cfg.DockerBinary)
		cliOK := dockerCapability.CLIInstalled
		if !cliOK {
			if _, statErr := os.Stat(`C:\Program Files\Docker\Docker\resources\bin\docker.exe`); statErr == nil {
				cliOK = true
			}
		}
		cliMessage := dockerCapability.CLIPath
		if cliMessage == "" {
			cliMessage = m.cfg.DockerBinary
		}
		daemonMessage := dockerCapability.Version
		if daemonMessage == "" {
			daemonMessage = dockerCapability.Error
		}
		checks = append(checks,
			Prerequisite{ID: "docker", Label: "Docker CLI", OK: cliOK, Required: true, Message: cliMessage},
			Prerequisite{ID: "docker_daemon", Label: "Docker daemon", OK: dockerCapability.DaemonReachable, Required: true, Message: daemonMessage},
		)
	} else {
		steamCMDErr := validatePEExecutable(m.cfg.SteamCMDBinaryPath())
		checks = append(checks,
			Prerequisite{ID: "windows", Label: "Windows host", OK: runtime.GOOS == "windows", Required: true, Message: runtime.GOOS},
			Prerequisite{ID: "steamcmd", Label: "SteamCMD", OK: steamCMDErr == nil, Required: false, Message: m.cfg.SteamCMDBinaryPath()},
		)
	}
	return checks, nil
}

func (m Manager) Install(ctx context.Context) (db.Job, error) {
	return m.startLifecycleJob(ctx, "install", "queued install", func(jobCtx context.Context, jobID string) {
		if m.runInstallOrUpdateJob(jobCtx, jobID, false, false, nil) {
			m.update(jobID, "completed", 100, "install completed", "")
		}
	})
}

func (m Manager) Update(ctx context.Context) (db.Job, error) {
	return m.UpdateWithPreUpdate(ctx, nil)
}

func (m Manager) UpdateWithPreUpdate(ctx context.Context, preUpdate func(context.Context) error) (db.Job, error) {
	return m.startLifecycleJob(ctx, "update", "queued update", func(jobCtx context.Context, jobID string) {
		if m.runInstallOrUpdateJob(jobCtx, jobID, true, true, preUpdate) {
			info, _ := m.VersionInfo(jobCtx)
			m.update(jobID, "completed", 100, "update completed; current build "+info.CurrentBuildID, "")
		}
	})
}

func (m Manager) Bootstrap(ctx context.Context) (db.Job, error) {
	return m.startLifecycleJob(ctx, "bootstrap", "queued bootstrap", func(jobCtx context.Context, jobID string) {
		if !m.runInstallOrUpdateJob(jobCtx, jobID, false, false, nil) {
			return
		}
		m.update(jobID, "running", 80, "initializing configuration", "")
		if err := m.InitializeConfig(jobCtx); err != nil {
			m.update(jobID, "failed", 80, "config initialization failed", err.Error())
			return
		}
		m.update(jobID, "completed", 100, "bootstrap completed", "")
	})
}

func (m Manager) runInstallOrUpdateJob(ctx context.Context, jobID string, backupFirst bool, update bool, preUpdate func(context.Context) error) bool {
	mode, err := m.RuntimeMode(ctx)
	if err != nil {
		m.update(jobID, "failed", 10, "runtime mode read failed", err.Error())
		return false
	}
	action := "install"
	if update {
		action = "update"
	}
	wasRunning := false
	if update {
		status, err := m.Status(ctx)
		if err != nil {
			m.update(jobID, "failed", 5, "server status read failed", err.Error())
			return false
		}
		wasRunning = status.Container.Status == "running"
		if wasRunning {
			if preUpdate != nil {
				m.update(jobID, "running", 5, "announcing update and saving world", "")
				if err := preUpdate(ctx); err != nil {
					m.update(jobID, "failed", 5, "pre-update notification/save failed", err.Error())
					return false
				}
			}
			m.update(jobID, "running", 10, "stopping server before update", "")
			if err := m.stopUnlocked(ctx); err != nil {
				m.update(jobID, "failed", 10, "stop before update failed", err.Error())
				return false
			}
		}
	}
	var backup BackupInfo
	if backupFirst {
		m.update(jobID, "running", 15, "creating backup before update", "")
		backup, err = m.createBackupArchive("pre-update")
		if err != nil {
			m.update(jobID, "failed", 15, "backup failed", err.Error())
			return false
		}
		verified, err := verifyBackupArchive(backup.Path, backup.Name)
		if err != nil || !verified.Valid {
			message := "backup verification failed"
			if err != nil {
				message += ": " + err.Error()
			} else if len(verified.Errors) > 0 {
				message += ": " + strings.Join(verified.Errors, "; ")
			}
			m.update(jobID, "failed", 15, "backup verification failed", message+"; retained at "+backup.Path)
			return false
		}
	}
	protected := map[string]string{}
	if update {
		protected, err = m.snapshotUpdateProtectedFiles()
		if err != nil {
			m.update(jobID, "failed", 20, "protected file snapshot failed", err.Error()+retainedBackupMessage(backup))
			return false
		}
	}
	if mode == RuntimeWindowsSteamCMD {
		m.update(jobID, "running", 25, "preparing SteamCMD", "")
		if m.installOrUpdateFunc == nil {
			if err := m.ensureSteamCMD(ctx); err != nil {
				m.update(jobID, "failed", 25, "steamcmd setup failed", err.Error())
				return false
			}
		}
	} else {
		m.update(jobID, "running", 20, "building wine runner image", "")
		if m.installOrUpdateFunc == nil {
			if err := m.runner.BuildImage(ctx); err != nil {
				m.update(jobID, "failed", 20, "build failed", err.Error())
				return false
			}
		}
	}
	stageMessage := action + "ing Palworld Windows dedicated server"
	m.update(jobID, "running", 60, stageMessage, "")
	if err := m.runJobStageWithHeartbeat(ctx, jobID, 60, stageMessage, func() error {
		return m.installOrUpdateRuntime(ctx, mode)
	}); err != nil {
		m.update(jobID, "failed", 60, action+" failed", err.Error()+retainedBackupMessage(backup))
		return false
	}
	if mode == RuntimeWindowsSteamCMD {
		if err := m.validateWindowsServerInstall(); err != nil {
			m.update(jobID, "failed", 70, action+" verification failed", err.Error()+retainedBackupMessage(backup))
			return false
		}
	} else if !fileExists(m.cfg.PalServerExePath()) {
		m.update(jobID, "failed", 70, action+" verification failed", "PalServer.exe is missing after SteamCMD completed"+retainedBackupMessage(backup))
		return false
	}
	if update {
		if err := m.verifyUpdateProtectedFiles(protected); err != nil {
			m.update(jobID, "failed", 70, "protected server data changed during update", err.Error()+retainedBackupMessage(backup)+"; no automatic restore was attempted")
			return false
		}
		m.update(jobID, "running", 75, "verifying installed build against Steam public branch", "")
		version, err := m.refreshVersion(ctx, false)
		if err != nil {
			m.update(jobID, "failed", 75, "post-update version verification failed", err.Error()+retainedBackupMessage(backup))
			return false
		}
		if version.CurrentBuildID == "" || version.LatestBuildID == "" || version.UpdateAvailable {
			m.update(jobID, "failed", 75, "post-update build mismatch", fmt.Sprintf("installed Build %q does not match Steam public Build %q%s", version.CurrentBuildID, version.LatestBuildID, retainedBackupMessage(backup)))
			return false
		}
	}
	if err := m.store.SetKV(ctx, kvInstalled, "true"); err != nil {
		m.update(jobID, "failed", 80, "install state persistence failed", err.Error())
		return false
	}
	if update && wasRunning {
		m.update(jobID, "running", 85, "starting server after update", "")
		if err := m.startUnlocked(ctx); err != nil {
			m.update(jobID, "failed", 85, "restart after update failed", err.Error())
			return false
		}
	}
	m.update(jobID, "running", 95, action+" completed", "")
	return true
}

func (m Manager) installOrUpdateRuntime(ctx context.Context, mode string) error {
	if m.installOrUpdateFunc != nil {
		return m.installOrUpdateFunc(ctx, mode)
	}
	if mode == RuntimeWindowsSteamCMD {
		return m.installOrUpdateWindows(ctx)
	}
	return m.runner.InstallOrUpdate(ctx)
}

func (m Manager) snapshotUpdateProtectedFiles() (map[string]string, error) {
	return snapshotFiles(m.cfg.ServerDirectory(), []string{
		filepath.Join(m.cfg.ServerDirectory(), "Pal", "Saved"),
		m.cfg.ModsDir(),
		m.cfg.PalDefenderDir(),
		filepath.Join(m.cfg.Win64Dir(), "PalDefender.dll"),
		filepath.Join(m.cfg.Win64Dir(), "d3d9.dll"),
	})
}

func (m Manager) verifyUpdateProtectedFiles(before map[string]string) error {
	after, err := m.snapshotUpdateProtectedFiles()
	if err != nil {
		return err
	}
	changes := []string{}
	for path, hash := range before {
		current, ok := after[path]
		if !ok {
			changes = append(changes, "removed "+path)
		} else if current != hash {
			changes = append(changes, "modified "+path)
		}
	}
	for path := range after {
		if _, ok := before[path]; !ok {
			changes = append(changes, "added "+path)
		}
	}
	if len(changes) == 0 {
		return nil
	}
	sort.Strings(changes)
	if len(changes) > 10 {
		changes = append(changes[:10], fmt.Sprintf("and %d more", len(changes)-10))
	}
	return fmt.Errorf("%s", strings.Join(changes, "; "))
}

func snapshotFiles(base string, roots []string) (map[string]string, error) {
	baseAbs, err := filepath.Abs(base)
	if err != nil {
		return nil, err
	}
	out := map[string]string{}
	for _, root := range roots {
		if !fileExists(root) && !dirExists(root) {
			continue
		}
		err := filepath.WalkDir(root, func(path string, entry os.DirEntry, walkErr error) error {
			if walkErr != nil {
				return walkErr
			}
			if entry.IsDir() {
				return nil
			}
			rel, err := filepath.Rel(baseAbs, path)
			if err != nil {
				return err
			}
			file, err := os.Open(path)
			if err != nil {
				return err
			}
			hasher := sha256.New()
			_, copyErr := io.Copy(hasher, file)
			closeErr := file.Close()
			if copyErr != nil {
				return copyErr
			}
			if closeErr != nil {
				return closeErr
			}
			out[filepath.ToSlash(rel)] = hex.EncodeToString(hasher.Sum(nil))
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	return out, nil
}

func retainedBackupMessage(backup BackupInfo) string {
	if strings.TrimSpace(backup.Path) == "" {
		return ""
	}
	return "; verified backup retained at " + backup.Path
}
