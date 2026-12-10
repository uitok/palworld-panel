package api

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"palpanel/internal/saveindex"
)

func TestSaveMigrationImportIgnoresLiveWorldOccupants(t *testing.T) {
	router, cleanup := newSaveMigrationAPITestRouter(t, true)
	defer cleanup()

	preview := requestMigrationJSON(t, router, http.MethodPost, "/api/save-migrations/preview", map[string]any{
		"source_id": "import-one",
		"mappings": []map[string]string{{
			"source_uid": "25527209-0000-0000-0000-000000000000",
			"steam_id":   "76561199049872899",
		}},
	}, http.StatusOK)
	if preview["ready"] != true || len(preview["conflicts"].([]any)) != 0 {
		t.Fatalf("import must ignore a UID in the soon-to-be-replaced world: %#v", preview)
	}
}

func TestSaveMigrationImportAllowsZeroMappingsWithoutMode(t *testing.T) {
	router, cleanup := newSaveMigrationAPITestRouter(t, false)
	defer cleanup()

	preview := requestMigrationJSON(t, router, http.MethodPost, "/api/save-migrations/preview", map[string]any{
		"source_id": "import-one",
		"mappings":  []any{},
	}, http.StatusOK)
	if preview["ready"] != true || preview["requires_manual_confirmation"] != false || len(preview["mappings"].([]any)) != 0 {
		t.Fatalf("zero-mapping deployment should be ready: %#v", preview)
	}
}

func TestSaveMigrationStartRejectsChangedTarget(t *testing.T) {
	router, cleanup := newSaveMigrationAPITestRouter(t, true)
	defer cleanup()

	request := map[string]any{"source_id": "import-one", "mappings": []any{}}
	preview := requestMigrationJSON(t, router, http.MethodPost, "/api/save-migrations/preview", request, http.StatusOK)
	targetID, _ := preview["target_id"].(string)
	if targetID == "" {
		t.Fatalf("preview must identify the approved target: %#v", preview)
	}
	importPath := preview["source"].(map[string]any)["path"].(string)
	worlds := filepath.Join(filepath.Dir(filepath.Dir(importPath)), "server", "Pal", "Saved", "SaveGames", "0")
	// Rename the current world so fallback resolution chooses a different ID.
	if err := os.Rename(filepath.Join(worlds, "server-world"), filepath.Join(worlds, "other-world")); err != nil {
		t.Fatal(err)
	}
	request["expected_target_id"] = targetID
	request["confirmation"] = "MIGRATE PLAYERS"
	rejected := requestMigrationRaw(t, router, http.MethodPost, "/api/save-migrations", request)
	if rejected.Code != http.StatusConflict || !strings.Contains(rejected.Body.String(), "migration_target_changed") {
		t.Fatalf("changed target should require a new preview: %d %s", rejected.Code, rejected.Body.String())
	}
}

func TestSaveMigrationSameWorldOccupants(t *testing.T) {
	const sourceUID = "25527209-0000-0000-0000-000000000000"
	const occupantUID = "f8f86740-0000-0000-0000-000000000000"
	source := []saveindex.Player{
		{PlayerUID: sourceUID, Nickname: "Main", Level: 51},
		{PlayerUID: occupantUID, Nickname: "Shell", Level: 1},
	}
	mappings := []saveMigrationMappingInput{{SourceUID: sourceUID, SteamID: "76561198452436974"}}
	for _, replace := range []bool{false, true} {
		preview := saveMigrationPreview{TargetMode: "nosteam"}
		err := buildSaveMigrationPlan(&preview, source, nil, mappings, replace)
		if err != nil || preview.Ready != replace || len(preview.Mappings) != 1 {
			t.Fatalf("replace=%v: preview=%#v, err=%v", replace, preview, err)
		}
		row := preview.Mappings[0]
		if !row.Replaceable || row.TargetUID != occupantUID || row.ConflictPlayerName != "Shell" || row.ConflictLevel == nil || *row.ConflictLevel != 1 {
			t.Fatalf("missing occupant details: %#v", row)
		}
	}
	preview := saveMigrationPreview{TargetMode: "nosteam"}
	err := buildSaveMigrationPlan(&preview, source[:1], map[string]bool{occupantUID: true}, mappings, false)
	if err != nil || preview.Ready || !preview.Mappings[0].Replaceable ||
		preview.Mappings[0].ConflictPlayerName != occupantUID || preview.Mappings[0].ConflictLevel != nil {
		t.Fatalf("missing conflict for unindexed player %s: %#v, %v", occupantUID, preview, err)
	}
}

func TestSaveMigrationCandidateSteamIDDiscovery(t *testing.T) {
	source := []saveindex.Player{
		{PlayerUID: migrationLocalHostUID, Nickname: "The Host", SteamID: "76561198452436974"},
		{PlayerUID: "aaaaaaaa-0000-0000-0000-000000000000", Nickname: " Renamed "},
		{PlayerUID: "bbbbbbbb-0000-0000-0000-000000000000", Nickname: " UNIQUE "},
		{PlayerUID: "cccccccc-0000-0000-0000-000000000000", Nickname: "Ambiguous"},
		{PlayerUID: "dddddddd-0000-0000-0000-000000000000", Nickname: "Duplicate"},
		{PlayerUID: "eeeeeeee-0000-0000-0000-000000000000", Nickname: "Duplicate"},
	}
	known := []saveindex.Player{
		{PlayerUID: source[1].PlayerUID, Nickname: "Previous", SteamID: "76561198000000001"},
		{Nickname: "Unique", SteamID: "76561198000000002"},
		{Nickname: "Ambiguous", SteamID: "76561198000000003"},
		{Nickname: "ambiguous", SteamID: "76561198000000004"},
		{Nickname: "Duplicate", SteamID: "76561198000000005"},
	}
	got := migrationCandidates(source, known)
	if len(got) != len(source) || !got[0].IsLocalHost || got[0].SteamIDSource != "direct" || got[0].SteamUID != "25527209-0000-0000-0000-000000000000" ||
		got[1].SteamIDSource != "uid_match" || got[1].SteamID != known[0].SteamID ||
		got[2].SteamIDSource != "nickname_match" || got[2].SteamID != known[1].SteamID ||
		got[3].SteamID != "" || got[4].SteamID != "" || got[5].SteamID != "" {
		t.Fatalf("unexpected candidate identities: %#v", got)
	}
}
