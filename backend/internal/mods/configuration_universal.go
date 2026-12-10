package mods

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
)

const (
	universalConfigPrefix = "mod:"
	pakConfigStatus       = "Pure Pak asset mod; no external config files"
)

type universalConfigMod struct {
	id, root, name, workshopID string
	enabled, specialized       bool
}

type configTemplate struct {
	source configTarget
	live   configTarget
}

func canonicalConfigPath(path string) (string, error) {
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", err
	}
	resolved, err = filepath.Abs(resolved)
	if runtime.GOOS == "windows" {
		resolved = strings.ToLower(resolved)
	}
	return resolved, err
}

func (m Manager) universalConfigMods(ctx context.Context) ([]universalConfigMod, error) {
	records, err := m.store.ListMods(ctx)
	if err != nil {
		return nil, err
	}
	byRoot := make(map[string]universalConfigMod)
	for _, layout := range [][]string{
		{"Mods", "Workshop"},
		{"Pal", "Binaries", "Win64", "UE4SS", "Mods"},
		{"Pal", "Binaries", "Win64", "PalSchema", "mods"},
		{"Pal", "Binaries", "Win64", "Mods"},
		{"Pal", "Binaries", "Win64", "RE-UE4SS", "Mods"},
		{"Pal", "Content", "Paks", "LogicMods", "Mods"},
	} {
		parent, ok, err := m.findUniversalConfigParent(layout)
		if err != nil {
			return nil, err
		}
		if !ok {
			continue
		}
		entries, err := os.ReadDir(parent)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		for _, entry := range entries {
			if !entry.IsDir() || strings.EqualFold(entry.Name(), ".palpanel-imports") {
				continue
			}
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			root := filepath.Join(parent, entry.Name())
			key, ok := m.universalConfigRootKey(root)
			if !ok {
				continue
			}
			if _, exists := byRoot[key]; exists {
				continue
			}
			item := universalConfigMod{root: root, name: entry.Name(), enabled: true}
			if len(layout) == 2 && workshopIDPattern.MatchString(entry.Name()) {
				item.workshopID = entry.Name()
			}
			item.specialized = specializedConfigDirectory(layout, entry.Name())
			byRoot[key] = item
		}
	}

	// Choose the same record when an installation is represented by multiple rows.
	sort.Slice(records, func(i, j int) bool { return records[i].ID < records[j].ID })
	described := make(map[string]bool)
	for _, record := range records {
		if strings.TrimSpace(record.Path) == "" {
			continue
		}
		key, ok := m.universalConfigRootKey(record.Path)
		if !ok {
			continue
		}
		item, exists := byRoot[key]
		ownedRoot, ownedErr := palPanelOwnedModTarget(m.cfg.WorkshopModsDir(), record.ID, record.Path)
		if !exists {
			if ownedErr != nil || strings.EqualFold(filepath.Base(ownedRoot), ".palpanel-imports") {
				continue
			}
			item = universalConfigMod{root: ownedRoot, name: filepath.Base(ownedRoot)}
		}
		workshopID := strings.TrimSpace(record.WorkshopID)
		if workshopID == "" && strings.EqualFold(record.Source, "workshop") {
			workshopID = record.ID
		}
		item.specialized = item.specialized || (ownedErr == nil && specializedConfigWorkshopID(workshopID))
		if !described[key] {
			described[key] = true
			if name := strings.TrimSpace(record.Name); name != "" {
				item.name = name
			}
			if workshopID != "" {
				item.workshopID = workshopID
			}
			item.enabled = record.Enabled
		}
		byRoot[key] = item
	}

	rootKeys := make([]string, 0, len(byRoot))
	for key := range byRoot {
		rootKeys = append(rootKeys, key)
	}
	sort.Strings(rootKeys)
	items := make([]universalConfigMod, 0, len(rootKeys))
	for _, key := range rootKeys {
		item := byRoot[key]
		if item.specialized {
			continue
		}
		// Bind the identity to the canonical installation, including the server
		// directory, so stale editors and backups cannot follow a reconfigured server.
		item.id = universalConfigPrefix + configFileID("installed-mod", key)
		items = append(items, item)
	}
	assets, err := m.loosePakConfigurations(ctx)
	if err != nil {
		return nil, err
	}
	return append(items, assets...), nil
}

