package pallocalize

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

type CatalogStats struct {
	Pals           int    `json:"pals"`
	Items          int    `json:"items"`
	Passives       int    `json:"passives"`
	Technologies   int    `json:"technologies"`
	Skills         int    `json:"skills"`
	Skins          int    `json:"skins"`
	OverlayActive  bool   `json:"overlay_active"`
	OverlayVersion string `json:"overlay_version,omitempty"`
}

type overlayManifest struct {
	Version string `json:"version"`
}

func Stats() CatalogStats {
	catalogMu.RLock()
	defer catalogMu.RUnlock()
	return CatalogStats{
		Pals:           len(names.palList),
		Items:          len(names.itemList),
		Passives:       len(names.passiveList),
		Technologies:   len(names.techList),
		Skills:         len(names.skillList),
		Skins:          len(names.skinList),
		OverlayActive:  overlayVersion != "",
		OverlayVersion: overlayVersion,
	}
}

func ResetOverlay() {
	base := loadCatalog()
	catalogMu.Lock()
	names = base
	overlayVersion = ""
	catalogMu.Unlock()
}

func LoadOverlay(dir string) error {
	dir = strings.TrimSpace(dir)
	if dir == "" {
		ResetOverlay()
		return nil
	}
	info, err := os.Stat(dir)
	if os.IsNotExist(err) {
		ResetOverlay()
		return nil
	}
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return fmt.Errorf("catalog overlay path is not a directory")
	}
	merged, version, err := buildCatalogWithOverlay(dir)
	if err != nil {
		return err
	}
	catalogMu.Lock()
	names = merged
	overlayVersion = version
	catalogMu.Unlock()
	return nil
}

func buildCatalogWithOverlay(dir string) (normalizedCatalog, string, error) {
	var base catalog
	if err := json.Unmarshal(catalogJSON, &base); err != nil {
		return normalizedCatalog{}, "", err
	}
	if base.Pals == nil {
		base.Pals = map[string]string{}
	}
	if base.Items == nil {
		base.Items = map[string]string{}
	}
	if base.ItemIcons == nil {
		base.ItemIcons = map[string]string{}
	}
	if base.Passives == nil {
		base.Passives = map[string]string{}
	}
	var over catalog
	if ok, err := readOptionalJSON(filepath.Join(dir, "catalog.zh-CN.json"), &over); err != nil {
		return normalizedCatalog{}, "", fmt.Errorf("catalog.zh-CN.json: %w", err)
	} else if ok {
		mergeStringMap(base.Pals, over.Pals)
		mergeStringMap(base.Items, over.Items)
		mergeStringMap(base.ItemIcons, over.ItemIcons)
		mergeStringMap(base.Passives, over.Passives)
	}

	var collabBase []collaborationItemEntry
	if err := json.Unmarshal(itemCollaborationsJSON, &collabBase); err != nil {
		return normalizedCatalog{}, "", err
	}
	var collabOver []collaborationItemEntry
	if ok, err := readOptionalJSON(filepath.Join(dir, "item-collaborations.zh-CN.json"), &collabOver); err != nil {
		return normalizedCatalog{}, "", fmt.Errorf("item-collaborations.zh-CN.json: %w", err)
	} else if ok {
		collabBase = append(collabBase, collabOver...)
	}

	var palMeta map[string]palMetaEntry
	if err := json.Unmarshal(palMetaJSON, &palMeta); err != nil {
		return normalizedCatalog{}, "", err
	}
	var palMetaOver map[string]palMetaEntry
	if ok, err := readOptionalJSON(filepath.Join(dir, "pals.meta.zh-CN.json"), &palMetaOver); err != nil {
		return normalizedCatalog{}, "", fmt.Errorf("pals.meta.zh-CN.json: %w", err)
	} else if ok {
		for k, v := range palMetaOver {
			palMeta[k] = v
		}
	}

	var passiveMeta map[string]passiveMetaEntry
	if err := json.Unmarshal(passiveMetaJSON, &passiveMeta); err != nil {
		return normalizedCatalog{}, "", err
	}
	var passiveMetaOver map[string]passiveMetaEntry
	if ok, err := readOptionalJSON(filepath.Join(dir, "passives.meta.zh-CN.json"), &passiveMetaOver); err != nil {
		return normalizedCatalog{}, "", fmt.Errorf("passives.meta.zh-CN.json: %w", err)
	} else if ok {
		for k, v := range passiveMetaOver {
			passiveMeta[k] = v
		}
	}

	var stdPals, advPals []PalEntry
	if err := json.Unmarshal(palCatalogJSON, &stdPals); err != nil {
		return normalizedCatalog{}, "", err
	}
	if err := json.Unmarshal(advancedPalCatalogJSON, &advPals); err != nil {
		return normalizedCatalog{}, "", err
	}
	var overStdPals, overAdvPals []PalEntry
	if ok, err := readOptionalJSON(filepath.Join(dir, "pals.zh-CN.json"), &overStdPals); err != nil {
		return normalizedCatalog{}, "", fmt.Errorf("pals.zh-CN.json: %w", err)
	} else if ok {
		stdPals = mergePalEntries(stdPals, overStdPals)
	}
	if ok, err := readOptionalJSON(filepath.Join(dir, "pals.advanced.zh-CN.json"), &overAdvPals); err != nil {
		return normalizedCatalog{}, "", fmt.Errorf("pals.advanced.zh-CN.json: %w", err)
	} else if ok {
		advPals = mergePalEntries(advPals, overAdvPals)
	}

	var techBase []TechnologyEntry
	if err := json.Unmarshal(technologyCatalogJSON, &techBase); err != nil {
		return normalizedCatalog{}, "", err
	}
	var techOver []TechnologyEntry
	if ok, err := readOptionalJSON(filepath.Join(dir, "technologies.zh-CN.json"), &techOver); err != nil {
		return normalizedCatalog{}, "", fmt.Errorf("technologies.zh-CN.json: %w", err)
	} else if ok {
		techBase = mergeTechnologyEntries(techBase, techOver)
	}

	var skillBase []SkillEntry
	if err := json.Unmarshal(skillCatalogJSON, &skillBase); err != nil {
		return normalizedCatalog{}, "", err
	}
	var skillOver []SkillEntry
	if ok, err := readOptionalJSON(filepath.Join(dir, "skills.zh-CN.json"), &skillOver); err != nil {
		return normalizedCatalog{}, "", fmt.Errorf("skills.zh-CN.json: %w", err)
	} else if ok {
		skillBase = mergeSkillEntries(skillBase, skillOver)
	}

	var skinBase []SkinEntry
	if err := json.Unmarshal(skinCatalogJSON, &skinBase); err != nil {
		return normalizedCatalog{}, "", err
	}
	var skinOver []SkinEntry
	if ok, err := readOptionalJSON(filepath.Join(dir, "skins.zh-CN.json"), &skinOver); err != nil {
		return normalizedCatalog{}, "", fmt.Errorf("skins.zh-CN.json: %w", err)
	} else if ok {
		skinBase = mergeSkinEntries(skinBase, skinOver)
	}

	var manifest overlayManifest
	_, _ = readOptionalJSON(filepath.Join(dir, "manifest.json"), &manifest)
	version := strings.TrimSpace(manifest.Version)
	if version == "" {
		version = "custom"
	}
	merged := assembleNormalizedCatalog(base, collabBase, palMeta, passiveMeta, stdPals, advPals, techBase, skillBase, skinBase)
	return merged, version, nil
}

