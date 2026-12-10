package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestPalDefenderBatchGrantsReplayRosterAndReceipts(t *testing.T) {
	var listCalls, grantCalls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/pdapi/players":
			listCalls.Add(1)
			_, _ = w.Write([]byte(`{"Meta":{"PlayerCount":3,"OnlineCount":2},"Players":[{"UserId":"steam_1","PlayerUID":"uid_1","Status":"Online"},{"UserId":"steam_2","Status":"Online"},{"UserId":"steam_3","Status":"Offline"}]}`))
		case "/v1/pdapi/give/items/steam_1":
			grantCalls.Add(1)
			var got struct {
				Items []struct {
					ItemID string
					Count  int
				}
			}
			if err := json.NewDecoder(r.Body).Decode(&got); err != nil || len(got.Items) != 1 || got.Items[0].ItemID != "Money" || got.Items[0].Count != 10 {
				t.Errorf("unexpected item request %#v (%v)", got, err)
			}
			_, _ = w.Write([]byte(`{"Granted":{"Items":10}}`))
		case "/v1/pdapi/give/items/steam_2":
			grantCalls.Add(1)
			w.WriteHeader(http.StatusConflict)
			_, _ = w.Write([]byte(`{"Error":{"Code":"PLAYER_OFFLINE","Message":"player disconnected"}}`))
		default:
			t.Errorf("unexpected upstream path %s", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()
	router, manager, _, _, cleanup := newPalDefenderGMTestRouter(t, RoleOperator, upstream.URL)
	defer cleanup()
	if _, err := manager.CreateRESTToken(t.Context(), "GMTest", []string{"REST.*"}); err != nil {
		t.Fatal(err)
	}

	const body = `{"targets":{"all_online":true},"grant":{"Items":[{"ItemID":"Money","Count":10}]}}`
	request := func(payload string) *httptest.ResponseRecorder {
		return callBatchGM(router, http.MethodPost, "/batch/items", payload, "gm-batch-roster-001")
	}
	var first, second struct {
		ID        string
		Total     int
		Succeeded int
		Failed    int
		Receipts  []struct {
			PlayerID       string `json:"player_id"`
			IdempotencyKey string `json:"idempotency_key"`
			Status         string
		}
	}
	decodeBatchGM(t, request(body), http.StatusOK, &first)
	replay := request(body)
	decodeBatchGM(t, replay, http.StatusOK, &second)
	if first.ID == "" || first.ID != second.ID || replay.Header().Get("Idempotency-Replayed") != "true" || listCalls.Load() != 1 || grantCalls.Load() != 2 {
		t.Fatalf("batch replay first=%#v second=%#v list=%d grants=%d", first, second, listCalls.Load(), grantCalls.Load())
	}
	if first.Total != 2 || first.Succeeded != 1 || first.Failed != 1 || len(first.Receipts) != 2 {
		t.Fatalf("batch summary = %#v", first)
	}
	one, two := first.Receipts[0], first.Receipts[1]
	if one.PlayerID != "steam_1" || two.PlayerID != "steam_2" || one.IdempotencyKey == "" || two.IdempotencyKey == "" || one.IdempotencyKey == two.IdempotencyKey || one.Status != "succeeded" || two.Status != "failed" || second.Receipts[0] != one || second.Receipts[1] != two {
		t.Fatalf("receipts first=%#v second=%#v", first.Receipts, second.Receipts)
	}
	if conflict := request(strings.Replace(body, "10", "11", 1)); conflict.Code != http.StatusConflict || !strings.Contains(conflict.Body.String(), "idempotency_key_reused") {
		t.Fatalf("key reuse = %d %s", conflict.Code, conflict.Body)
	}
}

func TestPalDefenderItemBundleResendUsesStoredSnapshot(t *testing.T) {
	var grantCalls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1/pdapi/give/items/steam_1" {
			t.Errorf("unexpected upstream request %s %s", r.Method, r.URL.Path)
			http.NotFound(w, r)
			return
		}
		grantCalls.Add(1)
		var got struct{ Items []struct{ Count int } }
		if err := json.NewDecoder(r.Body).Decode(&got); err != nil || len(got.Items) != 1 || got.Items[0].Count != 10 {
			t.Errorf("bundle snapshot changed: %#v (%v)", got, err)
		}
		_, _ = w.Write([]byte(`{"Granted":{"Items":10}}`))
	}))
	defer upstream.Close()
	router, manager, _, _, cleanup := newPalDefenderGMTestRouter(t, RoleOperator, upstream.URL)
	defer cleanup()
	if _, err := manager.CreateRESTToken(t.Context(), "GMTest", []string{"REST.*"}); err != nil {
		t.Fatal(err)
	}

	call := func(method, path, body, key string) *httptest.ResponseRecorder {
		return callBatchGM(router, method, path, body, key)
	}
	const original = `{"name":"Starter pack","description":"Initial supplies","items":[{"ItemID":"Money","Count":10}]}`
	var bundle struct{ ID string }
	decodeBatchGM(t, call(http.MethodPost, "/item-bundles", original, ""), http.StatusCreated, &bundle)
	if bundle.ID == "" {
		t.Fatal("missing bundle ID")
	}

	var sent, resent struct {
		ID         string
		BundleName string `json:"bundle_name"`
		ResendOf   string `json:"resend_of"`
	}
	path := "/item-bundles/" + bundle.ID
	decodeBatchGM(t, call(http.MethodPost, path+"/send", `{"targets":{"player_ids":["steam_1","steam_1"]}}`, "gm-bundle-send-001"), http.StatusOK, &sent)
	decodeBatchGM(t, call(http.MethodPut, path, strings.Replace(original, "10", "99", 1), ""), http.StatusOK, nil)
	decodeBatchGM(t, call(http.MethodDelete, path, "", ""), http.StatusOK, nil)
	replay := call(http.MethodPost, path+"/send", `{"targets":{"player_ids":["steam_1"]}}`, "gm-bundle-send-001")
	decodeBatchGM(t, replay, http.StatusOK, nil)
	if replay.Header().Get("Idempotency-Replayed") != "true" {
		t.Fatalf("missing replay header after bundle deletion: %v", replay.Header())
	}
	decodeBatchGM(t, call(http.MethodPost, "/grant-history/"+sent.ID+"/resend", "", "gm-bundle-resend-001"), http.StatusOK, &resent)

	var history struct{ Grants []struct{ ID string } }
	decodeBatchGM(t, call(http.MethodGet, "/grant-history", "", ""), http.StatusOK, &history)
	if sent.ID == "" || resent.ID == "" || sent.ID == resent.ID || resent.ResendOf != sent.ID || resent.BundleName != "Starter pack" || grantCalls.Load() != 2 || len(history.Grants) != 2 || history.Grants[0].ID != resent.ID {
		t.Fatalf("sent=%#v resent=%#v history=%#v calls=%d", sent, resent, history, grantCalls.Load())
	}
}

