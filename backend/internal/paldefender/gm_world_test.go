package paldefender

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"palpanel/internal/palconfig"
)

func TestGMWorldRCON(t *testing.T) {
	manager, cleanup := testManager(t)
	defer cleanup()
	prepareGMRESTFixture(t, manager)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	if err := palconfig.Write(manager.cfg.PalWorldSettingsPath(), palconfig.Settings{
		"RCONEnabled": "True", "RCONPort": strconv.Itoa(listener.Addr().(*net.TCPAddr).Port), "AdminPassword": "secret",
	}); err != nil {
		t.Fatal(err)
	}
	commands := make(chan string, 8)
	go serveTestRCON(listener, commands)
	const baseID = "11112222-3333-4444-aaaa-bbbbCCCCdddd"
	cases := []struct {
		want string
		run  func(context.Context) (RCONResult, error)
	}{
		{"/spawnpal Anubis 1.5 0 -8 25", func(ctx context.Context) (RCONResult, error) {
			return manager.RCONSummonPal(ctx, SummonPalRequest{PalID: "Anubis", WorldCoordinates: WorldCoordinates{pointer(1.5), pointer(0.0), pointer(-8.0)}, Level: pointer(25)})
		}},
		{"/spawnnpc PIDF_Soldier_AssaultRifle 1 2 3 30", func(ctx context.Context) (RCONResult, error) {
			return manager.RCONSummonNPC(ctx, SummonNPCRequest{NPCID: "PIDF_Soldier_AssaultRifle", Level: pointer(30), WorldCoordinates: WorldCoordinates{pointer(1.0), pointer(2.0), pointer(3.0)}})
		}},
		{"/killbaseid " + baseID, func(ctx context.Context) (RCONResult, error) { return manager.RCONKillBaseID(ctx, baseID) }},
		{"/findunusedbases", manager.RCONFindUnusedBases},
		{"/setting ExpRate get", func(ctx context.Context) (RCONResult, error) {
			return manager.RCONRuntimeSetting(ctx, RuntimeSettingRequest{Name: "ExpRate", Operation: "get"})
		}},
		{"/setting ExpRate set 3.25", func(ctx context.Context) (RCONResult, error) {
			return manager.RCONRuntimeSetting(ctx, RuntimeSettingRequest{Name: "ExpRate", Operation: "set", Value: pointer(3.25)})
		}},
		{"/setguildleader steam_1", func(ctx context.Context) (RCONResult, error) { return manager.RCONSetGuildLeader(ctx, "steam_1") }},
	}
	for _, test := range cases {
		result, err := test.run(t.Context())
		if err != nil {
			t.Fatalf("%s: %v", test.want, err)
		}
		if got := <-commands; got != test.want || result.Command != test.want {
			t.Fatalf("got wire %q, receipt %#v, want %q", got, result, test.want)
		}
	}
}

