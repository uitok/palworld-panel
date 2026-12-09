package server

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"time"

	"palpanel/internal/appconfig"
	"palpanel/internal/db"
	"palpanel/internal/docker"
	"palpanel/internal/jobs"
)

const (
	kvRuntimeMode = "runtime_mode"
	kvStartup     = "startup_config"
	kvInstalled   = "installed"
	kvPID         = "windows_pid"
	kvProcess     = "windows_process"
)

type Manager struct {
	cfg                       appconfig.Config
	store                     *db.Store
	runner                    docker.Runner
	remoteBuildIDFunc         func(context.Context) (string, string, error)
	installOrUpdateFunc       func(context.Context, string) error
	jobs                      *jobs.Executor
	operationMu               *sync.Mutex
	inspectProcess            func(int) (windowsProcessInfo, error)
	terminateProcess          func(context.Context, int) error
	downloadClient            *http.Client
	worldResetTimeout         time.Duration
	worldResetPoll            time.Duration
	gracefulStopTimeout       time.Duration
	gracefulStopPoll          time.Duration
	lifecycleWait             func(context.Context, time.Duration) error
	jobHeartbeatInterval      time.Duration
	goos                      string
	configApplyAfterStop      func()
	configApplyHealth         func(context.Context) error
	configApplyStatus         func(context.Context) (Status, error)
	configApplyStop           func(context.Context) error
	configApplyStart          func(context.Context) error
	configApplyJournalPersist func(context.Context, configApplyJournal) error
	configPrivateRemove       func(string) error
	configDraftTTL            time.Duration
	migrationRemap            func(context.Context, string, string, []UIDMapping) error
	migrationVerify           func(string, []UIDMapping) error
	migrationStatus           func(context.Context) (Status, error)
	migrationStop             func(context.Context) error
	migrationStart            func(context.Context) error
}

func NewManager(cfg appconfig.Config, store *db.Store, runner docker.Runner, executors ...*jobs.Executor) Manager {
	cfg = cfg.WithRuntimeConfig()
	executor := jobs.New(store, 4)
	if len(executors) > 0 && executors[0] != nil {
		executor = executors[0]
	}
	return Manager{
		cfg: cfg, store: store, runner: runner,
		jobs:                 executor,
		operationMu:          &sync.Mutex{},
		inspectProcess:       inspectWindowsProcess,
		terminateProcess:     terminateWindowsProcessTree,
		downloadClient:       &http.Client{Timeout: 5 * time.Minute},
		worldResetTimeout:    180 * time.Second,
		worldResetPoll:       time.Second,
		gracefulStopTimeout:  15 * time.Second,
		gracefulStopPoll:     time.Second,
		lifecycleWait:        waitForLifecycleDuration,
		jobHeartbeatInterval: 15 * time.Second,
		goos:                 runtime.GOOS,
		configDraftTTL:       24 * time.Hour,
	}
}

func (m Manager) startJob(ctx context.Context, typ, message string, fn func(context.Context, string)) (db.Job, error) {
	return m.jobs.Submit(ctx, jobs.ClassGeneral, typ, message, fn)
}

func (m Manager) startLifecycleJob(ctx context.Context, typ, message string, fn func(context.Context, string)) (db.Job, error) {
	return m.jobs.Submit(ctx, jobs.ClassLifecycle, typ, message, func(jobCtx context.Context, jobID string) {
		m.operationMu.Lock()
		defer m.operationMu.Unlock()
		fn(jobCtx, jobID)
	})
}

func (m Manager) runJobStageWithHeartbeat(ctx context.Context, jobID string, progress int, message string, run func() error) error {
	interval := m.jobHeartbeatInterval
	if interval <= 0 {
		interval = 15 * time.Second
	}
	done := make(chan struct{})
	heartbeatDone := make(chan struct{})
	started := time.Now()
	go func() {
		defer close(heartbeatDone)
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ctx.Done():
				return
			case <-ticker.C:
				m.update(jobID, "running", progress, fmt.Sprintf("%s (still running; elapsed %s)", message, time.Since(started).Round(time.Second)), "")
			}
		}
	}()
	err := run()
	close(done)
	<-heartbeatDone
	return err
}

func (m Manager) update(jobID, status string, progress int, message, errText string) {
	if err := m.jobs.Update(jobID, status, progress, message, errText); err != nil {
		log.Printf("job %s update failed: %v", jobID, err)
	}
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(out, in)
	closeErr := out.Close()
	if copyErr != nil {
		return copyErr
	}
	return closeErr
}

func dirExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

func fileExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

var ErrNotReady = errors.New("server is not ready")