// Loose Pak artifacts have no private config root. Group matching artifacts
// in their own adapter without treating the containing folder as editable.
func (m Manager) loosePakConfigurations(ctx context.Context) ([]universalConfigMod, error) {
	scanner := localScanner{ctx: ctx}
	byID := make(map[string]universalConfigMod)
	for _, layout := range []string{"~mods", "LogicMods"} {
		parent, found, err := m.findUniversalConfigParent([]string{"Pal", "Content", "Paks", layout})
		if err != nil {
			return nil, err
		}
		if !found {
			continue
		}
		entries, err := scanner.walk(parent, 32, func(path string, info fs.FileInfo) bool {
			// LogicMods/Mods already supplies directory-based installations.
			return layout != "LogicMods" || !info.IsDir() || filepath.Dir(path) != parent || !strings.EqualFold(info.Name(), "Mods")
		})
		if err != nil {
			return nil, err
		}
		for _, entry := range entries {
			if !entry.info.Mode().IsRegular() {
				continue
			}
			name, extension, disabled, ok := parsePakArtifactName(entry.info.Name())
			if !ok || extension == ".sig" {
				continue
			}
			root, ok := m.universalConfigRootKey(filepath.Dir(entry.path))
			if !ok {
				continue
			}
			id := universalConfigPrefix + configFileID("loose-pak:"+filepath.ToSlash(root), strings.ToLower(name))
			item, exists := byID[id]
			if !exists || extension == ".pak" && !disabled {
				item.id, item.name = id, name
			}
			item.enabled = item.enabled || (extension == ".pak" && !disabled)
			byID[id] = item
		}
	}
	items := make([]universalConfigMod, 0, len(byID))
	for _, item := range byID {
		items = append(items, item)
	}
	sort.Slice(items, func(i, j int) bool { return items[i].id < items[j].id })
	return items, nil
}

func (m Manager) findUniversalConfigParent(components []string) (string, bool, error) {
	current := m.cfg.ServerDirectory()
	for _, component := range components {
		path, found, err := findCaseInsensitiveChild(current, component, true)
		if err != nil || !found {
			return "", false, err
		}
		if err := m.validateLocalActionPath(path, false); err != nil {
			return "", false, nil
		}
		current = path
	}
	return current, true, nil
}

func (m Manager) universalConfigRootKey(root string) (string, bool) {
	if m.validateLocalActionPath(root, false) != nil {
		return "", false
	}
	info, err := os.Lstat(root)
	if err != nil || !info.IsDir() {
		return "", false
	}
	key, err := canonicalConfigPath(root)
	return key, err == nil
}

func specializedConfigWorkshopID(workshopID string) bool {
	if workshopID == "" {
		return false
	}
	for _, definition := range adapterRegistry() {
		if definition.WorkshopID == workshopID {
			return true
		}
	}
	return false
}

// These are the exact directory identities recognized by the dedicated
// resolvers even when the installation does not have live config files yet.
func specializedConfigDirectory(layout []string, name string) bool {
	if len(layout) == 2 {
		return name == palSyncWorkshopID || name == resourceSharingWorkshopID ||
			strings.EqualFold(name, "PalSync") || strings.EqualFold(name, "ResourceSharing")
	}
	if len(layout) == 5 && (layout[3] == "UE4SS" || layout[3] == "PalSchema") {
		return strings.EqualFold(name, "PalSync") || strings.EqualFold(name, "ResourceSharing") ||
			(layout[3] == "UE4SS" && strings.EqualFold(name, "PalZones"))
	}
	return false
}

func isUniversalConfigName(name string) bool {
	if !isEditableConfigName(name) {
		return false
	}
	switch strings.ToLower(filepath.Ext(name)) {
	case ".txt":
		return false
	case ".lua":
		return isLuaConfigName(name)
	default:
		return true
	}
}

func isLuaConfigName(name string) bool {
	name = strings.ToLower(name)
	return strings.HasPrefix(name, "config") || strings.HasPrefix(name, "options")
}

func liveConfigName(name string) (string, bool) {
	parts := strings.Split(name, ".")
	for index := len(parts) - 2; index > 0; index-- {
		switch strings.ToLower(parts[index]) {
		case "example", "default", "sample":
			return strings.Join(append(parts[:index], parts[index+1:]...), "."), true
		}
	}
	return "", false
}

func skippableDiscoveredConfig(err error) bool {
	if errors.Is(err, fs.ErrNotExist) {
		return true
	}
	var failure ConfigurationError
	return errors.As(err, &failure) && (failure.Code == "configuration_not_utf8" ||
		failure.Code == "configuration_file_too_large" || failure.Code == "unsafe_configuration_path")
}

