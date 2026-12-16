package pallocalize

import (
	"os"
	"path/filepath"
	"testing"
)

func TestStage4SkillsAndSkinsCatalogs(t *testing.T) {
	skills := SearchSkills("", "", 5000)
	if len(skills) < 300 {
		t.Fatalf("expected >= 300 active skills, got %d", len(skills))
	}
	fireSkills := SearchSkills("", "Fire", 5000)
	if len(fireSkills) == 0 {
		t.Fatal("expected Fire active skills")
	}
	for _, sk := range fireSkills {
		if sk.Element != "Fire" {
			t.Fatalf("unexpected non-Fire skill in Fire filter: %+v", sk)
		}
	}
	if got := SkillName("EPalWazaID::RockLance"); got == "RockLance" || got == "" {
		t.Fatalf("SkillName(EPalWazaID::RockLance) = %q, expected localized Chinese name", got)
	}

	skins := SearchSkins("", 500)
	if len(skins) < 40 {
		t.Fatalf("expected >= 40 localized skins, got %d", len(skins))
	}
	v11Count := 0
	for _, skin := range skins {
		if skin.Version == "1.1" {
			v11Count++
		}
	}
	if v11Count != 22 {
		t.Fatalf("expected 22 v1.1 skins, got %d", v11Count)
	}

	merged := MergeLiveSkins([]string{"winggolem_skin001", "Anubis_Skin099"}, "", 500)
	var foundKnown, foundDynamic *SkinEntry
	for i := range merged {
		switch merged[i].ID {
		case "winggolem_skin001":
			foundKnown = &merged[i]
		case "Anubis_Skin099":
			foundDynamic = &merged[i]
		}
	}
	if foundKnown == nil || !foundKnown.LiveVerified || foundKnown.Name != "指挥官泰锋" {
		t.Fatalf("expected live-merged v1.1 Knocklem skin, got %#v", foundKnown)
	}
	if foundDynamic == nil || !foundDynamic.LiveVerified || foundDynamic.PalName != "阿努比斯" {
		t.Fatalf("expected inferred PalName for dynamic skin, got %#v", foundDynamic)
	}
}

func TestStage4PassiveAliasesMetadataAndV11Pals(t *testing.T) {
	aliasQueries := map[string]string{
		"不动王之心": "PAL_Sanity_Down_3",
		"保姆":    "MutationPal_Babysitter",
		"特异体质":  "MutationPal_Mutant",
		"重甲":    "MutationPal_ExplosionResist",
		"湖之主":   "Nushi",
		"破浪王者":  "SwimSpeed_up_3",
	}
	for query, wantID := range aliasQueries {
		matches := SearchPassives(query, 20)
		found := false
		for _, item := range matches {
			if item.ID == wantID {
				found = true
				if item.Tier == "" || item.Category == "" {
					t.Errorf("passive %s missing tier/category metadata: %+v", wantID, item)
				}
			}
		}
		if !found {
			t.Errorf("SearchPassives(%q) did not find %s; got %#v", query, wantID, matches)
		}
	}

	astralymMatches := SearchPalsWithOptions("WorldTreeDragon", 10, true)
	var baseAstralym *PalEntry
	for i := range astralymMatches {
		if astralymMatches[i].ID == "WorldTreeDragon" {
			baseAstralym = &astralymMatches[i]
			break
		}
	}
	if baseAstralym == nil || baseAstralym.Name != "枯星龙" || baseAstralym.Version != "1.1" || baseAstralym.Variant != "normal" {
		t.Fatalf("expected v1.1 Astralym (枯星龙), got %#v", astralymMatches)
	}
	towerBoss := SearchPalsWithOptions("GYM_LilyQueen_2", 10, true)
	if len(towerBoss) != 1 || towerBoss[0].Variant != "tower" {
		t.Fatalf("expected GYM_LilyQueen_2 tower variant, got %#v", towerBoss)
	}
}

func TestStage4OverlayHotReloadsSkillsAndSkins(t *testing.T) {
	defer ResetOverlay()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "manifest.json"), []byte(`{"version":"1.1.0-test"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "skills.zh-CN.json"), []byte(`[{"id":"Unique_WorldTree_Starburst","name":"星陨爆裂","element":"Dragon","power":220}]`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "skins.zh-CN.json"), []byte(`[{"id":"WorldTreeDragon_Skin001","name":"星穹枯星龙","pal_id":"WorldTreeDragon","version":"1.1"}]`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := LoadOverlay(dir); err != nil {
		t.Fatalf("LoadOverlay failed: %v", err)
	}
	if skills := SearchSkills("星陨爆裂", "Dragon", 10); len(skills) != 1 || skills[0].ID != "Unique_WorldTree_Starburst" {
		t.Fatalf("overlay skill not loaded: %#v", skills)
	}
	if skins := SearchSkins("星穹枯星龙", 10); len(skins) != 1 || skins[0].PalName != "枯星龙" {
		t.Fatalf("overlay skin not loaded: %#v", skins)
	}
	stats := Stats()
	if !stats.OverlayActive || stats.Skills == 0 || stats.Skins == 0 {
		t.Fatalf("unexpected overlay stats: %+v", stats)
	}
}