func TestGMWorldREST(t *testing.T) {
	manager, cleanup := testManager(t)
	defer cleanup()
	prepareGMRESTFixture(t, manager)
	setTestRESTToken(t, manager, "rest-secret")
	const guildID = "1111222233334444aaaabbbbccccdddd"
	type request struct {
		method, path string
		body         map[string]any
	}
	requests := make(chan request, 6)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if r.Method == http.MethodPost {
			_ = json.NewDecoder(r.Body).Decode(&body)
		}
		requests <- request{r.Method, r.URL.Path, body}
		_, _ = w.Write([]byte(`{"Success":true,"Guild":{"name":"Builders"}}`))
	}))
	defer server.Close()
	manager.restBaseURL = server.URL
	cases := []struct {
		method, path, field, value string
		run                        func(context.Context) (RESTActionResult, error)
	}{
		{http.MethodPost, "/v1/pdapi/summon/pal", "PalID", "Anubis", func(ctx context.Context) (RESTActionResult, error) {
			return manager.RESTSummonPal(ctx, SummonPalRequest{PalID: "Anubis", WorldCoordinates: WorldCoordinates{pointer(0.0), pointer(2.0), pointer(3.0)}})
		}},
		{http.MethodPost, "/v1/pdapi/summon/npc", "NPCID", "PIDF_Soldier_AssaultRifle", func(ctx context.Context) (RESTActionResult, error) {
			return manager.RESTSummonNPC(ctx, SummonNPCRequest{NPCID: "PIDF_Soldier_AssaultRifle", WorldCoordinates: WorldCoordinates{pointer(0.0), pointer(2.0), pointer(3.0)}})
		}},
		{http.MethodPost, "/v1/pdapi/deletebase/" + guildID, "", "", func(ctx context.Context) (RESTActionResult, error) {
			return manager.RESTDeleteBase(ctx, guildID)
		}},
		{http.MethodPost, "/v1/pdapi/banip/192.0.2.4", "Reason", "test", func(ctx context.Context) (RESTActionResult, error) {
			return manager.RESTIPBan(ctx, "192.0.2.4", "test", false)
		}},
		{http.MethodPost, "/v1/pdapi/unbanip/192.0.2.4", "", "", func(ctx context.Context) (RESTActionResult, error) {
			return manager.RESTIPBan(ctx, "192.0.2.4", "", true)
		}},
		{http.MethodGet, "/v1/pdapi/guild/" + guildID, "", "", func(ctx context.Context) (RESTActionResult, error) {
			return manager.RESTGuildDetail(ctx, guildID)
		}},
		{http.MethodPost, "/v1/pdapi/SendPlayerMessage", "SendType", "PlayerGuildChat", func(ctx context.Context) (RESTActionResult, error) {
			return manager.RESTWorldMessage(ctx, WorldMessageRequest{Mode: "GuildChat", PlayerID: "steam_1", Message: "Hello guild"})
		}},
		{http.MethodPost, "/v1/pdapi/SendPlayerMessage", "SendType", "PlayerLogImportant", func(ctx context.Context) (RESTActionResult, error) {
			return manager.RESTWorldMessage(ctx, WorldMessageRequest{Mode: "Important", PlayerID: "steam_1", Message: "Hello player"})
		}},
		{http.MethodPost, "/v1/pdapi/Alert", "Message", "Hello server", func(ctx context.Context) (RESTActionResult, error) {
			return manager.RESTWorldMessage(ctx, WorldMessageRequest{Mode: "Alert", Message: "Hello server"})
		}},
	}
	for _, test := range cases {
		if _, err := test.run(t.Context()); err != nil {
			t.Fatalf("%s: %v", test.path, err)
		}
		got := <-requests
		if got.path != test.path || got.method != test.method || test.field != "" && got.body[test.field] != test.value {
			t.Fatalf("got %#v, want %s %s %s=%s", got, test.method, test.path, test.field, test.value)
		}
		if test.field == "PalID" || test.field == "NPCID" {
			if got.body["X"] != 0.0 || got.body["Y"] != 2.0 || got.body["Z"] != 3.0 {
				t.Fatalf("summon coordinates missing from %#v", got)
			}
		}
	}
}

func TestGMWorldValidation(t *testing.T) {
	var manager Manager
	_, badSummon := manager.RCONSummonNPC(t.Context(), SummonNPCRequest{NPCID: "NPC\n/alert"})
	_, missingCoordinate := manager.RCONSummonPal(t.Context(), SummonPalRequest{PalID: "Anubis"})
	_, badBase := manager.RCONKillBaseID(t.Context(), "foo")
	_, badSetting := manager.RCONRuntimeSetting(t.Context(), RuntimeSettingRequest{Name: "ExpRate", Operation: "get", Value: pointer(2.0)})
	_, badIP := manager.RESTIPBan(t.Context(), "192.0.2.*", "", false)
	_, badGuild := manager.RESTGuildDetail(t.Context(), "../players")
	_, badMessage := manager.RESTWorldMessage(t.Context(), WorldMessageRequest{Mode: "Alert", PlayerID: "steam_1", Message: "Hello"})
	for i, err := range []error{badSummon, missingCoordinate, badBase, badSetting, badIP, badGuild, badMessage} {
		if !errors.Is(err, ErrInvalidRESTRequest) {
			t.Errorf("case %d: want validation error, got %v", i, err)
		}
	}
}
