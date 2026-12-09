package server

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"

	"palpanel/internal/appconfig"
	"palpanel/internal/palconfig"
)

func (m Manager) RuntimeMode(ctx context.Context) (string, error) {
	mode, ok, err := m.store.GetKV(ctx, kvRuntimeMode)
	if err != nil {
		return "", err
	}
	if !ok || strings.TrimSpace(mode) == "" {
		return RecommendedRuntimeForOS(runtime.GOOS), nil
	}
	if mode != RuntimeWineDocker && mode != RuntimeWindowsSteamCMD {
		return RecommendedRuntimeForOS(runtime.GOOS), nil
	}
	return mode, nil
}

func (m Manager) SetRuntimeMode(ctx context.Context, mode string) error {
	mode = strings.TrimSpace(mode)
	if mode != RuntimeWineDocker && mode != RuntimeWindowsSteamCMD {
		return fmt.Errorf("unsupported runtime mode: %s", mode)
	}
	return m.store.SetKV(ctx, kvRuntimeMode, mode)
}

func (m Manager) StartupConfig(ctx context.Context) (StartupConfig, error) {
	raw, _, err := m.store.GetKV(ctx, kvStartup)
	if err != nil {
		return StartupConfig{}, err
	}
	return DecodeStartupConfig(raw, m.cfg), nil
}

func (m Manager) SetStartupConfig(ctx context.Context, cfg StartupConfig) (StartupConfig, error) {
	cfg = cfg.Normalize(m.cfg)
	if issues := cfg.Validate(); hasErrors(issues) {
		return cfg, fmt.Errorf("startup config has validation errors")
	}
	raw, err := EncodeStartupConfig(cfg, m.cfg)
	if err != nil {
		return cfg, err
	}
	return cfg, m.store.SetKV(ctx, kvStartup, raw)
}

func (m Manager) InitializeConfig(ctx context.Context) error {
	if fileExists(m.cfg.PalWorldSettingsPath()) {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(m.cfg.PalWorldSettingsPath()), 0o755); err != nil {
		return err
	}
	settings := palconfig.Defaults()
	if fileExists(m.cfg.DefaultPalWorldSettingsPath()) {
		next, err := palconfig.Read(m.cfg.DefaultPalWorldSettingsPath())
		if err != nil {
			return err
		}
		for key, value := range next {
			settings[key] = value
		}
	}
	applyPanelDefaults(settings, m.cfg)
	return palconfig.Write(m.cfg.PalWorldSettingsPath(), settings)
}

func applyPanelDefaults(settings palconfig.Settings, cfg appconfig.Config) {
	settings["RESTAPIEnabled"] = "True"
	settings["RESTAPIPort"] = strconv.Itoa(cfg.RESTPort)
	settings["RCONPort"] = strconv.Itoa(cfg.EffectiveRCONPort())
	if cfg.PalworldRESTPass != "" {
		settings["AdminPassword"] = cfg.PalworldRESTPass
		settings["RCONEnabled"] = "True"
	}
}

func (m Manager) ValidateStartup(ctx context.Context) []ValidationIssue {
	var issues []ValidationIssue
	startup, err := m.StartupConfig(ctx)
	if err != nil {
		return []ValidationIssue{{Severity: "error", Message: err.Error()}}
	}
	issues = append(issues, startup.Validate()...)
	mode, modeErr := m.RuntimeMode(ctx)
	if modeErr != nil {
		issues = append(issues, ValidationIssue{Field: "runtime", Severity: "error", Message: modeErr.Error()})
	} else if mode == RuntimeWindowsSteamCMD {
		if err := m.validateWindowsServerInstall(); err != nil {
			issues = append(issues, ValidationIssue{Field: "server", Severity: "error", Message: err.Error()})
		}
	} else if !fileExists(m.cfg.PalServerExePath()) {
		issues = append(issues, ValidationIssue{Field: "server", Severity: "error", Message: "PalServer.exe not found; install server first"})
	}
	if !fileExists(m.cfg.PalWorldSettingsPath()) {
		issues = append(issues, ValidationIssue{Field: "config", Severity: "warning", Message: "PalWorldSettings.ini not found; run initialize-config"})
	}
	settings, err := palconfig.Read(m.cfg.PalWorldSettingsPath())
	if err == nil {
		for _, issue := range palconfig.Validate(settings) {
			issues = append(issues, ValidationIssue{Field: issue.Field, Severity: issue.Severity, Message: issue.Message})
		}
	}
	return issues
}
