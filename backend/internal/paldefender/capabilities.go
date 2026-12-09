package paldefender

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"palpanel/internal/id"
)

type CapabilitiesReport struct {
	Installed       bool            `json:"installed"`
	LoadVerified    bool            `json:"load_verified"`
	RESTEnabled     bool            `json:"rest_enabled"`
	RESTReachable   bool            `json:"rest_reachable"`
	Version         *RESTVersion    `json:"version,omitempty"`
	Features        map[string]bool `json:"features"`
	RESTPermissions []string        `json:"rest_permissions"`
	MissingPerms    []string        `json:"missing_permissions"`
	Warnings        []string        `json:"warnings"`
}

func (m Manager) Capabilities(ctx context.Context) (CapabilitiesReport, error) {
	status, err := m.Status(ctx)
	if err != nil {
		return CapabilitiesReport{}, err
	}
	gm := m.GMStatus(ctx)
	configuredPerms := m.configuredPanelPermissions()
	missingPerms := diffPermissions(PanelRESTPermissions(), configuredPerms)
	reachable := gm.Available && gm.Version != nil
	features := map[string]bool{
		"rest_version":  reachable,
		"players":       reachable,
		"inventory":     reachable,
		"items":         reachable,
		"pals":          reachable,
		"teleport":      reachable,
		"messages":      reachable,
		"punishments":   reachable,
		"templates":     status.Installed,
		"whitelist":     status.Installed,
		"rcon_commands": status.Installed,
	}
	warnings := append([]string(nil), status.Warnings...)
	if gm.Error != "" {
		warnings = append(warnings, gm.Error)
	}
	if len(missingPerms) > 0 {
		warnings = append(warnings, fmt.Sprintf("REST token is missing %d recommended permissions", len(missingPerms)))
	}
	return CapabilitiesReport{
		Installed:       status.Installed,
		LoadVerified:    status.LoadVerified,
		RESTEnabled:     status.RESTAPIEnabled,
		RESTReachable:   reachable,
		Version:         gm.Version,
		Features:        features,
		RESTPermissions: configuredPerms,
		MissingPerms:    missingPerms,
		Warnings:        warnings,
	}, nil
}

func (m Manager) configuredPanelPermissions() []string {
	raw, err := os.ReadFile(filepath.Join(m.cfg.PalDefenderDir(), "RESTAPI", "RESTConfig.json"))
	if err != nil {
		return []string{}
	}
	var doc struct {
		Tokens []struct {
			Permissions []string `json:"Permissions"`
		} `json:"Tokens"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return []string{}
	}
	seen := map[string]struct{}{}
	for _, token := range doc.Tokens {
		for _, perm := range token.Permissions {
			trimmed := strings.TrimSpace(perm)
			if trimmed != "" {
				seen[trimmed] = struct{}{}
			}
		}
	}
	out := make([]string, 0, len(seen))
	for perm := range seen {
		out = append(out, perm)
	}
	sort.Strings(out)
	return out
}

func diffPermissions(required, configured []string) []string {
	have := make(map[string]struct{}, len(configured))
	for _, perm := range configured {
		have[strings.ToLower(strings.TrimSpace(perm))] = struct{}{}
	}
	missing := make([]string, 0)
	for _, perm := range required {
		if _, ok := have[strings.ToLower(strings.TrimSpace(perm))]; !ok {
			missing = append(missing, perm)
		}
	}
	return missing
}

func (m Manager) InstallArchive(ctx context.Context, filename string, data []byte) (Status, error) {
	const maxArchiveBytes = 64 << 20
	if len(data) == 0 || len(data) > maxArchiveBytes {
		return Status{}, fmt.Errorf("archive size must be between 1 byte and %d MiB", maxArchiveBytes>>20)
	}
	if !strings.HasSuffix(strings.ToLower(strings.TrimSpace(filename)), ".zip") {
		return Status{}, fmt.Errorf("offline PalDefender package must be a .zip archive")
	}
	if err := os.MkdirAll(m.cfg.Win64Dir(), 0o755); err != nil {
		return Status{}, err
	}
	stage, err := os.MkdirTemp(m.cfg.DataDir, "paldefender-offline-*")
	if err != nil {
		return Status{}, err
	}
	defer os.RemoveAll(stage)
	zipPath := filepath.Join(stage, "upload.zip")
	if err := os.WriteFile(zipPath, data, 0o600); err != nil {
		return Status{}, err
	}
	extracted := filepath.Join(stage, "extracted")
	validate := func(path string) error { return m.cfg.ValidateManagedPath(path, false) }
	if err := extractZipSafeValidated(zipPath, extracted, 256<<20, validate); err != nil {
		return Status{}, err
	}
	palDefenderPath, err := findFile(extracted, "PalDefender.dll")
	if err != nil {
		return Status{}, fmt.Errorf("archive must contain PalDefender.dll: %w", err)
	}
	loaderPath, loaderErr := findFile(extracted, "d3d9.dll")
	if loaderErr != nil && !fileExists(filepath.Join(m.cfg.Win64Dir(), "d3d9.dll")) {
		return Status{}, fmt.Errorf("archive is missing d3d9.dll and no existing loader was found")
	}
	_ = m.backupCurrent()
	backupDir := filepath.Join(m.cfg.BackupsDir, "paldefender-"+time.Now().UTC().Format("20060102T150405.000000000Z")+"-"+id.New("backup"))
	items := []struct{ source, name string }{{source: palDefenderPath, name: "PalDefender.dll"}}
	if loaderErr == nil {
		items = append([]struct{ source, name string }{{source: loaderPath, name: "d3d9.dll"}}, items...)
	}
	mutations := make([]ue4ssMutation, 0, len(items))
	for _, item := range items {
		mutation, err := m.replaceUE4SSFile(item.source, filepath.Join(m.cfg.Win64Dir(), item.name), filepath.Join(backupDir, item.name))
		if err != nil {
			_ = rollbackUE4SSMutations(m, mutations)
			return Status{}, fmt.Errorf("offline PalDefender install failed: %w", err)
		}
		mutations = append(mutations, mutation)
	}
	for _, mutation := range mutations {
		if mutation.oldPath != "" {
			_ = os.Remove(mutation.oldPath)
		}
	}
	return m.Status(ctx)
}
