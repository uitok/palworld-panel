package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"palpanel/internal/paldefender"
)

func TestPalDefenderStage4EggsCatalogsAndRulesRoutes(t *testing.T) {
	var expectedToken string
	var lastEggReq paldefender.GivePalEggsRequest

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+expectedToken || expectedToken == "" {
			t.Fatalf("unexpected Authorization header")
		}
		switch r.URL.Path {
		case "/v1/pdapi/version":
			_ = json.NewEncoder(w).Encode(map[string]any{"Version": map[string]any{"Version": "1.10.0"}})
		case "/v1/pdapi/give/paleggs/steam_1":
			if err := json.NewDecoder(r.Body).Decode(&lastEggReq); err != nil {
				t.Fatal(err)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"Granted": map[string]any{"PalEggs": len(lastEggReq.PalEggs)}})
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()

	router, manager, cfg, _, cleanup := newPalDefenderGMTestRouter(t, RoleOperator, upstream.URL)
	defer cleanup()
	token, err := manager.CreateRESTToken(t.Context(), "Stage4Test", []string{"REST.*"})
	if err != nil {
		t.Fatal(err)
	}
	expectedToken = token.Token

	rulesDir := filepath.Join(cfg.PalDefenderDir(), "Pals", "ImportRules")
	if err := os.MkdirAll(rulesDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(rulesDir, "Default.json"), []byte(`{"BannedPalIDs":["BOSS_WorldTreeDragon"],"MaxLevel":80}`), 0o600); err != nil {
		t.Fatal(err)
	}

	call := func(method, path, body, idem string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Idempotency-Key", idem)
		}
		authorizeTestRequest(req)
		router.ServeHTTP(rec, req)
		return rec
	}

	// 1. GET /catalog/skills
	if rec := call(http.MethodGet, "/api/security/paldefender/gm/catalog/skills?element=Fire&limit=10", "", ""); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"element":"Fire"`) {
		t.Fatalf("GET /catalog/skills = %d %s", rec.Code, rec.Body.String())
	}

	// 2. GET /catalog/skins (offline RCON fallback still returns 200 with v1.1 localized skins)
	if rec := call(http.MethodGet, "/api/security/paldefender/gm/catalog/skins?q=泰锋", "", ""); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"WingGolem_Skin001"`) {
		t.Fatalf("GET /catalog/skins = %d %s", rec.Code, rec.Body.String())
	}

	// 3. GET /pal-rules
	if rec := call(http.MethodGet, "/api/security/paldefender/gm/pal-rules", "", ""); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"BOSS_WorldTreeDragon"`) {
		t.Fatalf("GET /pal-rules = %d %s", rec.Code, rec.Body.String())
	}

	// 4. POST /players/:id/pal-eggs
	if rec := call(
		http.MethodPost,
		"/api/security/paldefender/gm/players/steam_1/pal-eggs",
		`{"PalEggs":[{"EggID":"PalEgg_Dragon_05","PalID":"WorldTreeDragon","Level":1}]}`,
		"stage4-egg-1",
	); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"PalEggs":1`) {
		t.Fatalf("POST /pal-eggs = %d %s", rec.Code, rec.Body.String())
	}

	// 5. POST /players/:id/custom-pal-eggs
	if rec := call(
		http.MethodPost,
		"/api/security/paldefender/gm/players/steam_1/custom-pal-eggs",
		`{"EggID":"PalEgg_WorldTree_05","Count":2,"Template":{"PalID":"WorldTreeDragon","Level":50,"Passives":["PAL_ALLAttack_up3","Legend"]}}`,
		"stage4-custom-egg-1",
	); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"PalEggs":2`) {
		t.Fatalf("POST /custom-pal-eggs = %d %s", rec.Code, rec.Body.String())
	}
	if len(lastEggReq.PalEggs) != 2 || lastEggReq.PalEggs[0].PalTemplate == "" {
		t.Fatalf("expected 2 template-backed eggs, got %+v", lastEggReq)
	}
}