func TestPalDefenderBatchPalAndProgressionContracts(t *testing.T) {
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/pdapi/players" {
			_, _ = w.Write([]byte(`{"Meta":{"PlayerCount":2,"OnlineCount":2},"Players":[{"UserId":"steam_1","PlayerUID":"uid_1","Status":"Online"},{"UserId":"steam_2","PlayerUID":"uid_2","Status":"Online"}]}`))
			return
		}
		calls.Add(1)
		if r.Method != http.MethodPost {
			t.Errorf("unexpected upstream method %s", r.Method)
		}
		switch r.URL.Path {
		case "/v1/pdapi/give/pals/steam_1", "/v1/pdapi/give/pals/steam_2":
			var got struct{ Pals []struct{ PalID string } }
			if err := json.NewDecoder(r.Body).Decode(&got); err != nil || len(got.Pals) != 1 || got.Pals[0].PalID != "Anubis" {
				t.Errorf("unexpected Pal grant %#v (%v)", got, err)
			}
			_, _ = w.Write([]byte(`{"Granted":{"Pals":1}}`))
		case "/v1/pdapi/give/paltemplate/steam_1", "/v1/pdapi/give/paltemplate/steam_2":
			var got struct{ PalTemplates []string }
			if err := json.NewDecoder(r.Body).Decode(&got); err != nil || len(got.PalTemplates) != 2 || got.PalTemplates[0] != got.PalTemplates[1] || !strings.HasSuffix(got.PalTemplates[0], ".json") {
				t.Errorf("unexpected custom Pal grant %#v (%v)", got, err)
			}
			_, _ = w.Write([]byte(`{"Granted":{"PalTemplates":2}}`))
		case "/v1/pdapi/give/progression/steam_1", "/v1/pdapi/give/progression/steam_2":
			var got struct{ TechnologyPoints int }
			if err := json.NewDecoder(r.Body).Decode(&got); err != nil || got.TechnologyPoints != 3 {
				t.Errorf("unexpected progression grant %#v (%v)", got, err)
			}
			_, _ = w.Write([]byte(`{"Granted":{"TechnologyPoints":3},"Totals":{"TechnologyPoints":7}}`))
		default:
			t.Errorf("unexpected upstream path %s", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()
	router, manager, _, _, cleanup := newPalDefenderGMTestRouter(t, RoleOperator, upstream.URL)
	defer cleanup()
	if _, err := manager.CreateRESTToken(t.Context(), "GMTest", []string{"REST.*"}); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		name  string
		path  string
		grant string
	}{
		{"pal", "/batch/pals", `{"Pals":[{"PalID":"Anubis","Level":50}]}`},
		{"template", "/batch/pals", `{"Template":{"PalID":"Anubis","Level":50},"Count":2}`},
		{"progression", "/batch/progression", `{"TechnologyPoints":3}`},
	} {
		t.Run(test.name, func(t *testing.T) {
			body := `{"targets":{"player_ids":["steam_1","uid_1","steam_2"]},"grant":` + test.grant + `}`
			var batch struct{ Total, Succeeded, Failed, Unknown int }
			decodeBatchGM(t, callBatchGM(router, http.MethodPost, test.path, body, "gm-batch-"+test.name), http.StatusOK, &batch)
			if batch.Total != 2 || batch.Succeeded != 2 || batch.Failed != 0 || batch.Unknown != 0 {
				t.Fatalf("unexpected batch summary: %#v", batch)
			}
		})
	}
	unusable := `{"targets":{"all_online":true,"player_ids":["steam_1"]},"grant":{"EXP":10}}`
	decodeBatchGM(t, callBatchGM(router, http.MethodPost, "/batch/progression", unusable, "gm-batch-invalid-selector"), http.StatusBadRequest, nil)
	unusable = `{"targets":{"player_ids":["steam_1"]},"grant":{"Pals":[{"PalID":"Anubis","Level":50}],"PalTemplates":["starter"]}}`
	decodeBatchGM(t, callBatchGM(router, http.MethodPost, "/batch/pals", unusable, "gm-batch-invalid-pal"), http.StatusBadRequest, nil)
	if calls.Load() != 6 {
		t.Fatalf("expected 6 upstream grants, got %d", calls.Load())
	}
}

