package pallocalize

import (
	_ "embed"
	"encoding/json"
	"sort"
	"strings"
	"sync"
)

//go:embed catalog.zh-CN.json
var catalogJSON []byte

//go:embed technologies.zh-CN.json
var technologyCatalogJSON []byte

//go:embed pals.palcalc-v26.zh-CN.json
var palCatalogJSON []byte

//go:embed pals.advanced.zh-CN.json
var advancedPalCatalogJSON []byte

//go:embed pals.meta.zh-CN.json
var palMetaJSON []byte

//go:embed passives.meta.zh-CN.json
var passiveMetaJSON []byte

//go:embed skills.zh-CN.json
var skillCatalogJSON []byte

//go:embed skins.zh-CN.json
var skinCatalogJSON []byte

//go:embed item-collaborations.zh-CN.json
var itemCollaborationsJSON []byte

type catalog struct {
	Pals      map[string]string `json:"pals"`
	Items     map[string]string `json:"items"`
	ItemIcons map[string]string `json:"item_icons"`
	Passives  map[string]string `json:"passives"`
}

type normalizedCatalog struct {
	pals         map[string]string
	breedingPals map[string]string
	items        map[string]string
	passives     map[string]string
	skills       map[string]string
	skins        map[string]string
	itemList     []ItemEntry
	palList      []PalEntry
	passiveList  []PassiveEntry
	techList     []TechnologyEntry
	skillList    []SkillEntry
	skinList     []SkinEntry
}

type ItemEntry struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Icon          string `json:"icon,omitempty"`
	Collaboration string `json:"collaboration,omitempty"`
}

type collaborationItemEntry struct {
	ID            string `json:"id"`
	Collaboration string `json:"collaboration"`
}

type palMetaEntry struct {
	EnName             string         `json:"en_name,omitempty"`
	MaxWorkSuitability map[string]int `json:"max_work_suitability,omitempty"`
}

type passiveMetaEntry struct {
	EnName      string   `json:"en_name,omitempty"`
	Aliases     []string `json:"aliases,omitempty"`
	Rank        int      `json:"rank,omitempty"`
	Tier        string   `json:"tier,omitempty"`
	Category    string   `json:"category,omitempty"`
	Description string   `json:"description,omitempty"`
}

type PalEntry struct {
	ID                 string         `json:"id"`
	Name               string         `json:"name"`
	EnName             string         `json:"en_name,omitempty"`
	Kind               string         `json:"kind"`
	Variant            string         `json:"variant,omitempty"`
	Version            string         `json:"version,omitempty"`
	IconURL            string         `json:"icon_url"`
	MaxWorkSuitability map[string]int `json:"max_work_suitability,omitempty"`
}

type PassiveEntry struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	EnName      string   `json:"en_name,omitempty"`
	Aliases     []string `json:"aliases,omitempty"`
	Rank        int      `json:"rank,omitempty"`
	Tier        string   `json:"tier,omitempty"`
	Category    string   `json:"category,omitempty"`
	Description string   `json:"description,omitempty"`
}

type TechnologyEntry struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Level    int    `json:"level"`
	Category string `json:"category"`
	Boss     bool   `json:"boss"`
	IconURL  string `json:"icon_url,omitempty"`
}

type SkillEntry struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	EnName       string `json:"en_name,omitempty"`
	Element      string `json:"element"`
	Power        int    `json:"power"`
	CoolTime     int    `json:"cool_time,omitempty"`
	ExclusivePal string `json:"exclusive_pal,omitempty"`
}

type SkinEntry struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	EnName       string `json:"en_name,omitempty"`
	PalID        string `json:"pal_id,omitempty"`
	PalName      string `json:"pal_name,omitempty"`
	Version      string `json:"version,omitempty"`
	IconURL      string `json:"icon_url,omitempty"`
	LiveVerified bool   `json:"live_verified,omitempty"`
}

var subspeciesSuffixes = []string{
	"_fire", "_water", "_ice", "_dark", "_electric", "_thunder",
	"_ground", "_earth", "_grass", "_leaf", "_flower", "_neutral", "_dragon",
}

var (
	catalogMu      sync.RWMutex
	names          = loadCatalog()
	overlayVersion string
)