func (m Manager) universalConfigFiles(mod universalConfigMod) ([]ConfigFile, *configTemplate, bool, error) {
	if mod.root == "" {
		return []ConfigFile{}, nil, true, nil
	}
	base := configTarget{scope: mod.configScope(), root: mod.root}
	hasAsset, hasConfigOrScript := false, false
	targets, err := m.scanEditableConfigTargets(base, func(name string) bool {
		_, extension, _, _ := parsePakArtifactName(name)
		if extension == ".pak" || extension == ".utoc" || extension == ".ucas" {
			hasAsset = true
		}
		if strings.EqualFold(filepath.Ext(name), ".lua") {
			hasConfigOrScript = true
		}
		live, template := liveConfigName(name)
		if template {
			name = live
		}
		editable := isUniversalConfigName(name)
		hasConfigOrScript = hasConfigOrScript || editable
		return editable
	})
	if err != nil {
		return nil, nil, false, err
	}
	files := make([]ConfigFile, 0, len(targets))
	var template *configTemplate
	for _, target := range targets {
		live, sample := liveConfigName(filepath.Base(target.path))
		if sample {
			if template != nil {
				continue
			}
			path := filepath.Join(filepath.Dir(target.path), live)
			if _, err := os.Lstat(path); !errors.Is(err, fs.ErrNotExist) {
				continue
			}
			content, _, err := m.secureReadTarget(target)
			if err != nil {
				if skippableDiscoveredConfig(err) {
					continue
				}
				return nil, nil, false, err
			}
			extension := strings.ToLower(filepath.Ext(live))
			if validateTextContent(extension, content) != nil || extension == ".lua" && !safeLuaConfiguration(content) {
				continue
			}
			liveTarget := target
			liveTarget.path = path
			liveTarget.relative = filepath.ToSlash(filepath.Join(filepath.Dir(target.relative), live))
			template = &configTemplate{source: target, live: liveTarget}
			continue
		}
		file, err := m.describeConfigTarget(target)
		if err != nil {
			if skippableDiscoveredConfig(err) {
				continue
			}
			return nil, nil, false, err
		}
		files = append(files, file)
	}
	return files, template, hasAsset && !hasConfigOrScript, nil
}

func (mod universalConfigMod) configScope() string { return "universal:" + mod.id }

func (mod universalConfigMod) adapter(files []ConfigFile, template *configTemplate, hasAsset bool) ConfigurationAdapter {
	configured := len(files) > 0
	adapter := ConfigurationAdapter{
		ID: mod.id, Name: mod.name, WorkshopID: mod.workshopID, Available: true,
		Installed: true, Configured: configured, Enabled: mod.enabled,
		ReloadBehavior: "restart_required", Dependencies: []ConfigurationDependency{},
		Actions: []ConfigurationAction{}, Files: files, Status: ConfigurationStatusNotConfigured,
	}
	switch {
	case configured:
		adapter.Status = ConfigurationStatusReady
	case template != nil:
		adapter.Actions = []ConfigurationAction{{ID: ConfigurationActionInitialize, Available: true, RestartRequired: true}}
	case hasAsset:
		adapter.StatusDetail = pakConfigStatus
	}
	return adapter
}

func recordConfigRoots(claimed map[string]bool, targets []configTarget) {
	for _, target := range targets {
		if key, err := canonicalConfigPath(target.root); err == nil {
			claimed[key] = true
		}
	}
}

func (m Manager) listUniversalConfigurations(ctx context.Context, claimed map[string]bool) ([]ConfigurationAdapter, error) {
	mods, err := m.universalConfigMods(ctx)
	if err != nil {
		return nil, err
	}
	result := make([]ConfigurationAdapter, 0, len(mods))
	for _, mod := range mods {
		if mod.root != "" {
			key, ok := m.universalConfigRootKey(mod.root)
			if !ok || claimed[key] {
				continue
			}
		}
		files, template, assets, err := m.universalConfigFiles(mod)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		result = append(result, mod.adapter(files, template, assets))
	}
	return result, nil
}

