package paldefender

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"strings"
)

const MaxGMBatchPlayers = 100

type GMBatchTargets struct {
	PlayerIDs []string `json:"player_ids,omitempty"`
	AllOnline bool     `json:"all_online,omitempty"`
}

// NormalizeGMBatchTargets validates the selector without requesting an online roster.
func NormalizeGMBatchTargets(targets GMBatchTargets) (GMBatchTargets, error) {
	if targets.AllOnline {
		if len(targets.PlayerIDs) != 0 {
			return GMBatchTargets{}, invalidRESTRequest("select player_ids or all_online")
		}
		return GMBatchTargets{AllOnline: true}, nil
	}
	if len(targets.PlayerIDs) == 0 || len(targets.PlayerIDs) > MaxGMBatchPlayers {
		return GMBatchTargets{}, invalidRESTRequest("player_ids must contain between 1 and %d identifiers", MaxGMBatchPlayers)
	}
	ids := make([]string, 0, len(targets.PlayerIDs))
	seen := make(map[string]bool, len(targets.PlayerIDs))
	for _, rawID := range targets.PlayerIDs {
		id, err := validatePlayerIdentifier(rawID)
		if err != nil {
			return GMBatchTargets{}, err
		}
		if !seen[id] {
			ids = append(ids, id)
			seen[id] = true
		}
	}
	return GMBatchTargets{PlayerIDs: ids}, nil
}

func (m Manager) GMBatchPlayerIDs(ctx context.Context, targets GMBatchTargets) ([]string, error) {
	targets, err := NormalizeGMBatchTargets(targets)
	if err != nil || (!targets.AllOnline && len(targets.PlayerIDs) == 1) {
		return targets.PlayerIDs, err
	}
	response, err := m.RESTPlayers(ctx)
	if err != nil {
		return nil, err
	}
	if !targets.AllOnline {
		return resolveBatchPlayerAliases(targets.PlayerIDs, response.Players)
	}
	if response.Meta.OnlineCount > MaxGMBatchPlayers {
		return nil, invalidRESTRequest("all_online exceeds the maximum of %d players", MaxGMBatchPlayers)
	}
	ids := make([]string, 0, response.Meta.OnlineCount)
	for _, player := range response.Players {
		if !strings.EqualFold(strings.TrimSpace(player.Status), "Online") {
			continue
		}
		id, err := batchPlayerID(player)
		if err != nil {
			return nil, err
		}
		ids = append(ids, id)
		if len(ids) > MaxGMBatchPlayers {
			return nil, invalidRESTRequest("all_online exceeds the maximum of %d players", MaxGMBatchPlayers)
		}
	}
	if len(ids) != response.Meta.OnlineCount {
		return nil, invalidRESTResponse("online player statuses did not match the reported online count")
	}
	if len(ids) == 0 {
		return nil, invalidRESTRequest("there are no online players")
	}
	return resolveBatchPlayerAliases(ids, response.Players)
}

func batchPlayerID(player RESTPlayer) (string, error) {
	if id, err := validatePlayerIdentifier(player.UserID); err == nil {
		return id, nil
	}
	if id, err := validatePlayerIdentifier(player.PlayerUID); err == nil {
		return id, nil
	}
	return "", invalidRESTResponse("player list contained an invalid identifier")
}

func resolveBatchPlayerAliases(ids []string, players []RESTPlayer) ([]string, error) {
	aliases := make(map[string]string, len(players))
	for _, player := range players {
		id, err := batchPlayerID(player)
		if err != nil {
			continue
		}
		for _, name := range []string{player.UserID, player.PlayerUID} {
			alias, err := validatePlayerIdentifier(name)
			if err != nil {
				continue
			}
			if existing, found := aliases[alias]; found && existing != id {
				return nil, invalidRESTResponse("player list contained an ambiguous identifier")
			}
			aliases[alias] = id
		}
	}
	for i, id := range ids {
		if canonical, found := aliases[id]; found {
			ids[i] = canonical
		}
	}
	normalized, err := NormalizeGMBatchTargets(GMBatchTargets{PlayerIDs: ids})
	if err != nil {
		return nil, err
	}
	return normalized.PlayerIDs, nil
}

