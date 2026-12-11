package server

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"unicode"

	"palpanel/internal/appconfig"
	"palpanel/internal/atomicfile"
	"palpanel/internal/palconfig"
)

// Bootstrap holds the lifecycle lock when it calls InitializeConfig. Use a
// separate lock to serialize explicit initialization with startup room writes.
var configInitMu sync.Mutex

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

func (m Manager) InitializeConfig(_ context.Context) error {
	configInitMu.Lock()
	defer configInitMu.Unlock()

	path := m.cfg.PalWorldSettingsPath()
	if info, err := os.Stat(path); err == nil {
		if info.IsDir() {
			return fmt.Errorf("PalWorldSettings.ini is a directory")
		}
		return nil
	} else if !os.IsNotExist(err) {
		return err
	}
	if err := m.validatePalworldSettingsPath(path); err != nil {
		return err
	}
	settings, err := m.initialPalworldSettings()
	if err != nil {
		return err
	}
	return writePalworldSettingsFile(path, []byte(palconfig.Serialize(settings)))
}

func writePalworldSettingsFile(path string, content []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return atomicfile.WriteFile(path, content, 0o600)
}

func (m Manager) validatePalworldSettingsPath(path string) error {
	cfg := m.cfg
	if cfg.RuntimeRoot == "" {
		// Unstructured deployments can configure a separate server directory.
		cfg.DataDir = cfg.ServerDirectory()
	}
	return cfg.ValidateManagedPath(path, false)
}

func (m Manager) initialPalworldSettings() (palconfig.Settings, error) {
	settings := palconfig.Defaults()
	if fileExists(m.cfg.DefaultPalWorldSettingsPath()) {
		next, err := palconfig.Read(m.cfg.DefaultPalWorldSettingsPath())
		if err != nil {
			return nil, err
		}
		for key, value := range next {
			settings[key] = value
		}
	}
	applyPanelDefaults(settings, m.cfg)
	return settings, nil
}

func (m Manager) StartupRoom(ctx context.Context) (StartupRoom, error) {
	_, settings, err := readStartupRoomINI(m.cfg.PalWorldSettingsPath())
	if err != nil {
		return StartupRoom{}, err
	}
	pending, _, err := m.store.GetKV(ctx, "pending_restart")
	return startupRoom(settings, parseBool(pending)), err
}

func startupRoom(settings palconfig.Settings, pending bool) StartupRoom {
	name, exists := settings["ServerName"]
	if !exists {
		name = "Default Palworld Server"
	}
	return StartupRoom{
		ServerName:               name,
		ServerPasswordConfigured: settings["ServerPassword"] != "",
		PendingRestart:           pending,
	}
}

func (m Manager) SaveStartupConfig(ctx context.Context, cfg StartupConfig, room StartupRoomUpdate) (StartupConfig, StartupRoom, error) {
	cfg = cfg.Normalize(m.cfg)
	raw, err := EncodeStartupConfig(cfg, m.cfg)
	if err != nil {
		return cfg, StartupRoom{}, err
	}
	if room.ClearServerPassword {
		empty := ""
		room.ServerPassword = &empty
	} else if room.ServerPassword != nil && *room.ServerPassword == "" {
		room.ServerPassword = nil
	}
	if room.ServerName == nil && room.ServerPassword == nil {
		current, err := m.StartupRoom(ctx)
		if err != nil {
			return cfg, current, err
		}
		return cfg, current, m.store.SetKV(ctx, kvStartup, raw)
	}

	if !m.operationMu.TryLock() {
		return cfg, StartupRoom{}, fmt.Errorf("server is busy; retry after the current operation finishes")
	}
	defer m.operationMu.Unlock()
	configInitMu.Lock()
	defer configInitMu.Unlock()

	current, err := m.saveStartupRoom(ctx, raw, room)
	return cfg, current, err
}

func (m Manager) saveStartupRoom(ctx context.Context, rawStartup string, room StartupRoomUpdate) (StartupRoom, error) {
	path := m.cfg.PalWorldSettingsPath()
	if err := m.validatePalworldSettingsPath(path); err != nil {
		return StartupRoom{}, err
	}
	original, settings, err := readStartupRoomINI(path)
	if err != nil {
		return StartupRoom{}, err
	}
	if original == nil {
		settings, err = m.initialPalworldSettings()
		if err != nil {
			return StartupRoom{}, err
		}
	}
	updates := make(map[string]string, 2)
	for key, value := range map[string]*string{"ServerName": room.ServerName, "ServerPassword": room.ServerPassword} {
		if value == nil {
			continue
		}
		if previous, exists := settings[key]; previous == *value && (exists || key == "ServerPassword") {
			continue
		}
		formatted, err := palconfig.NormalizeFieldValue(key, *value)
		if err != nil {
			return StartupRoom{}, err
		}
		updates[key] = formatted
		settings[key] = *value
	}

	pendingValue, _, err := m.store.GetKV(ctx, "pending_restart")
	if err != nil {
		return StartupRoom{}, err
	}
	pending := parseBool(pendingValue)
	if len(updates) == 0 && original != nil {
		return startupRoom(settings, pending), m.store.SetKV(ctx, kvStartup, rawStartup)
	}
	status, err := m.statusForConfigApply(ctx)
	if err != nil {
		return StartupRoom{}, err
	}
	values := map[string]string{kvStartup: rawStartup}
	if serverStatusRunning(status) {
		pending = true
		values["pending_restart"] = "true"
	}

	var content string
	if original == nil {
		content = palconfig.Serialize(settings)
	} else {
		content = patchStartupRoomINI(string(original), updates)
	}
	if err := writePalworldSettingsFile(path, []byte(content)); err != nil {
		return StartupRoom{}, err
	}
	if err := m.store.SetKVs(ctx, values); err != nil {
		if original == nil {
			return StartupRoom{}, errors.Join(err, os.Remove(path))
		}
		return StartupRoom{}, errors.Join(err, writePalworldSettingsFile(path, original))
	}
	return startupRoom(settings, pending), nil
}

