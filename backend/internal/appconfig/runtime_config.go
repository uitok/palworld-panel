package appconfig

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	"palpanel/internal/db"
	"palpanel/internal/debuglog"
)

const (
	serverDirectoryKV = "server_directory_import"
	debugLoggingKV    = "debug_logging_enabled"
)

// RuntimeConfigService owns mutable settings shared by all copies of the
// startup Config. It serializes read/modify/persist operations and publishes
// a new version only after a successful update.
type RuntimeConfigService struct {
	mu             sync.RWMutex
	version        uint64
	serverDir      string
	serverImported bool
	logger         *debuglog.Logger
	settings       map[any]any
}

// WithRuntimeConfig initializes runtime settings before Config is copied into
// managers. Load does this for production; callers constructing Config
// literals can use it to share runtime settings across managers.
func (c Config) WithRuntimeConfig() Config {
	if c.runtime == nil {
		c.runtime = &RuntimeConfigService{
			serverDir: filepath.Clean(c.ServerDir),
			settings:  make(map[any]any),
		}
	}
	return c
}

func (c Config) RuntimeConfig() *RuntimeConfigService { return c.runtime }

func (s *RuntimeConfigService) Version() uint64 {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.version
}

// RuntimeSetting is a typed key for a subsystem's settings. Use one key per
// subsystem. Load and Update callbacks run under the runtime config lock and
// must not call back into it. Published values are treated as immutable.
type RuntimeSetting[T any] struct{ _ byte }

func (key *RuntimeSetting[T]) Load(s *RuntimeConfigService, load func() (T, error)) (T, error) {
	s.mu.RLock()
	current, ok := s.settings[key]
	s.mu.RUnlock()
	if ok {
		return current.(T), nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return key.loadLocked(s, load)
}

func (key *RuntimeSetting[T]) Update(s *RuntimeConfigService, load func() (T, error), persist func(T) (T, error)) (T, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	current, err := key.loadLocked(s, load)
	if err != nil {
		return current, err
	}
	next, err := persist(current)
	if err == nil {
		s.settings[key] = next
		s.version++
	}
	return next, err
}

func (key *RuntimeSetting[T]) loadLocked(s *RuntimeConfigService, load func() (T, error)) (T, error) {
	if current, ok := s.settings[key]; ok {
		return current.(T), nil
	}
	current, err := load()
	if err == nil {
		s.settings[key] = current
	}
	return current, err
}

func (c Config) ServerDirectory() string {
	path, _ := c.serverDirectory()
	return path
}

func (c Config) ServerDirectoryImported() bool {
	_, imported := c.serverDirectory()
	return imported
}

func (c Config) serverDirectory() (string, bool) {
	if c.runtime == nil {
		return filepath.Clean(c.ServerDir), false
	}
	c.runtime.mu.RLock()
	defer c.runtime.mu.RUnlock()
	return c.runtime.serverDir, c.runtime.serverImported
}

func (s *RuntimeConfigService) RestoreServerDirectory(ctx context.Context, store *db.Store) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	path, ok, err := store.GetKV(ctx, serverDirectoryKV)
	if err != nil || !ok || strings.TrimSpace(path) == "" {
		return err
	}
	path, err = normalizeImportedServerDirectory(path)
	if err != nil {
		return fmt.Errorf("restore imported server directory: %w", err)
	}
	s.serverDir, s.serverImported = path, true
	return nil
}

func (s *RuntimeConfigService) SetImportedServerDirectory(ctx context.Context, store *db.Store, path string) error {
	path, err := normalizeImportedServerDirectory(path)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := store.SetKV(ctx, serverDirectoryKV, path); err != nil {
		return err
	}
	s.serverDir, s.serverImported = path, true
	s.version++
	return nil
}

func normalizeImportedServerDirectory(path string) (string, error) {
	path = filepath.Clean(strings.TrimSpace(path))
	if !filepath.IsAbs(path) {
		return "", errors.New("server directory must be an absolute path")
	}
	return path, nil
}

func (c Config) InitDebugLogger(ctx context.Context, store *db.Store) (*debuglog.Logger, error) {
	s := c.runtime
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.logger != nil {
		return s.logger, nil
	}
	enabled := c.LogLevel == "debug"
	value, found, err := store.GetKV(ctx, debugLoggingKV)
	if err != nil {
		return nil, fmt.Errorf("read debug logging state: %w", err)
	}
	if found {
		if parsed, err := strconv.ParseBool(value); err == nil {
			enabled = parsed
		}
	}
	s.logger, err = debuglog.New(c.DebugLogPath(), enabled)
	return s.logger, err
}

func (c Config) DebugLogger() *debuglog.Logger {
	if c.runtime == nil {
		return nil
	}
	c.runtime.mu.RLock()
	defer c.runtime.mu.RUnlock()
	return c.runtime.logger
}

func (s *RuntimeConfigService) SetDebugLogging(ctx context.Context, store *db.Store, enabled bool) (debuglog.Status, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	previous := s.logger.Enabled()
	if err := s.logger.SetEnabled(enabled); err != nil {
		return debuglog.Status{}, errors.Join(err, s.logger.SetEnabled(previous))
	}
	if err := store.SetKV(ctx, debugLoggingKV, strconv.FormatBool(enabled)); err != nil {
		return debuglog.Status{}, errors.Join(err, s.logger.SetEnabled(previous))
	}
	s.version++
	return s.logger.Status(), nil
}