func currentCatalog() normalizedCatalog {
	catalogMu.RLock()
	defer catalogMu.RUnlock()
	return names
}

func loadCatalog() normalizedCatalog {
	var source catalog
	if err := json.Unmarshal(catalogJSON, &source); err != nil {
		panic("decode embedded Palworld localization catalog: " + err.Error())
	}
	var collaborationItems []collaborationItemEntry
	if err := json.Unmarshal(itemCollaborationsJSON, &collaborationItems); err != nil {
		panic("decode embedded Palworld collaboration catalog: " + err.Error())
	}
	var palMeta map[string]palMetaEntry
	if err := json.Unmarshal(palMetaJSON, &palMeta); err != nil {
		panic("decode embedded Palworld Pal metadata: " + err.Error())
	}
	var passiveMeta map[string]passiveMetaEntry
	if err := json.Unmarshal(passiveMetaJSON, &passiveMeta); err != nil {
		panic("decode embedded Palworld passive metadata: " + err.Error())
	}
	var stdPals, advPals []PalEntry
	if err := json.Unmarshal(palCatalogJSON, &stdPals); err != nil {
		panic("decode embedded PalCalc Pal catalog: " + err.Error())
	}
	if err := json.Unmarshal(advancedPalCatalogJSON, &advPals); err != nil {
		panic("decode embedded advanced Pal catalog: " + err.Error())
	}
	var techList []TechnologyEntry
	if err := json.Unmarshal(technologyCatalogJSON, &techList); err != nil {
		panic("decode embedded Palworld technology catalog: " + err.Error())
	}
	var skillList []SkillEntry
	if err := json.Unmarshal(skillCatalogJSON, &skillList); err != nil {
		panic("decode embedded Palworld active skill catalog: " + err.Error())
	}
	var skinList []SkinEntry
	if err := json.Unmarshal(skinCatalogJSON, &skinList); err != nil {
		panic("decode embedded Palworld skin catalog: " + err.Error())
	}
	return assembleNormalizedCatalog(source, collaborationItems, palMeta, passiveMeta, stdPals, advPals, techList, skillList, skinList)
}

func assembleNormalizedCatalog(
	source catalog,
	collaborationItems []collaborationItemEntry,
	palMeta map[string]palMetaEntry,
	passiveMeta map[string]passiveMetaEntry,
	stdPals, advPals []PalEntry,
	techBase []TechnologyEntry,
	skillBase []SkillEntry,
	skinBase []SkinEntry,
) normalizedCatalog {
	collaborations := make(map[string]string, len(collaborationItems))
	for _, item := range collaborationItems {
		if key := normalize(item.ID); key != "" {
			collaborations[key] = strings.TrimSpace(item.Collaboration)
		}
	}
	normPalMeta := make(map[string]palMetaEntry, len(palMeta))
	for id, meta := range palMeta {
		normPalMeta[normalize(id)] = meta
	}
	normPassiveMeta := make(map[string]passiveMetaEntry, len(passiveMeta))
	for id, meta := range passiveMeta {
		normPassiveMeta[normalize(id)] = meta
	}

	itemList := make([]ItemEntry, 0, len(source.Items))
	for id, name := range source.Items {
		id = strings.TrimSpace(id)
		name = strings.TrimSpace(name)
		if id != "" && name != "" {
			itemList = append(itemList, ItemEntry{
				ID:            id,
				Name:          name,
				Icon:          strings.TrimSpace(source.ItemIcons[id]),
				Collaboration: collaborations[normalize(id)],
			})
		}
	}

	palList := append(
		normalizePalEntriesWithMeta(stdPals, "standard", normPalMeta),
		normalizePalEntriesWithMeta(advPals, "advanced", normPalMeta)...,
	)
	palNames := make(map[string]string, len(palList))
	for _, pal := range palList {
		palNames[pal.ID] = pal.Name
	}

	passiveList := make([]PassiveEntry, 0, len(source.Passives))
	for id, name := range source.Passives {
		id = strings.TrimSpace(id)
		name = strings.TrimSpace(name)
		if id == "" || name == "" {
			continue
		}
		meta := normPassiveMeta[normalize(id)]
		passiveList = append(passiveList, PassiveEntry{
			ID:          id,
			Name:        name,
			EnName:      strings.TrimSpace(meta.EnName),
			Aliases:     append([]string(nil), meta.Aliases...),
			Rank:        meta.Rank,
			Tier:        strings.TrimSpace(meta.Tier),
			Category:    strings.TrimSpace(meta.Category),
			Description: strings.TrimSpace(meta.Description),
		})
	}

	techList := normalizeTechnologyEntries(techBase)
	skillList := normalizeSkillEntries(skillBase)
	normPalNames := normalizeKeys(palNames)
	skinList := normalizeSkinEntries(skinBase, normPalNames)

	skillNames := make(map[string]string, len(skillList))
	for _, sk := range skillList {
		skillNames[sk.ID] = sk.Name
	}
	skinNames := make(map[string]string, len(skinList))
	for _, skin := range skinList {
		skinNames[skin.ID] = skin.Name
	}

	sort.Slice(itemList, func(i, j int) bool { return strings.ToLower(itemList[i].ID) < strings.ToLower(itemList[j].ID) })
	sort.Slice(palList, func(i, j int) bool { return strings.ToLower(palList[i].ID) < strings.ToLower(palList[j].ID) })
	sort.Slice(passiveList, func(i, j int) bool { return strings.ToLower(passiveList[i].ID) < strings.ToLower(passiveList[j].ID) })

	return normalizedCatalog{
		pals:         normPalNames,
		breedingPals: normalizeKeys(source.Pals),
		items:        normalizeKeys(source.Items),
		passives:     normalizeKeys(source.Passives),
		skills:       normalizeKeys(skillNames),
		skins:        normalizeKeys(skinNames),
		itemList:     itemList,
		palList:      palList,
		passiveList:  passiveList,
		techList:     techList,
		skillList:    skillList,
		skinList:     skinList,
	}
}

