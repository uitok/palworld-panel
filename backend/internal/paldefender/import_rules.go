package paldefender

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

type PalImportRule struct {
	Disabled                 *bool          `json:"Disabled,omitempty"`
	PalSelectionMode         string         `json:"PalSelectionMode,omitempty"`
	AllowedPalIDs            []string       `json:"AllowedPalIDs,omitempty"`
	BannedPalIDs             []string       `json:"BannedPalIDs,omitempty"`
	MaxValueLimitAction      string         `json:"MaxValueLimitAction,omitempty"`
	DisallowedPassivesAction string         `json:"DisallowedPassivesAction,omitempty"`
	DisallowedPassives       []string       `json:"DisallowedPassives,omitempty"`
	ConditionMode            string         `json:"ConditionMode,omitempty"`
	RequiredCaptureCount     *int           `json:"RequiredCaptureCount,omitempty"`
	BanIfPalIsImpossible     *bool          `json:"BanIfPalIsImpossible,omitempty"`
	AllowGenderNone          *bool          `json:"AllowGenderNone,omitempty"`
	MaxLevel                 *int           `json:"MaxLevel,omitempty"`
	MaxRank                  *int           `json:"MaxRank,omitempty"`
	PalSouls                 map[string]int `json:"PalSouls,omitempty"`
	IVs                      map[string]int `json:"IVs,omitempty"`
}

type PalAntiCheatRules struct {
	StatsDetectionEnabled       bool   `json:"pal_stats_detection_enabled"`
	DoActionUponIllegalPalStats string `json:"do_action_upon_illegal_pal_stats"`
	PalStatsMaxRank             int    `json:"pal_stats_max_rank"`
}

type PalRulesReport struct {
	Configured       bool                     `json:"configured"`
	SafeMaxLevel     int                      `json:"safe_max_level"`
	HardMaxLevel     int                      `json:"hard_max_level"`
	MaxPassives      int                      `json:"max_passives"`
	MaxActiveSkills  int                      `json:"max_active_skills"`
	MaxNormalGrant   int                      `json:"max_normal_grant"`
	MaxCustomGrant   int                      `json:"max_custom_grant"`
	MaxEggGrant      int                      `json:"max_egg_grant"`
	AntiCheat        PalAntiCheatRules        `json:"anti_cheat"`
	DefaultRule      *PalImportRule           `json:"default_rule,omitempty"`
	PalOverrides     map[string]PalImportRule `json:"pal_overrides,omitempty"`
	SourceFiles      []string                 `json:"source_files"`
	Warnings         []string                 `json:"warnings,omitempty"`
}

var ignoredImportRuleFiles = map[string]bool{
	"default.json":         true,
	"exampledefault.json":  true,
	"exampleoverride.json": true,
}

func (m Manager) ReadPalRules() (PalRulesReport, error) {
	report := PalRulesReport{
		Configured:      false,
		SafeMaxLevel:    80,
		HardMaxLevel:    255,
		MaxPassives:     4,
		MaxActiveSkills: 3,
		MaxNormalGrant:  maxPalGrants,
		MaxCustomGrant:  maxPalTemplateGrants,
		MaxEggGrant:     maxPalEggGrants,
		AntiCheat: PalAntiCheatRules{
			StatsDetectionEnabled:       true,
			DoActionUponIllegalPalStats: "",
			PalStatsMaxRank:             4,
		},
		SourceFiles: []string{},
	}

	configPath := filepath.Join(m.cfg.PalDefenderDir(), "Config.json")
	if err := m.cfg.ValidateManagedPath(configPath, false); err == nil {
		if raw, readErr := os.ReadFile(configPath); readErr == nil {
			var cfgMap map[string]any
			if jsonErr := json.Unmarshal(raw, &cfgMap); jsonErr == nil {
				report.Configured = true
				report.SourceFiles = append(report.SourceFiles, "Config.json")
				if v, ok := lookupCaseInsensitive(cfgMap, "palStatsDetectionEnabled"); ok {
					if b, ok := v.(bool); ok {
						report.AntiCheat.StatsDetectionEnabled = b
					}
				}
				if v, ok := lookupCaseInsensitive(cfgMap, "doActionUponIllegalPalStats"); ok {
					if s, ok := v.(string); ok {
						report.AntiCheat.DoActionUponIllegalPalStats = strings.TrimSpace(s)
					}
				}
				if v, ok := lookupCaseInsensitive(cfgMap, "palStatsMaxRank"); ok {
					if num, ok := asInt(v); ok && num >= 0 {
						report.AntiCheat.PalStatsMaxRank = num
					}
				}
			} else {
				report.Warnings = append(report.Warnings, "Failed to parse PalDefender Config.json: "+jsonErr.Error())
			}
		}
	}

	rulesDir := filepath.Join(m.cfg.PalDefenderDir(), "Pals", "ImportRules")
	if err := m.cfg.ValidateManagedPath(rulesDir, false); err != nil {
		return report, nil
	}
	entries, err := os.ReadDir(rulesDir)
	if os.IsNotExist(err) {
		return report, nil
	}
	if err != nil {
		return report, err
	}

	overrides := map[string]PalImportRule{}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || !strings.EqualFold(filepath.Ext(entry.Name()), ".json") {
			continue
		}
		names = append(names, entry.Name())
	}
	sort.Strings(names)

	for _, fileName := range names {
		fullPath := filepath.Join(rulesDir, fileName)
		if err := m.cfg.ValidateManagedPath(fullPath, false); err != nil {
			continue
		}
		info, err := os.Lstat(fullPath)
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		raw, err := os.ReadFile(fullPath)
		if err != nil {
			continue
		}
		lowerName := strings.ToLower(fileName)
		if lowerName == "exampledefault.json" || lowerName == "exampleoverride.json" {
			continue
		}
		var rule PalImportRule
		if err := json.Unmarshal(raw, &rule); err != nil {
			report.Warnings = append(report.Warnings, "Failed to parse ImportRules/"+fileName+": "+err.Error())
			continue
		}
		report.Configured = true
		report.SourceFiles = append(report.SourceFiles, "Pals/ImportRules/"+fileName)
		if lowerName == "default.json" {
			ruleCopy := rule
			report.DefaultRule = &ruleCopy
			continue
		}
		if ignoredImportRuleFiles[lowerName] {
			continue
		}
		palID := strings.TrimSpace(strings.TrimSuffix(fileName, filepath.Ext(fileName)))
		if palID != "" {
			overrides[palID] = rule
		}
	}
	if len(overrides) > 0 {
		report.PalOverrides = overrides
	}
	return report, nil
}

func lookupCaseInsensitive(source map[string]any, key string) (any, bool) {
	if val, ok := source[key]; ok {
		return val, true
	}
	target := strings.ToLower(key)
	for k, val := range source {
		if strings.ToLower(k) == target {
			return val, true
		}
	}
	return nil, false
}

func asInt(v any) (int, bool) {
	switch n := v.(type) {
	case float64:
		return int(n), true
	case int:
		return n, true
	case int64:
		return int(n), true
	default:
		return 0, false
	}
}