func TestPalDefenderBatchReceiptsRemainReservedOnMalformedResponse(t *testing.T) {
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		_, _ = w.Write([]byte(`{malformed`))
	}))
	defer upstream.Close()
	router, manager, _, _, cleanup := newPalDefenderGMTestRouter(t, RoleOperator, upstream.URL)
	defer cleanup()
	if _, err := manager.CreateRESTToken(t.Context(), "GMTest", []string{"REST.*"}); err != nil {
		t.Fatal(err)
	}
	const body = `{"targets":{"player_ids":["steam_1"]},"grant":{"EXP":10}}`
	for range 2 {
		var batch struct{ Total, Succeeded, Failed, Unknown int }
		response := callBatchGM(router, http.MethodPost, "/batch/progression", body, "gm-batch-malformed-001")
		decodeBatchGM(t, response, http.StatusOK, &batch)
		if batch.Total != 1 || batch.Succeeded != 0 || batch.Failed != 0 || batch.Unknown != 1 {
			t.Fatalf("unexpected uncertain outcome: %#v", batch)
		}
	}
	if calls.Load() != 1 {
		t.Fatalf("uncertain grant was sent %d times", calls.Load())
	}
}

func TestPalDefenderBatchWritePermission(t *testing.T) {
	router, _, _, _, cleanup := newPalDefenderGMTestRouter(t, RoleViewer, "")
	defer cleanup()
	for _, route := range []struct{ method, path string }{
		{http.MethodPost, "/batch/items"},
		{http.MethodPost, "/batch/pals"},
		{http.MethodPost, "/batch/progression"},
		{http.MethodPost, "/item-bundles"},
		{http.MethodPut, "/item-bundles/starter"},
		{http.MethodDelete, "/item-bundles/starter"},
		{http.MethodPost, "/item-bundles/starter/send"},
		{http.MethodGet, "/grant-history"},
		{http.MethodPost, "/grant-history/grant-1/resend"},
	} {
		response := callBatchGM(router, route.method, route.path, "{}", "gm-batch-viewer-001")
		if response.Code != http.StatusForbidden {
			t.Errorf("%s %s: status = %d, want 403: %s", route.method, route.path, response.Code, response.Body.String())
		}
	}
}

func callBatchGM(router http.Handler, method, path, body, key string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, "/api/security/paldefender/gm"+path, strings.NewReader(body))
	if body != "" {
		r.Header.Set("Content-Type", "application/json")
	}
	if key != "" {
		r.Header.Set("Idempotency-Key", key)
	}
	authorizeTestRequest(r)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, r)
	return w
}

func decodeBatchGM(t *testing.T, response *httptest.ResponseRecorder, status int, dest any) {
	t.Helper()
	if response.Code != status {
		t.Fatalf("status = %d, want %d: %s", response.Code, status, response.Body.String())
	}
	if dest == nil {
		return
	}
	var envelope struct{ Data json.RawMessage }
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(envelope.Data, dest); err != nil {
		t.Fatal(err)
	}
}