func inferPalVariant(id, explicit string) string {
	explicit = strings.TrimSpace(strings.ToLower(explicit))
	if explicit != "" {
		return explicit
	}
	lower := strings.ToLower(strings.TrimSpace(id))
	switch {
	case strings.Contains(lower, "yakushimaboss"):
		return "collab"
	case strings.HasPrefix(lower, "gym_"):
		return "tower"
	case strings.HasPrefix(lower, "predator_"):
		return "predator"
	case strings.HasPrefix(lower, "raid_") || strings.HasPrefix(lower, "extreme_"):
		return "raid"
	case strings.HasPrefix(lower, "boss_"):
		return "alpha"
	case strings.HasPrefix(lower, "human_"):
		return "human"
	}
	for _, suffix := range subspeciesSuffixes {
		if strings.HasSuffix(lower, suffix) {
			return "subspecies"
		}
	}
	return "normal"
}

func normalizePalEntries(entries []PalEntry, kind string) []PalEntry {
	return normalizePalEntriesWithMeta(entries, kind, nil)
}

func normalizePalEntriesWithMeta(entries []PalEntry, kind string, metaMap map[string]palMetaEntry) []PalEntry {
	out := make([]PalEntry, 0, len(entries))
	seen := map[string]bool{}
	for _, entry := range entries {
		entry.ID = strings.TrimSpace(entry.ID)
		entry.Name = strings.TrimSpace(entry.Name)
		entry.EnName = strings.TrimSpace(entry.EnName)
		entry.Version = strings.TrimSpace(entry.Version)
		entry.Kind = kind
		key := normalize(entry.ID)
		if key == "" || entry.Name == "" || seen[key] {
			continue
		}
		seen[key] = true
		if meta, ok := metaMap[key]; ok {
			if entry.EnName == "" {
				entry.EnName = strings.TrimSpace(meta.EnName)
			}
			if len(entry.MaxWorkSuitability) == 0 && len(meta.MaxWorkSuitability) > 0 {
				wsCopy := make(map[string]int, len(meta.MaxWorkSuitability))
				for k, v := range meta.MaxWorkSuitability {
					wsCopy[k] = v
				}
				entry.MaxWorkSuitability = wsCopy
			}
		}
		entry.Variant = inferPalVariant(entry.ID, entry.Variant)
		entry.IconURL = "/assets/pals/" + key + ".png"
		out = append(out, entry)
	}
	return out
}

