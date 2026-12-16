package paldefender

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestRESTGivePalEggsAndCustomPalEggs(t *testing.T) {
	manager, cleanup := testManager(t)
	defer cleanup()
	prepareGMRESTFixture(t, manager)
	setTestRESTToken(t, manager, "rest-secret")

	var received GivePalEggsRequest
	var templateSnapshot PalTemplate

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/pdapi/version" {
			_ = json.NewEncoder(w).Encode(map[string]any{"Version": map[string]any{"Version": "1.10.0"}})
			return
		}
		if r.Method != http.MethodPost || r.URL.Path != "/v1/pdapi/give/paleggs/steam_1" {
			t.Fatalf("unexpected request %s %s", r.Method, r.URL.Path)
		}
		if err := json.NewDecoder(r.Body).Decode(&received); err != nil {
			t.Fatal(err)
		}
		if len(received.PalEggs) > 0 && received.PalEggs[0].PalTemplate != "" {
			tpl, err := manager.ReadPalTemplate(received.PalEggs[0].PalTemplate)
			if err != nil {
				t.Fatalf("expected temporary egg PalTemplate on disk during REST call: %v", err)
			}
			templateSnapshot = tpl
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"Granted": map[string]any{"PalEggs": len(received.PalEggs)}})
	}))
	defer server.Close()
	manager.restBaseURL = server.URL

	if !slices.Contains(PanelRESTPermissions(), "REST.PalEggs.Give") {
		t.Fatal("PanelRESTPermissions missing REST.PalEggs.Give")
	}

	lv := 15
	quickResp, err := manager.RESTGivePalEggs(context.Background(), "steam_1", GivePalEggsRequest{
		PalEggs: []PalEggGrant{{EggID: "PalEgg_Fire_05", PalID: "Foxparks", Level: &lv}},
	})
	if err != nil || quickResp.Granted.PalEggs != 1 {
		t.Fatalf("RESTGivePalEggs = %+v, err=%v", quickResp, err)
	}
	if len(received.PalEggs) != 1 || received.PalEggs[0].EggID != "PalEgg_Fire_05" || received.PalEggs[0].PalID != "Foxparks" {
		t.Fatalf("unexpected quick egg payload: %+v", received)
	}

	customLv := 50
	customResp, err := manager.RESTGiveCustomPalEggs(context.Background(), "steam_1", GiveCustomPalEggsRequest{
		EggID: "PalEgg_Dragon_05",
		Count: 3,
		Template: PalTemplate{
			PalID:    "WorldTreeDragon",
			SkinID:   "WingGolem_Skin001",
			Level:    &customLv,
			Passives: []string{"PAL_ALLAttack_up3", "Legend"},
		},
	})
	if err != nil || customResp.Granted.PalEggs != 3 {
		t.Fatalf("RESTGiveCustomPalEggs = %+v, err=%v", customResp, err)
	}
	if templateSnapshot.PalID != "WorldTreeDragon" || len(templateSnapshot.Passives) != 2 {
		t.Fatalf("unexpected custom egg template snapshot: %+v", templateSnapshot)
	}
	remaining, err := manager.ListPalTemplates()
	if err != nil || len(remaining) != 0 {
		t.Fatalf("expected temporary egg template to be deleted, remaining=%+v, err=%v", remaining, err)
	}

	if _, err := manager.RESTGivePalEggs(context.Background(), "steam_1", GivePalEggsRequest{
		PalEggs: []PalEggGrant{{EggID: "PalEgg_Dark_01", PalID: "Anubis", PalTemplate: "test.json"}},
	}); err == nil {
		t.Fatal("expected error when both PalID and PalTemplate are specified")
	}
	tooMany := make([]PalEggGrant, 21)
	for i := range tooMany {
		tooMany[i] = PalEggGrant{EggID: "PalEgg_Normal_01", PalID: "SheepBall"}
	}
	if _, err := manager.RESTGivePalEggs(context.Background(), "steam_1", GivePalEggsRequest{PalEggs: tooMany}); err == nil {
		t.Fatal("expected error when PalEggs exceeds 20")
	}
}

func TestReadPalRulesParsesConfigDefaultAndOverrides(t *testing.T) {
	mgr, cleanup := testManager(t)
	defer cleanup()

	pdDir := mgr.cfg.PalDefenderDir()
	rulesDir := filepath.Join(pdDir, "Pals", "ImportRules")
	if err := os.MkdirAll(rulesDir, 0o755); err != nil {
		t.Fatal(err)
	}

	if err := os.WriteFile(filepath.Join(pdDir, "Config.json"), []byte(`{
		"palStatsDetectionEnabled": true,
		"doActionUponIllegalPalStats": "Kick",
		"palStatsMaxRank": 3
	}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(rulesDir, "Default.json"), []byte(`{
		"PalSelectionMode": "AllowAllExceptBanned",
		"BannedPalIDs": ["RAID_NightLady_Dark"],
		"DisallowedPassives": ["Legend"],
		"MaxLevel": 80,
		"MaxRank": 4
	}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(rulesDir, "ExampleDefault.json"), []byte(`{"MaxLevel": 10}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(rulesDir, "Anubis.json"), []byte(`{"MaxLevel": 65}`), 0o600); err != nil {
		t.Fatal(err)
	}

	report, err := mgr.ReadPalRules()
	if err != nil {
		t.Fatalf("ReadPalRules failed: %v", err)
	}
	if !report.Configured || report.SafeMaxLevel != 80 || report.AntiCheat.PalStatsMaxRank != 3 || report.AntiCheat.DoActionUponIllegalPalStats != "Kick" {
		t.Fatalf("unexpected anti-cheat report: %+v", report)
	}
	if report.DefaultRule == nil || len(report.DefaultRule.BannedPalIDs) != 1 || report.DefaultRule.BannedPalIDs[0] != "RAID_NightLady_Dark" {
		t.Fatalf("unexpected default rule: %+v", report.DefaultRule)
	}
	if _, leaked := report.PalOverrides["ExampleDefault"]; leaked {
		t.Fatal("ExampleDefault.json should be ignored")
	}
	anubisRule, ok := report.PalOverrides["Anubis"]
	if !ok || anubisRule.MaxLevel == nil || *anubisRule.MaxLevel != 65 {
		t.Fatalf("expected Anubis override MaxLevel=65, got %+v", report.PalOverrides)
	}
	if !slices.ContainsFunc(report.SourceFiles, func(s string) bool { return strings.Contains(s, "Default.json") }) {
		t.Fatalf("expected Default.json in SourceFiles, got %v", report.SourceFiles)
	}
}
