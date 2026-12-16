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
	Installed          bool            `json:"installed"`
	Disabled           bool            `json:"disabled"`
	Degraded           bool            `json:"degraded"`
	ScanErrors         []string        `json:"scan_errors,omitempty"`
	IncompatibleReason string          `json:"incompatible_reason,omitempty"`
	LoadVerified       bool            `json:"load_verified"`
	RESTEnabled        bool            `json:"rest_enabled"`
	RESTReachable      bool            `json:"rest_reachable"`
	Version            *RESTVersion    `json:"version,omitempty"`
	Features           map[string]bool `json:"features"`
	RESTPermissions    []string        `json:"rest_permissions"`
	MissingPerms       []string        `json:"missing_permissions"`
	Warnings           []string        `json:"warnings"`
}

func (m Manager) Capabilities(ctx context.Context) (CapabilitiesReport, error) {
	status, err := m.Status(ctx)
	if err != nil {
		return CapabilitiesReport{}, err
	}
	gm := m.GMStatus(ctx)
	configuredPerms := m.configuredPanelPermissions(ctx)
	missingPerms := diffPermissions(PanelRESTPermissions(), configuredPerms)
	reachable := gm.Available && gm.Version != nil
	features := map[string]bool{
		"rest_version":     reachable,
		"players":          reachable && hasRESTPermission(configuredPerms, "REST.Players.Read"),
		"inventory":        reachable && hasRESTPermission(configuredPerms, "REST.Items.Read"),
		"items":            reachable && hasRESTPermission(configuredPerms, "REST.Items.Give"),
		"pals":             reachable && hasRESTPermission(configuredPerms, "REST.Pals.Give"),
		"pal_eggs":         reachable && hasRESTPermission(configuredPerms, "REST.PalEggs.Give"),
		"progression":      reachable && hasRESTPermission(configuredPerms, "REST.Progression.Give"),
		"messages":         reachable && hasRESTPermission(configuredPerms, "REST.Messages.Send.PlayerChat"),
		"punishments":      reachable && hasRESTPermission(configuredPerms, "REST.Punishments.Ban"),
		"ip_bans":          reachable && hasRESTPermission(configuredPerms, "REST.Punishments.BanIP") && hasRESTPermission(configuredPerms, "REST.Punishments.UnbanIP"),
		"guild_detail":     reachable && hasRESTPermission(configuredPerms, "REST.Guild.Read"),
		"guild_chat":       reachable && hasRESTPermission(configuredPerms, "REST.Messages.Send.GuildChat"),
		"base_delete_rest": reachable && hasRESTPermission(configuredPerms, "REST.Base.Delete"),
		"summon_pal_rest":  reachable && hasRESTPermission(configuredPerms, "REST.Summon.Pal"),
		"summon_npc_rest":  reachable && hasRESTPermission(configuredPerms, "REST.Summon.NPC"),
		"templates":        status.Installed && !status.Disabled && !status.Degraded,
		"whitelist":        status.Installed && !status.Disabled && !status.Degraded,
		"teleport":         status.Installed && !status.Disabled && !status.Degraded,
		"rcon_commands":    status.Installed && !status.Disabled && !status.Degraded,
	}
	warnings := append([]string{}, status.Warnings...)
	if gm.Error != "" {
		warnings = append(warnings, gm.Error)
	}
	if len(missingPerms) > 0 {
		warnings = append(warnings, fmt.Sprintf("REST token is missing %d recommended permissions", len(missingPerms)))
	}
	if status.Disabled {
		warnings = append(warnings, "PalDefender capabilities are disabled while DLLs are isolated")
	}
	if status.Degraded {
		warnings = append(warnings, "PalDefender RCON and gameplay capabilities are unavailable while scan compatibility is degraded")
	}
	return CapabilitiesReport{
		Installed:          status.Installed,
		Disabled:           status.Disabled,
		Degraded:           status.Degraded,
		ScanErrors:         append([]string(nil), status.ScanErrors...),
		IncompatibleReason: status.IncompatibleReason,
		LoadVerified:       status.LoadVerified,
		RESTEnabled:        status.RESTAPIEnabled,
		RESTReachable:      reachable,
		Version:            gm.Version,
		Features:           features,
		RESTPermissions:    configuredPerms,
		MissingPerms:       missingPerms,
		Warnings:           warnings,
	}, nil
}

func (m Manager) configuredPanelPermissions(ctx context.Context) []string {
	active, _, err := m.store.GetKV(ctx, kvRESTToken)
	if err != nil || strings.TrimSpace(active) == "" {
		return []string{}
	}
	tokens, err := m.readRESTTokenFiles()
	if err != nil {
		return []string{}
	}
	seen := map[string]struct{}{}
	for _, token := range tokens {
		if strings.TrimSpace(token.Token) != strings.TrimSpace(active) {
			continue
		}
		var permissions []string
		if json.Unmarshal(token.Permissions, &permissions) != nil {
			var permission string
			if json.Unmarshal(token.Permissions, &permission) == nil {
				permissions = []string{permission}
			}
		}
		for _, perm := range permissions {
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
	missing := make([]string, 0)
	for _, perm := range required {
		if !hasRESTPermission(configured, perm) {
			missing = append(missing, perm)
		}
	}
	return missing
}

func hasRESTPermission(configured []string, required string) bool {
	required = strings.ToLower(strings.TrimSpace(required))
	for _, permission := range configured {
		permission = strings.ToLower(strings.TrimSpace(permission))
		if permission == "*" || permission == required ||
			strings.HasSuffix(permission, ".*") && strings.HasPrefix(required, strings.TrimSuffix(permission, "*")) {
			return true
		}
	}
	return false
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