func normalizeTechnologyEntries(entries []TechnologyEntry) []TechnologyEntry {
	out := make([]TechnologyEntry, 0, len(entries))
	seen := map[string]bool{}
	for _, entry := range entries {
		entry.ID = strings.TrimSpace(entry.ID)
		entry.Name = strings.TrimSpace(entry.Name)
		entry.Category = strings.TrimSpace(entry.Category)
		entry.IconURL = strings.TrimSpace(entry.IconURL)
		key := normalize(entry.ID)
		if entry.ID == "" || entry.Name == "" || entry.Level < 0 || seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, entry)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Level != out[j].Level {
			return out[i].Level < out[j].Level
		}
		return strings.ToLower(out[i].ID) < strings.ToLower(out[j].ID)
	})
	return out
}

func normalizeSkillEntries(entries []SkillEntry) []SkillEntry {
	out := make([]SkillEntry, 0, len(entries))
	seen := map[string]bool{}
	for _, entry := range entries {
		entry.ID = strings.TrimSpace(strings.TrimPrefix(entry.ID, "EPalWazaID::"))
		entry.Name = strings.TrimSpace(entry.Name)
		entry.EnName = strings.TrimSpace(entry.EnName)
		entry.Element = strings.TrimSpace(entry.Element)
		if strings.EqualFold(entry.Element, "Leaf") {
			entry.Element = "Grass"
		}
		if entry.Element == "" {
			entry.Element = "Normal"
		}
		entry.ExclusivePal = strings.TrimSpace(entry.ExclusivePal)
		key := normalize(entry.ID)
		if key == "" || entry.Name == "" || seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, entry)
	}
	sort.Slice(out, func(i, j int) bool {
		return strings.ToLower(out[i].ID) < strings.ToLower(out[j].ID)
	})
	return out
}

func normalizeSkinEntries(entries []SkinEntry, palNames map[string]string) []SkinEntry {
	out := make([]SkinEntry, 0, len(entries))
	seen := map[string]bool{}
	for _, entry := range entries {
		entry.ID = strings.TrimSpace(entry.ID)
		entry.Name = strings.TrimSpace(entry.Name)
		entry.EnName = strings.TrimSpace(entry.EnName)
		entry.PalID = strings.TrimSpace(entry.PalID)
		entry.PalName = strings.TrimSpace(entry.PalName)
		entry.Version = strings.TrimSpace(entry.Version)
		entry.IconURL = strings.TrimSpace(entry.IconURL)
		key := normalize(entry.ID)
		if key == "" || entry.Name == "" || seen[key] {
			continue
		}
		seen[key] = true
		if entry.PalID == "" {
			entry.PalID = inferPalIDFromSkinID(entry.ID)
		}
		if entry.PalName == "" && entry.PalID != "" {
			if zh := palNames[normalize(entry.PalID)]; zh != "" {
				entry.PalName = zh
			}
		}
		if entry.IconURL == "" && entry.PalID != "" {
			entry.IconURL = "/assets/pals/" + normalize(entry.PalID) + ".png"
		}
		out = append(out, entry)
	}
	sort.Slice(out, func(i, j int) bool {
		if (out[i].Version == "1.1") != (out[j].Version == "1.1") {
			return out[i].Version == "1.1"
		}
		return strings.ToLower(out[i].ID) < strings.ToLower(out[j].ID)
	})
	return out
}

func inferPalIDFromSkinID(skinID string) string {
	lower := strings.ToLower(strings.TrimSpace(skinID))
	idx := strings.Index(lower, "_skin")
	if idx <= 0 {
		return ""
	}
	return strings.TrimSpace(skinID[:idx])
}

func normalizeKeys(source map[string]string) map[string]string {
	out := make(map[string]string, len(source))
	for key, value := range source {
		key = normalize(key)
		value = strings.TrimSpace(value)
		if key != "" && value != "" {
			out[key] = value
		}
	}
	return out
}

func lookup(values map[string]string, id string) string {
	id = strings.TrimSpace(id)
	if id == "" {
		return ""
	}
	if translated := values[normalize(id)]; translated != "" {
		return translated
	}
	return id
}

func normalize(value string) string {
	return strings.ToLower(strings.TrimSpace(value))
}

func PalName(characterID string) string {
	return lookup(currentCatalog().pals, characterID)
}