type BatchPalsGrant struct {
	Pals         []PalGrant   `json:"Pals,omitempty"`
	PalTemplates []string     `json:"PalTemplates,omitempty"`
	Template     *PalTemplate `json:"Template,omitempty"`
	Count        int          `json:"Count,omitempty"`
}

type GMBatchGrant struct {
	Payload json.RawMessage
	Apply   func(context.Context, string) (any, error)
}

func (m Manager) PrepareGMBatchGrant(kind string, payload json.RawMessage) (GMBatchGrant, error) {
	if len(payload) == 0 || payload[0] != '{' {
		return GMBatchGrant{}, invalidRESTRequest("grant must be a JSON object")
	}
	decoder := json.NewDecoder(bytes.NewReader(payload))
	decoder.DisallowUnknownFields()

	switch kind {
	case "items":
		return prepareGMBatchGrant(decoder, func(request GiveItemsRequest) error {
			return ValidateItemGrants(request.Items)
		}, m.RESTGiveItems)
	case "progression":
		return prepareGMBatchGrant(decoder, ValidateProgressionGrants, m.RESTGiveProgression)
	case "pals":
		return prepareGMBatchGrant(decoder, validateBatchPalsGrant, m.applyBatchPalsGrant)
	default:
		return GMBatchGrant{}, invalidRESTRequest("unsupported grant kind")
	}
}

func prepareGMBatchGrant[Request, Response any](
	decoder *json.Decoder,
	validate func(Request) error,
	apply func(context.Context, string, Request) (Response, error),
) (GMBatchGrant, error) {
	var request Request
	if err := decoder.Decode(&request); err != nil {
		return GMBatchGrant{}, invalidRESTRequest("invalid grant: %v", err)
	}
	if err := validate(request); err != nil {
		return GMBatchGrant{}, err
	}
	payload, err := json.Marshal(request)
	if err != nil {
		return GMBatchGrant{}, fmt.Errorf("encode validated grant: %w", err)
	}
	return GMBatchGrant{
		Payload: payload,
		Apply: func(ctx context.Context, id string) (any, error) {
			return apply(ctx, id, request)
		},
	}, nil
}

func validateBatchPalsGrant(request BatchPalsGrant) error {
	switch {
	case request.Pals != nil && request.PalTemplates == nil && request.Template == nil && request.Count == 0:
		return validatePalGrants(request.Pals)
	case request.PalTemplates != nil && request.Pals == nil && request.Template == nil && request.Count == 0:
		if len(request.PalTemplates) < 1 || len(request.PalTemplates) > maxPalTemplateGrants {
			return invalidRESTRequest("PalTemplates must contain between 1 and %d filenames", maxPalTemplateGrants)
		}
		for i, name := range request.PalTemplates {
			normalized, err := normalizePalTemplateName(name)
			if err != nil {
				return err
			}
			request.PalTemplates[i] = normalized
		}
		return nil
	case request.Template != nil && request.Pals == nil && request.PalTemplates == nil:
		if request.Count < 1 || request.Count > maxPalTemplateGrants {
			return invalidRESTRequest("Count must be between 1 and %d", maxPalTemplateGrants)
		}
		return validatePalTemplate(request.Template)
	default:
		return invalidRESTRequest("select one of Pals, PalTemplates, or Template and Count")
	}
}

func (m Manager) applyBatchPalsGrant(ctx context.Context, id string, request BatchPalsGrant) (any, error) {
	switch {
	case request.Template != nil:
		return m.RESTGiveCustomPals(ctx, id, *request.Template, request.Count)
	case request.PalTemplates != nil:
		return m.RESTGivePalTemplates(ctx, id, GivePalTemplatesRequest{PalTemplates: request.PalTemplates})
	default:
		return m.RESTGivePals(ctx, id, GivePalsRequest{Pals: request.Pals})
	}
}