func (m Manager) resolveUniversalConfigMod(ctx context.Context, id string) (universalConfigMod, error) {
	mods, err := m.universalConfigMods(ctx)
	if err != nil {
		return universalConfigMod{}, err
	}
	for _, mod := range mods {
		if mod.id != id {
			continue
		}
		if mod.root == "" {
			return mod, nil
		}
		key, ok := m.universalConfigRootKey(mod.root)
		if !ok {
			break
		}
		// Reject direct requests for an installation claimed by an overlay too,
		// including legacy installs identified through package metadata.
		claimed := make(map[string]bool)
		for _, definition := range adapterRegistry() {
			targets, err := definition.resolve(m, ctx)
			if err == nil {
				recordConfigRoots(claimed, targets)
			}
		}
		if !claimed[key] {
			return mod, nil
		}
		break
	}
	return universalConfigMod{}, configFailure("configuration_adapter_not_found", fs.ErrNotExist)
}

func (m Manager) resolveUniversalConfigTarget(ctx context.Context, id, fileID string) (configTarget, error) {
	mod, err := m.resolveUniversalConfigMod(ctx, id)
	if err != nil {
		return configTarget{}, err
	}
	files, _, _, err := m.universalConfigFiles(mod)
	if err != nil {
		return configTarget{}, err
	}
	if len(files) == 0 {
		return configTarget{}, configFailure("configuration_unavailable", fs.ErrNotExist)
	}
	for _, file := range files {
		if file.ID == fileID || fileID == "" && len(files) == 1 {
			return configTarget{scope: mod.configScope(), root: mod.root, path: filepath.Join(mod.root, file.Path), relative: file.Path}, nil
		}
	}
	return configTarget{}, configFailure("configuration_file_not_found", fs.ErrNotExist)
}

func (m Manager) initializeUniversalConfiguration(ctx context.Context, id string) (ConfigurationActionResult, error) {
	mod, err := m.resolveUniversalConfigMod(ctx, id)
	if err != nil {
		return ConfigurationActionResult{}, err
	}
	if mod.root == "" {
		return ConfigurationActionResult{}, configFailure("configuration_unavailable", fs.ErrNotExist)
	}
	// Serialize initialization for a package, even if it offers several templates.
	lock := configPathMutex(mod.root)
	lock.Lock()
	defer lock.Unlock()
	files, template, _, err := m.universalConfigFiles(mod)
	if err != nil {
		return ConfigurationActionResult{}, err
	}
	if len(files) != 0 {
		return ConfigurationActionResult{}, configFailure("configuration_already_initialized", fs.ErrExist)
	}
	if template == nil {
		return ConfigurationActionResult{}, configFailure("configuration_unavailable", fs.ErrNotExist)
	}

	content, info, err := m.secureReadTarget(template.source)
	if err != nil {
		return ConfigurationActionResult{}, err
	}
	extension := strings.ToLower(filepath.Ext(template.live.path))
	if err := validateTextContent(extension, content); err != nil {
		return ConfigurationActionResult{}, err
	}
	if extension == ".lua" && !safeLuaConfiguration(content) {
		return ConfigurationActionResult{}, configFailure("configuration_validation_failed", fmt.Errorf("Lua template must contain only literal configuration data"))
	}
	if err := m.validateLocalActionPath(filepath.Dir(template.live.path), false); err != nil {
		return ConfigurationActionResult{}, configFailure("unsafe_configuration_path", err)
	}
	target := template.live
	fileLock := configPathMutex(target.path)
	fileLock.Lock()
	defer fileLock.Unlock()
	file, err := os.OpenFile(target.path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, info.Mode().Perm())
	if errors.Is(err, fs.ErrExist) {
		return ConfigurationActionResult{}, configFailure("configuration_already_initialized", err)
	}
	if err != nil {
		return ConfigurationActionResult{}, configFailure("configuration_write_failed", err)
	}
	complete := false
	defer func() {
		if !complete {
			_ = os.Remove(target.path)
		}
	}()
	_, writeErr := file.Write(content)
	syncErr := file.Sync()
	closeErr := file.Close()
	if err := errors.Join(writeErr, syncErr, closeErr); err != nil {
		return ConfigurationActionResult{}, configFailure("configuration_write_failed", err)
	}
	document, err := m.readConfigTarget(target)
	if err != nil {
		return ConfigurationActionResult{}, err
	}
	if err := m.store.SetKV(ctx, "pending_restart", "true"); err != nil {
		return ConfigurationActionResult{}, configFailure("configuration_write_failed", err)
	}
	complete = true
	return ConfigurationActionResult{
		Adapter: mod.adapter([]ConfigFile{document.File}, nil, false), Document: &document,
		Changed: []string{target.relative}, RestartRequired: true,
	}, nil
}