func BreedingPalName(characterID string) string {
	return lookup(currentCatalog().breedingPals, characterID)
}

func ItemName(itemID string) string {
	return lookup(currentCatalog().items, itemID)
}

func PassiveName(passiveID string) string {
	return lookup(currentCatalog().passives, passiveID)
}

func SkillName(skillID string) string {
	cleaned := strings.TrimPrefix(strings.TrimSpace(skillID), "EPalWazaID::")
	return lookup(currentCatalog().skills, cleaned)
}

func SkinName(skinID string) string {
	return lookup(currentCatalog().skins, skinID)
}

func SearchItems(query string, limit int) []ItemEntry {
	if limit <= 0 {
		limit = 100
	}
	if limit > 5000 {
		limit = 5000
	}
	query = normalize(query)
	cat := currentCatalog()
	results := make([]ItemEntry, 0, min(limit, len(cat.itemList)))
	for _, item := range cat.itemList {
		if query != "" && !strings.Contains(normalize(item.ID), query) && !strings.Contains(normalize(item.Name), query) {
			continue
		}
		results = append(results, item)
		if len(results) == limit {
			break
		}
	}
	return results
}

func SearchPals(query string, limit int) []PalEntry {
	return SearchPalsWithOptions(query, limit, false)
}

func SearchPalsWithOptions(query string, limit int, includeAdvanced bool) []PalEntry {
	limit = normalizeSearchLimit(limit)
	query = normalize(query)
	cat := currentCatalog()
	results := make([]PalEntry, 0, min(limit, len(cat.palList)))
	for _, pal := range cat.palList {
		if pal.Kind == "advanced" && !includeAdvanced {
			continue
		}
		if query != "" &&
			!strings.Contains(normalize(pal.ID), query) &&
			!strings.Contains(normalize(pal.Name), query) &&
			!strings.Contains(normalize(pal.EnName), query) {
			continue
		}
		results = append(results, pal)
		if len(results) == limit {
			break
		}
	}
	return results
}

func SearchPassives(query string, limit int) []PassiveEntry {
	limit = normalizeSearchLimit(limit)
	query = normalize(query)
	cat := currentCatalog()
	results := make([]PassiveEntry, 0, min(limit, len(cat.passiveList)))
	for _, passive := range cat.passiveList {
		if query != "" && !matchesPassiveQuery(passive, query) {
			continue
		}
		results = append(results, passive)
		if len(results) == limit {
			break
		}
	}
	return results
}

func matchesPassiveQuery(passive PassiveEntry, query string) bool {
	if strings.Contains(normalize(passive.ID), query) ||
		strings.Contains(normalize(passive.Name), query) ||
		strings.Contains(normalize(passive.EnName), query) ||
		strings.Contains(normalize(passive.Description), query) {
		return true
	}
	for _, alias := range passive.Aliases {
		if strings.Contains(normalize(alias), query) {
			return true
		}
	}
	return false
}

func SearchTechnologies(query string, limit int) []TechnologyEntry {
	limit = normalizeSearchLimit(limit)
	query = normalize(query)
	cat := currentCatalog()
	results := make([]TechnologyEntry, 0, min(limit, len(cat.techList)))
	for _, technology := range cat.techList {
		if query != "" &&
			!strings.Contains(normalize(technology.ID), query) &&
			!strings.Contains(normalize(technology.Name), query) &&
			!strings.Contains(normalize(technology.Category), query) {
			continue
		}
		results = append(results, technology)
		if len(results) == limit {
			break
		}
	}
	return results
}

func SearchSkills(query, element string, limit int) []SkillEntry {
	limit = normalizeSearchLimit(limit)
	query = normalize(query)
	element = normalize(element)
	if element == "leaf" {
		element = "grass"
	}
	cat := currentCatalog()
	results := make([]SkillEntry, 0, min(limit, len(cat.skillList)))
	for _, skill := range cat.skillList {
		if element != "" && element != "all" && normalize(skill.Element) != element {
			continue
		}
		if query != "" &&
			!strings.Contains(normalize(skill.ID), query) &&
			!strings.Contains(normalize(skill.Name), query) &&
			!strings.Contains(normalize(skill.EnName), query) &&
			!strings.Contains(normalize(skill.ExclusivePal), query) {
			continue
		}
		results = append(results, skill)
		if len(results) == limit {
			break
		}
	}
	return results
}

