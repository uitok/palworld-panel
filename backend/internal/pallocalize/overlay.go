package pallocalize

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

type CatalogStats struct {
	Pals           int    `json:"pals"`
	Items          int    `json:"items"`
	Passives       int    `json:"passives"`
	Technologies   int    `json:"technologies"`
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
	hasOverlayCatalog, err := readOptionalJSON(filepath.Join(dir, "catalog.zh-CN.json"), &over)
	if err != nil {
		return normalizedCatalog{}, "", fmt.Errorf("catalog.zh-CN.json: %w", err)
	}
	if hasOverlayCatalog {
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
	collaborations := make(map[string]string, len(collabBase))
	for _, item := range collabBase {
		if key := normalize(item.ID); key != "" {
			collaborations[key] = strings.TrimSpace(item.Collaboration)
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
	return finalizeOverlayCatalog(dir, base, collaborations, stdPals, advPals)
}

func finalizeOverlayCatalog(dir string, source catalog, collaborations map[string]string, stdPals, advPals []PalEntry) (normalizedCatalog, string, error) {
	itemList := make([]ItemEntry, 0, len(source.Items))
	for id, name := range source.Items {
		id = strings.TrimSpace(id)
		name = strings.TrimSpace(name)
		if id != "" && name != "" {
			itemList = append(itemList, ItemEntry{
				ID: id, Name: name, Icon: strings.TrimSpace(source.ItemIcons[id]), Collaboration: collaborations[normalize(id)],
			})
		}
	}
	palList := append(normalizePalEntries(stdPals, "standard"), normalizePalEntries(advPals, "advanced")...)
	palNames := make(map[string]string, len(palList))
	for _, pal := range palList {
		palNames[pal.ID] = pal.Name
	}
	passiveList := make([]PassiveEntry, 0, len(source.Passives))
	for id, name := range source.Passives {
		id = strings.TrimSpace(id)
		name = strings.TrimSpace(name)
		if id != "" && name != "" {
			passiveList = append(passiveList, PassiveEntry{ID: id, Name: name})
		}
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
	techList := normalizeTechnologyEntries(techBase)
	sort.Slice(itemList, func(i, j int) bool { return strings.ToLower(itemList[i].ID) < strings.ToLower(itemList[j].ID) })
	sort.Slice(palList, func(i, j int) bool { return strings.ToLower(palList[i].ID) < strings.ToLower(palList[j].ID) })
	sort.Slice(passiveList, func(i, j int) bool { return strings.ToLower(passiveList[i].ID) < strings.ToLower(passiveList[j].ID) })

	var manifest overlayManifest
	_, _ = readOptionalJSON(filepath.Join(dir, "manifest.json"), &manifest)
	version := strings.TrimSpace(manifest.Version)
	if version == "" {
		version = "custom"
	}
	return normalizedCatalog{
		pals: normalizeKeys(palNames), breedingPals: normalizeKeys(source.Pals),
		items: normalizeKeys(source.Items), passives: normalizeKeys(source.Passives),
		itemList: itemList, palList: palList, passiveList: passiveList, techList: techList,
	}, version, nil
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