const startupOptionsMarker = "OptionSettings=("

func readStartupRoomINI(path string) ([]byte, palconfig.Settings, error) {
	content, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil, palconfig.Settings{}, nil
	}
	if err != nil {
		return nil, nil, err
	}
	text := string(content)
	start, _ := locateStartupOptions(text)
	if start < 0 {
		return content, palconfig.Settings{}, nil
	}
	settings, err := palconfig.Parse(startupOptionsMarker + text[start:])
	return content, settings, err
}

// Locate the active settings list, retaining byte offsets for the edit. A
// sectionless list is accepted for compatibility with the Palworld parser.
func locateStartupOptions(content string) (optionsStart, sectionEnd int) {
	optionsStart, sectionEnd = -1, -1
	seenSection := false
	for offset := 0; offset < len(content); {
		raw, _, newline := strings.Cut(content[offset:], "\n")
		next := offset + len(raw)
		if newline {
			next++
		}
		line := strings.TrimSpace(strings.TrimPrefix(raw, "\uFEFF"))
		if strings.HasPrefix(line, "[") {
			if sectionEnd >= 0 {
				break
			}
			seenSection = true
			if line == palconfig.SectionHeader {
				sectionEnd = next
				optionsStart = -1
			}
		} else if sectionEnd >= 0 || !seenSection {
			key, value, hasValue := strings.Cut(raw, "=")
			if hasValue && strings.TrimSpace(strings.TrimPrefix(key, "\uFEFF")) == "OptionSettings" {
				value = strings.TrimLeftFunc(value, unicode.IsSpace)
				if strings.HasPrefix(value, "(") {
					optionsStart = offset + len(raw) - len(value) + 1
					if sectionEnd >= 0 {
						break
					}
				}
			}
		}
		offset = next
	}
	return optionsStart, sectionEnd
}

// Patch the top-level OptionSettings values in place. Re-serializing a parsed
// document would drop comments and sections and normalize unrelated settings.
func patchStartupRoomINI(content string, updates map[string]string) string {
	optionsStart, sectionEnd := locateStartupOptions(content)
	if optionsStart < 0 {
		lineEnding := "\n"
		if strings.Contains(content, "\r\n") {
			lineEnding = "\r\n"
		}
		option := patchStartupRoomINI(startupOptionsMarker+")", updates) + lineEnding
		if sectionEnd >= 0 {
			prefix := content[:sectionEnd]
			if !strings.HasSuffix(prefix, "\n") {
				prefix += lineEnding
			}
			return prefix + option + content[sectionEnd:]
		}
		if content != "" && !strings.HasSuffix(content, "\n") {
			content += lineEnding
		}
		return content + palconfig.SectionHeader + lineEnding + option
	}
	start := optionsStart
	var out strings.Builder
	out.WriteString(content[:start])
	seen := make(map[string]bool, len(updates))
	depth, quoted, escaped := 0, false, false
	for i := start; i < len(content); i++ {
		ch := content[i]
		if escaped {
			escaped = false
			continue
		}
		if ch == '"' {
			quoted = !quoted
			continue
		}
		if quoted {
			escaped = ch == '\\'
			continue
		}
		if ch == '(' {
			depth++
			continue
		}
		if ch == ')' && depth > 0 {
			depth--
			continue
		}
		if depth != 0 || (ch != ',' && ch != ')') {
			continue
		}
		item := content[start:i]
		if key, value, ok := strings.Cut(item, "="); ok {
			key = strings.TrimSpace(key)
			if replacement, changed := updates[key]; changed {
				left := strings.TrimLeftFunc(value, unicode.IsSpace)
				right := strings.TrimRightFunc(left, unicode.IsSpace)
				item = item[:len(item)-len(left)] + replacement + left[len(right):]
				seen[key] = true
			}
		}
		out.WriteString(item)
		if ch == ')' {
			options := strings.TrimSpace(content[optionsStart:i])
			needsComma := options != "" && !strings.HasSuffix(options, ",")
			for _, key := range []string{"ServerName", "ServerPassword"} {
				if replacement, changed := updates[key]; changed && !seen[key] {
					if needsComma {
						out.WriteByte(',')
					}
					out.WriteString(key + "=" + replacement)
					needsComma = true
				}
			}
			out.WriteString(content[i:])
			return out.String()
		}
		out.WriteByte(ch)
		start = i + 1
	}
	return content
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