func SearchSkins(query string, limit int) []SkinEntry {
	return MergeLiveSkins(nil, query, limit)
}

// MergeLiveSkins merges runtime /getskinids entries with the localized skin catalog.
// Live RCON skin IDs take precedence for exact ID casing and mark LiveVerified=true;
// unknown runtime skin IDs automatically infer their associated Pal Chinese name.
func MergeLiveSkins(liveIDs []string, query string, limit int) []SkinEntry {
	limit = normalizeSearchLimit(limit)
	query = normalize(query)
	cat := currentCatalog()

	byKey := make(map[string]SkinEntry, len(cat.skinList)+len(liveIDs))
	ordered := make([]SkinEntry, 0, len(cat.skinList)+len(liveIDs))
	for _, skin := range cat.skinList {
		key := normalize(skin.ID)
		byKey[key] = skin
	}

	seenLive := map[string]bool{}
	for _, rawID := range liveIDs {
		id := strings.TrimSpace(rawID)
		key := normalize(id)
		if key == "" || seenLive[key] {
			continue
		}
		seenLive[key] = true
		if known, ok := byKey[key]; ok {
			known.ID = id
			known.LiveVerified = true
			byKey[key] = known
			ordered = append(ordered, known)
			continue
		}
		palID := inferPalIDFromSkinID(id)
		palName := ""
		iconURL := ""
		if palID != "" {
			if zh := cat.pals[normalize(palID)]; zh != "" {
				palName = zh
			} else if zh := cat.breedingPals[normalize(palID)]; zh != "" {
				palName = zh
			}
			iconURL = "/assets/pals/" + normalize(palID) + ".png"
		}
		name := id
		if palName != "" {
			name = palName + " 装扮 (" + id + ")"
		}
		dynamicSkin := SkinEntry{
			ID:           id,
			Name:         name,
			PalID:        palID,
			PalName:      palName,
			IconURL:      iconURL,
			LiveVerified: true,
		}
		byKey[key] = dynamicSkin
		ordered = append(ordered, dynamicSkin)
	}

	for _, skin := range cat.skinList {
		key := normalize(skin.ID)
		if !seenLive[key] {
			ordered = append(ordered, skin)
		}
	}

	results := make([]SkinEntry, 0, min(limit, len(ordered)))
	for _, skin := range ordered {
		if query != "" &&
			!strings.Contains(normalize(skin.ID), query) &&
			!strings.Contains(normalize(skin.Name), query) &&
			!strings.Contains(normalize(skin.EnName), query) &&
			!strings.Contains(normalize(skin.PalID), query) &&
			!strings.Contains(normalize(skin.PalName), query) {
			continue
		}
		results = append(results, skin)
		if len(results) == limit {
			break
		}
	}
	return results
}

func normalizeSearchLimit(limit int) int {
	if limit <= 0 {
		return 100
	}
	if limit > 5000 {
		return 5000
	}
	return limit
}

func GuildName(name string) string {
	trimmed := strings.TrimSpace(name)
	switch normalize(trimmed) {
	case "unnamed guild":
		return "未命名公会"
	case "":
		return ""
	default:
		return trimmed
	}
}

func BaseName(name string) string {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return ""
	}
	if strings.HasPrefix(trimmed, "新規生成拠点テンプレート名") {
		return "未命名据点"
	}
	if strings.HasPrefix(trimmed, "Base ") {
		return "据点 " + strings.TrimSpace(strings.TrimPrefix(trimmed, "Base "))
	}
	return trimmed
}

func MapObjectName(objectID string) string {
	trimmed := strings.TrimSpace(objectID)
	if trimmed == "" {
		return ""
	}
	if strings.HasPrefix(strings.ToLower(trimmed), "damagablerock") {
		return "可采集岩石"
	}
	switch normalize(trimmed) {
	case "palboxv2":
		return "帕鲁终端"
	case "workbench":
		return "原始作业台"
	case "treasurebox":
		return "宝箱"
	case "treasurebox_requiredlonghold":
		return "宝箱（需长按）"
	case "commondropitem3d":
		return "掉落物品"
	default:
		return trimmed
	}
}
