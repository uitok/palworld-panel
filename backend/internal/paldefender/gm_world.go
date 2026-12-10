package paldefender

import (
	"context"
	"math"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

var (
	worldGUIDPattern   = regexp.MustCompile(`(?i)^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$`)
	runtimeSettingName = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,95}$`)
)

type WorldCoordinates struct {
	X *float64 `json:"X"`
	Y *float64 `json:"Y"`
	Z *float64 `json:"Z"`
}

type SummonPalRequest struct {
	WorldCoordinates
	PalID string `json:"PalID"`
	Level *int   `json:"Level,omitempty"`
}

type SummonNPCRequest struct {
	WorldCoordinates
	NPCID string `json:"NPCID"`
	Level *int   `json:"Level,omitempty"`
}

type RuntimeSettingRequest struct {
	Name      string   `json:"name"`
	Operation string   `json:"operation"`
	Value     *float64 `json:"value,omitempty"`
}

type WorldMessageRequest struct {
	Mode     string `json:"mode"`
	Message  string `json:"message"`
	PlayerID string `json:"player_id,omitempty"`
}

func (m Manager) RCONSummonPal(ctx context.Context, request SummonPalRequest) (RCONResult, error) {
	command, err := worldSummonCommand("/spawnpal", request.PalID, request.WorldCoordinates, request.Level)
	if err != nil {
		return RCONResult{}, err
	}
	return m.runTypedRCON(ctx, command, false)
}

func (m Manager) RCONSummonNPC(ctx context.Context, request SummonNPCRequest) (RCONResult, error) {
	command, err := worldSummonCommand("/spawnnpc", request.NPCID, request.WorldCoordinates, request.Level)
	if err != nil {
		return RCONResult{}, err
	}
	return m.runTypedRCON(ctx, command, false)
}

func (m Manager) RESTSummonPal(ctx context.Context, request SummonPalRequest) (RESTActionResult, error) {
	request.PalID = strings.TrimSpace(request.PalID)
	if _, err := worldSummonCommand("/spawnpal", request.PalID, request.WorldCoordinates, request.Level); err != nil {
		return nil, err
	}
	return m.gmWorldREST(ctx, http.MethodPost, "/v1/pdapi/summon/pal", request)
}

func (m Manager) RESTSummonNPC(ctx context.Context, request SummonNPCRequest) (RESTActionResult, error) {
	request.NPCID = strings.TrimSpace(request.NPCID)
	if _, err := worldSummonCommand("/spawnnpc", request.NPCID, request.WorldCoordinates, request.Level); err != nil {
		return nil, err
	}
	return m.gmWorldREST(ctx, http.MethodPost, "/v1/pdapi/summon/npc", request)
}

func worldSummonCommand(command, id string, coordinates WorldCoordinates, level *int) (string, error) {
	id = strings.TrimSpace(id)
	if !itemIdentifierPattern.MatchString(id) {
		return "", invalidRESTRequest("invalid character identifier")
	}
	parts := []string{command, id}
	for _, coordinate := range []*float64{coordinates.X, coordinates.Y, coordinates.Z} {
		if coordinate == nil || math.IsNaN(*coordinate) || math.IsInf(*coordinate, 0) || math.Abs(*coordinate) > maxTeleportCoordinate {
			return "", invalidRESTRequest("X, Y and Z must each be finite and between -%d and %d", maxTeleportCoordinate, maxTeleportCoordinate)
		}
		parts = append(parts, formatRCONFloat(*coordinate))
	}
	if level != nil {
		if *level < 1 || *level > 255 {
			return "", invalidRESTRequest("Level must be between 1 and 255")
		}
		parts = append(parts, strconv.Itoa(*level))
	}
	return strings.Join(parts, " "), nil
}

func (m Manager) RCONKillBaseID(ctx context.Context, id string) (RCONResult, error) {
	id = strings.TrimSpace(id)
	if !worldGUIDPattern.MatchString(id) {
		return RCONResult{}, invalidRESTRequest("invalid base UUID")
	}
	return m.runTypedRCON(ctx, "/killbaseid "+id, false)
}

func (m Manager) RESTDeleteBase(ctx context.Context, id string) (RESTActionResult, error) {
	id = strings.TrimSpace(id)
	if !worldGUIDPattern.MatchString(id) {
		return nil, invalidRESTRequest("invalid base UUID")
	}
	return m.gmWorldREST(ctx, http.MethodPost, "/v1/pdapi/deletebase/"+url.PathEscape(id), nil)
}

func (m Manager) RCONFindUnusedBases(ctx context.Context) (RCONResult, error) {
	result, err := m.runTypedRCON(ctx, "/findunusedbases", false)
	if err != nil {
		return RCONResult{}, err
	}
	// Preserve the server's report verbatim. Only expose complete UUIDs as shortcuts.
	for _, token := range strings.FieldsFunc(result.Output, func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-')
	}) {
		if worldGUIDPattern.MatchString(token) {
			result.Entries = append(result.Entries, token)
		}
	}
	result.Entries = uniqueSortedStrings(result.Entries)
	return result, nil
}

func (m Manager) RCONRuntimeSetting(ctx context.Context, request RuntimeSettingRequest) (RCONResult, error) {
	name := strings.TrimSpace(request.Name)
	if !runtimeSettingName.MatchString(name) {
		return RCONResult{}, invalidRESTRequest("invalid setting name")
	}
	switch request.Operation {
	case "get":
		if request.Value != nil {
			return RCONResult{}, invalidRESTRequest("get does not accept a value")
		}
	case "set", "add", "sub":
		if request.Value == nil || math.IsInf(*request.Value, 0) || math.IsNaN(*request.Value) || math.Abs(*request.Value) > 1e9 {
			return RCONResult{}, invalidRESTRequest("set, add and sub require a finite value between -1000000000 and 1000000000")
		}
	default:
		return RCONResult{}, invalidRESTRequest("operation must be get, set, add or sub")
	}
	command := "/setting " + name + " " + request.Operation
	if request.Value != nil {
		command += " " + formatRCONFloat(*request.Value)
	}
	return m.runTypedRCON(ctx, command, false)
}

func (m Manager) RESTIPBan(ctx context.Context, ip, reason string, unban bool) (RESTActionResult, error) {
	address, err := parseGMIPAddress(ip)
	if err != nil {
		return nil, err
	}
	reason = strings.TrimSpace(reason)
	if len(reason) > 1024 || strings.ContainsRune(reason, '\x00') {
		return nil, invalidRESTRequest("reason must not exceed 1024 bytes and cannot contain NUL")
	}
	action := "banip"
	if unban {
		action = "unbanip"
	}
	return m.gmWorldREST(ctx, http.MethodPost, "/v1/pdapi/"+action+"/"+url.PathEscape(address), struct {
		Reason string `json:"Reason,omitempty"`
	}{reason})
}

func (m Manager) RCONIPBan(ctx context.Context, ip string, unban bool) (RCONResult, error) {
	address, err := parseGMIPAddress(ip)
	if err != nil {
		return RCONResult{}, err
	}
	action := "/banip"
	if unban {
		action = "/unbanip"
	}
	return m.runTypedRCON(ctx, action+" "+address, false)
}

func parseGMIPAddress(ip string) (string, error) {
	address, err := netip.ParseAddr(strings.TrimSpace(ip))
	if err != nil || address.Zone() != "" {
		return "", invalidRESTRequest("invalid IP address")
	}
	return address.Unmap().String(), nil
}

func (m Manager) RESTGuildDetail(ctx context.Context, id string) (RESTActionResult, error) {
	id = strings.TrimSpace(id)
	if !worldGUIDPattern.MatchString(id) {
		return nil, invalidRESTRequest("invalid guild UUID")
	}
	return m.gmWorldREST(ctx, http.MethodGet, "/v1/pdapi/guild/"+url.PathEscape(id), nil)
}

func (m Manager) RCONSetGuildLeader(ctx context.Context, playerID string) (RCONResult, error) {
	playerID, err := validatePlayerIdentifier(playerID)
	if err != nil {
		return RCONResult{}, err
	}
	return m.runTypedRCON(ctx, "/setguildleader "+playerID, false)
}

func (m Manager) RESTWorldMessage(ctx context.Context, request WorldMessageRequest) (RESTActionResult, error) {
	if strings.ContainsRune(request.Message, '\x00') {
		return nil, invalidRESTRequest("message cannot contain NUL")
	}
	switch request.Mode {
	case "GuildChat":
		return m.RESTSendMessage(ctx, request.PlayerID, SendMessageRequest{Message: request.Message, SendType: "PlayerGuildChat"})
	case "Important":
		return m.RESTSendMessage(ctx, request.PlayerID, SendMessageRequest{Message: request.Message, SendType: "PlayerLogImportant"})
	case "Alert":
		if strings.TrimSpace(request.PlayerID) != "" {
			return nil, invalidRESTRequest("Alert is server-wide and does not accept player_id")
		}
		return m.RESTBroadcast(ctx, request.Message, true)
	default:
		return nil, invalidRESTRequest("mode must be GuildChat, Alert or Important")
	}
}

func (m Manager) gmWorldREST(ctx context.Context, method, path string, request any) (RESTActionResult, error) {
	var result RESTActionResult
	if err := m.gmDoREST(ctx, method, path, request, &result); err != nil {
		return nil, err
	}
	if result == nil {
		return nil, invalidRESTResponse("payload was not an object")
	}
	return result, nil
}