func readOptionalJSON(path string, target any) (bool, error) {
	body, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if err := json.Unmarshal(body, target); err != nil {
		return false, err
	}
	return true, nil
}

func mergeStringMap(dst, src map[string]string) {
	for k, v := range src {
		k = strings.TrimSpace(k)
		v = strings.TrimSpace(v)
		if k != "" && v != "" {
			dst[k] = v
		}
	}
}

func mergePalEntries(base, overlay []PalEntry) []PalEntry {
	index := make(map[string]int, len(base))
	out := append([]PalEntry(nil), base...)
	for i, item := range out {
		index[normalize(item.ID)] = i
	}
	for _, item := range overlay {
		key := normalize(item.ID)
		if key == "" {
			continue
		}
		if pos, ok := index[key]; ok {
			out[pos] = item
		} else {
			index[key] = len(out)
			out = append(out, item)
		}
	}
	return out
}

func mergeTechnologyEntries(base, overlay []TechnologyEntry) []TechnologyEntry {
	index := make(map[string]int, len(base))
	out := append([]TechnologyEntry(nil), base...)
	for i, item := range out {
		index[normalize(item.ID)] = i
	}
	for _, item := range overlay {
		key := normalize(item.ID)
		if key == "" {
			continue
		}
		if pos, ok := index[key]; ok {
			out[pos] = item
		} else {
			index[key] = len(out)
			out = append(out, item)
		}
	}
	return out
}

func mergeSkillEntries(base, overlay []SkillEntry) []SkillEntry {
	index := make(map[string]int, len(base))
	out := append([]SkillEntry(nil), base...)
	for i, item := range out {
		index[normalize(strings.TrimPrefix(item.ID, "EPalWazaID::"))] = i
	}
	for _, item := range overlay {
		key := normalize(strings.TrimPrefix(item.ID, "EPalWazaID::"))
		if key == "" {
			continue
		}
		if pos, ok := index[key]; ok {
			out[pos] = item
		} else {
			index[key] = len(out)
			out = append(out, item)
		}
	}
	return out
}

func mergeSkinEntries(base, overlay []SkinEntry) []SkinEntry {
	index := make(map[string]int, len(base))
	out := append([]SkinEntry(nil), base...)
	for i, item := range out {
		index[normalize(item.ID)] = i
	}
	for _, item := range overlay {
		key := normalize(item.ID)
		if key == "" {
			continue
		}
		if pos, ok := index[key]; ok {
			out[pos] = item
		} else {
			index[key] = len(out)
			out = append(out, item)
		}
	}
	return out
}
