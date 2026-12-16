package gvas

import (
	"encoding/hex"
	"fmt"
)

func (r *Reader) decodeByteArrayRawData(path string) (any, error) {
	count, err := r.U32()
	if err != nil {
		return nil, err
	}
	if uint64(count) != uint64(r.Remaining()) {
		return nil, fmt.Errorf("raw byte array count %d does not match the %d payload bytes remaining", count, r.Remaining())
	}
	start := r.pos
	rawBytes, err := r.Read(int(count))
	if err != nil {
		return nil, err
	}

	var decoded map[string]any
	switch path {
	case ".worldSaveData.CharacterSaveParameterMap.Value.RawData":
		child := *r
		child.data = rawBytes
		child.pos = 0
		child.baseOffset += start
		decoded, err = decodeCharacterRawValue(&child, path)
	case ".worldSaveData.BaseCampSaveData.Value.RawData":
		decoded, err = DecodeBaseCampRaw(rawBytes)
	default:
		return nil, fmt.Errorf("no raw byte array decoder at %s", path)
	}
	if err != nil {
		return rawDecodeFailure(rawBytes, err), nil
	}
	return decoded, nil
}

func decodeGroupSaveDataMap(value map[string]any, path string) {
	value["custom_type"] = path
	entries, _ := value["value"].([]any)
	for _, entryAny := range entries {
		entry, ok := entryAny.(map[string]any)
		if !ok {
			continue
		}
		groupValue, ok := entry["value"].(map[string]any)
		if !ok {
			continue
		}
		groupType := asString(getNested(groupValue, "GroupType", "value", "value"))
		rawBytes := bytesFromProperty(getMap(groupValue, "RawData"))
		if len(rawBytes) == 0 {
			continue
		}
		decoded, err := decodeGroupRaw(rawBytes, groupType)
		if err != nil {
			groupValue["RawData"] = map[string]any{
				"type":  "ArrayProperty",
				"value": rawDecodeFailure(rawBytes, err),
			}
			continue
		}
		if raw, ok := groupValue["RawData"].(map[string]any); ok {
			raw["value"] = decoded
			raw["custom_type"] = path
		} else {
			groupValue["RawData"] = map[string]any{"value": decoded, "custom_type": path}
		}
	}
}

func DecodeCharacterRaw(data []byte) (map[string]any, error) {
	return decodeCharacterRawValue(NewReader(data), "")
}

func decodeCharacterRawValue(reader *Reader, path string) (map[string]any, error) {
	props, err := reader.PropertiesUntilEnd(path)
	if err != nil {
		return nil, err
	}
	unknown := []any{}
	for i := 0; i < 4 && !reader.EOF(); i++ {
		b, err := reader.Byte()
		if err != nil {
			return nil, err
		}
		unknown = append(unknown, int(b))
	}
	groupID := ""
	if reader.Remaining() >= 16 {
		id, err := reader.GUID()
		if err != nil {
			return nil, err
		}
		groupID = id
	}
	out := map[string]any{
		"object":        props,
		"unknown_bytes": unknown,
		"group_id":      groupID,
	}
	if !reader.EOF() {
		out["trailing_unparsed_data"] = intsFromBytes(mustReadRest(reader))
	}
	return out, nil
}

func DecodeBaseCampRaw(data []byte) (map[string]any, error) {
	if len(data) == 0 {
		return nil, nil
	}
	reader := NewReader(data)
	id, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	name, err := reader.FString()
	if err != nil {
		return nil, err
	}
	state, err := reader.Byte()
	if err != nil {
		return nil, err
	}
	transform, err := reader.Transform()
	if err != nil {
		return nil, err
	}
	areaRange, err := reader.Float()
	if err != nil {
		return nil, err
	}
	groupID, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	fastTravel, err := reader.Transform()
	if err != nil {
		return nil, err
	}
	ownerMapObjectID, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	out := map[string]any{
		"id":                           id,
		"name":                         name,
		"state":                        int(state),
		"transform":                    transform,
		"area_range":                   areaRange,
		"group_id_belong_to":           groupID,
		"fast_travel_local_transform":  fastTravel,
		"owner_map_object_instance_id": ownerMapObjectID,
	}
	if !reader.EOF() {
		out["trailing_unparsed_data"] = intsFromBytes(mustReadRest(reader))
	}
	return out, nil
}

func decodeGroupRaw(data []byte, groupType string) (any, error) {
	return DecodeGroupRaw(data, groupType)
}

func DecodeGroupRaw(data []byte, groupType string) (map[string]any, error) {
	switch groupType {
	case "EPalGroupType::Guild":
		if out, err := decodeCurrentGuildRaw(data, true); err == nil {
			return out, nil
		}
		if out, err := decodeCurrentGuildRaw(data, false); err == nil {
			return out, nil
		}
		return decodeLegacyGroupRaw(data, groupType)
	case "EPalGroupType::Organization":
		if out, err := decodeCurrentOrganizationRaw(data, groupType); err == nil {
			return out, nil
		}
		return decodeLegacyGroupRaw(data, groupType)
	case "EPalGroupType::IndependentGuild":
		if out, err := decodeCurrentIndependentGuildRaw(data, groupType); err == nil {
			return out, nil
		}
		return decodeLegacyGroupRaw(data, groupType)
	default:
		reader := NewReader(data)
		out, err := readGroupHeader(reader, groupType)
		if err != nil {
			return nil, err
		}
		if !reader.EOF() {
			out["trailing_unparsed_data"] = intsFromBytes(mustReadRest(reader))
		}
		return out, nil
	}
}

// decodeCurrentGuildRaw supports the post-0.3 guild prefix and both the
// pre-1.0 and 1.0 role/permission tails. The blob has no explicit format tag,
// so callers try both tails and accept only a layout that reaches EOF.
func decodeCurrentGuildRaw(data []byte, withRolePermissions bool) (map[string]any, error) {
	reader := NewReader(data)
	out, err := readGroupHeader(reader, "EPalGroupType::Guild")
	if err != nil {
		return nil, err
	}
	orgType, err := reader.Byte()
	if err != nil {
		return nil, err
	}
	leading, err := reader.Read(4)
	if err != nil {
		return nil, err
	}
	baseIDs, err := reader.TArray(readGUIDAny)
	if err != nil {
		return nil, err
	}
	unknown1, err := reader.I32()
	if err != nil {
		return nil, err
	}
	baseLevel, err := reader.I32()
	if err != nil {
		return nil, err
	}
	points, err := reader.TArray(readGUIDAny)
	if err != nil {
		return nil, err
	}
	guildName, err := reader.FString()
	if err != nil {
		return nil, err
	}
	lastNameModifier, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	markers, err := reader.TArray(readGuildMarker)
	if err != nil {
		return nil, err
	}

	out["org_type"] = int(orgType)
	out["leading_bytes"] = intsFromBytes(leading)
	out["base_ids"] = baseIDs
	out["unknown_1"] = int(unknown1)
	out["base_camp_level"] = int(baseLevel)
	out["map_object_instance_ids_base_camp_points"] = points
	out["guild_name"] = guildName
	out["last_guild_name_modifier_player_uid"] = lastNameModifier
	out["guild_markers"] = markers

	if withRolePermissions {
		chestRoles, err := reader.TArray(readByteAny)
		if err != nil {
			return nil, err
		}
		unknown, err := reader.I32()
		if err != nil {
			return nil, err
		}
		adminUID, err := reader.GUID()
		if err != nil {
			return nil, err
		}
		players, err := reader.TArray(readGuildPlayerWithRole)
		if err != nil {
			return nil, err
		}
		permissions, err := reader.TArray(readGuildRolePermission)
		if err != nil {
			return nil, err
		}
		trailing, err := reader.Read(4)
		if err != nil {
			return nil, err
		}
		out["guild_chest_allowed_roles"] = chestRoles
		out["unknown_i32"] = int(unknown)
		out["admin_player_uid"] = adminUID
		out["players"] = players
		out["role_permissions"] = permissions
		out["trailing_bytes"] = intsFromBytes(trailing)
	} else {
		adminUID, err := reader.GUID()
		if err != nil {
			return nil, err
		}
		players, err := reader.TArray(readGuildPlayer)
		if err != nil {
			return nil, err
		}
		trailing, err := reader.Read(4)
		if err != nil {
			return nil, err
		}
		out["admin_player_uid"] = adminUID
		out["players"] = players
		out["trailing_bytes"] = intsFromBytes(trailing)
	}
	if !reader.EOF() {
		// v1.1 can append fields to the guild blob. The decoder has already
		// consumed the known prefix and the RawData payload is length-bounded,
		// so retain the bytes for diagnostics instead of rejecting the entry.
		out["trailing_unparsed_data"] = intsFromBytes(mustReadRest(reader))
	}
	return out, nil
}

func decodeCurrentOrganizationRaw(data []byte, groupType string) (map[string]any, error) {
	reader := NewReader(data)
	out, err := readGroupHeader(reader, groupType)
	if err != nil {
		return nil, err
	}
	orgType, err := reader.Byte()
	if err != nil {
		return nil, err
	}
	if reader.Remaining() < 12 {
		return nil, fmt.Errorf("organization layout has %d trailing bytes, need at least 12", reader.Remaining())
	}
	out["org_type"] = int(orgType)
	// Keep the historical 12-byte tail under trailing_bytes and preserve any
	// v1.1 extension bytes separately.
	tail, err := reader.Read(12)
	if err != nil {
		return nil, err
	}
	out["trailing_bytes"] = intsFromBytes(tail)
	if !reader.EOF() {
		out["trailing_unparsed_data"] = intsFromBytes(mustReadRest(reader))
	}
	return out, nil
}

func decodeCurrentIndependentGuildRaw(data []byte, groupType string) (map[string]any, error) {
	reader := NewReader(data)
	out, err := readGroupHeader(reader, groupType)
	if err != nil {
		return nil, err
	}
	orgType, err := reader.Byte()
	if err != nil {
		return nil, err
	}
	baseLevel, err := reader.I32()
	if err != nil {
		return nil, err
	}
	points, err := reader.TArray(readGUIDAny)
	if err != nil {
		return nil, err
	}
	guildName, err := reader.FString()
	if err != nil {
		return nil, err
	}
	playerUID, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	guildName2, err := reader.FString()
	if err != nil {
		return nil, err
	}
	lastOnline, err := reader.I64()
	if err != nil {
		return nil, err
	}
	playerName, err := reader.FString()
	if err != nil {
		return nil, err
	}
	if !reader.EOF() {
		out["trailing_unparsed_data"] = intsFromBytes(mustReadRest(reader))
	}
	out["org_type"] = int(orgType)
	out["base_camp_level"] = int(baseLevel)
	out["map_object_instance_ids_base_camp_points"] = points
	out["guild_name"] = guildName
	out["player_uid"] = playerUID
	out["guild_name_2"] = guildName2
	out["player_info"] = map[string]any{"last_online_real_time": lastOnline, "player_name": playerName}
	return out, nil
}

func decodeLegacyGroupRaw(data []byte, groupType string) (map[string]any, error) {
	reader := NewReader(data)
	out, err := readGroupHeader(reader, groupType)
	if err != nil {
		return nil, err
	}
	if groupType == "EPalGroupType::Guild" || groupType == "EPalGroupType::IndependentGuild" || groupType == "EPalGroupType::Organization" {
		orgType, err := reader.Byte()
		if err != nil {
			return nil, err
		}
		baseIDs, err := reader.TArray(readGUIDAny)
		if err != nil {
			return nil, err
		}
		out["org_type"] = int(orgType)
		out["base_ids"] = baseIDs
	}
	if groupType == "EPalGroupType::Guild" || groupType == "EPalGroupType::IndependentGuild" {
		baseLevel, err := reader.I32()
		if err != nil {
			return nil, err
		}
		points, err := reader.TArray(readGUIDAny)
		if err != nil {
			return nil, err
		}
		guildName, err := reader.FString()
		if err != nil {
			return nil, err
		}
		out["base_camp_level"] = int(baseLevel)
		out["map_object_instance_ids_base_camp_points"] = points
		out["guild_name"] = guildName
	}
	if groupType == "EPalGroupType::IndependentGuild" {
		playerUID, err := reader.GUID()
		if err != nil {
			return nil, err
		}
		guildName2, err := reader.FString()
		if err != nil {
			return nil, err
		}
		lastOnline, err := reader.I64()
		if err != nil {
			return nil, err
		}
		playerName, err := reader.FString()
		if err != nil {
			return nil, err
		}
		out["player_uid"] = playerUID
		out["guild_name_2"] = guildName2
		out["player_info"] = map[string]any{"last_online_real_time": lastOnline, "player_name": playerName}
	}
	if groupType == "EPalGroupType::Guild" {
		adminUID, err := reader.GUID()
		if err != nil {
			return nil, err
		}
		players, err := reader.TArray(readGuildPlayer)
		if err != nil {
			return nil, err
		}
		out["admin_player_uid"] = adminUID
		out["players"] = players
	}
	if !reader.EOF() {
		out["trailing_unparsed_data"] = intsFromBytes(mustReadRest(reader))
	}
	return out, nil
}

func readGroupHeader(reader *Reader, groupType string) (map[string]any, error) {
	groupID, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	groupName, err := reader.FString()
	if err != nil {
		return nil, err
	}
	handles, err := reader.TArray(readInstanceID)
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"group_type":                      groupType,
		"group_id":                        groupID,
		"group_name":                      groupName,
		"individual_character_handle_ids": handles,
	}, nil
}

func readGuildPlayer(reader *Reader) (any, error) {
	playerUID, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	lastOnline, err := reader.I64()
	if err != nil {
		return nil, err
	}
	playerName, err := reader.FString()
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"player_uid":  playerUID,
		"player_info": map[string]any{"last_online_real_time": lastOnline, "player_name": playerName},
	}, nil
}

func readGuildPlayerWithRole(reader *Reader) (any, error) {
	value, err := readGuildPlayer(reader)
	if err != nil {
		return nil, err
	}
	role, err := reader.Byte()
	if err != nil {
		return nil, err
	}
	value.(map[string]any)["role"] = int(role)
	return value, nil
}

func readGuildMarker(reader *Reader) (any, error) {
	markerID, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	location, err := reader.Vector()
	if err != nil {
		return nil, err
	}
	iconType, err := reader.I32()
	if err != nil {
		return nil, err
	}
	ownerUID, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	return map[string]any{"marker_id": markerID, "icon_location": location, "icon_type": int(iconType), "owner_player_uid": ownerUID}, nil
}

func readGuildRolePermission(reader *Reader) (any, error) {
	role, err := reader.Byte()
	if err != nil {
		return nil, err
	}
	permissions, err := reader.TArray(readByteAny)
	if err != nil {
		return nil, err
	}
	return map[string]any{"role": int(role), "permissions": permissions}, nil
}

func readByteAny(reader *Reader) (any, error) {
	value, err := reader.Byte()
	return int(value), err
}

func DecodeCharacterContainerSlotRaw(data []byte) (map[string]any, error) {
	reader := NewReader(data)
	playerUID, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	instanceID, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	out := map[string]any{"player_uid": playerUID, "instance_id": instanceID}
	if !reader.EOF() {
		permission, err := reader.Byte()
		if err != nil {
			return nil, err
		}
		out["permission_tribe_id"] = int(permission)
	}
	if !reader.EOF() {
		out["trailing_unparsed_data"] = intsFromBytes(mustReadRest(reader))
	}
	return out, nil
}

func DecodeItemContainerSlotRaw(data []byte) (map[string]any, error) {
	reader := NewReader(data)
	slotIndex, err := reader.I32()
	if err != nil {
		return nil, err
	}
	count, err := reader.I32()
	if err != nil {
		return nil, err
	}
	staticID, err := reader.FString()
	if err != nil {
		return nil, err
	}
	createdWorldID, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	localID, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	out := map[string]any{
		"slot_index": int(slotIndex),
		"count":      int(count),
		"item": map[string]any{
			"static_id": staticID,
			"dynamic_id": map[string]any{
				"created_world_id":          createdWorldID,
				"local_id_in_created_world": localID,
			},
		},
	}
	if !reader.EOF() {
		out["trailing_unparsed_data"] = intsFromBytes(mustReadRest(reader))
	}
	return out, nil
}

func DecodeMapObjectModelRaw(data []byte) (map[string]any, error) {
	reader := NewReader(data)
	instanceID, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	concreteID, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	baseID, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	groupID, err := reader.GUID()
	if err != nil {
		return nil, err
	}
	hpCurrent, err := reader.I32()
	if err != nil {
		return nil, err
	}
	hpMax, err := reader.I32()
	if err != nil {
		return nil, err
	}
	transform, err := reader.Transform()
	if err != nil {
		return nil, err
	}
	out := map[string]any{
		"instance_id":                instanceID,
		"concrete_model_instance_id": concreteID,
		"base_camp_id_belong_to":     baseID,
		"group_id_belong_to":         groupID,
		"hp":                         map[string]any{"current": int(hpCurrent), "max": int(hpMax)},
		"initial_transform_cache":    transform,
	}
	if !reader.EOF() {
		out["trailing_unparsed_data"] = intsFromBytes(mustReadRest(reader))
	}
	return out, nil
}

func readInstanceID(r *Reader) (any, error) {
	guid, err := r.GUID()
	if err != nil {
		return nil, err
	}
	instanceID, err := r.GUID()
	if err != nil {
		return nil, err
	}
	return map[string]any{"guid": guid, "instance_id": instanceID}, nil
}

func readGUIDAny(r *Reader) (any, error) {
	return r.GUID()
}

func bytesFromProperty(value any) []byte {
	raw := getNested(value, "value", "values")
	if raw == nil {
		raw = getNested(value, "values")
	}
	switch v := raw.(type) {
	case []byte:
		return v
	case []int:
		out := make([]byte, 0, len(v))
		for _, n := range v {
			out = append(out, byte(n))
		}
		return out
	case []any:
		out := make([]byte, 0, len(v))
		for _, item := range v {
			switch n := item.(type) {
			case int:
				out = append(out, byte(n))
			case uint:
				out = append(out, byte(n))
			case uint8:
				out = append(out, n)
			case int32:
				out = append(out, byte(n))
			case float64:
				out = append(out, byte(n))
			}
		}
		return out
	default:
		return nil
	}
}

func rawDecodeFailure(data []byte, err error) map[string]any {
	preview := data
	if len(preview) > 32 {
		preview = preview[:32]
	}
	return map[string]any{
		"decode_error": err.Error(),
		"byte_len":     len(data),
		"preview_hex":  hex.EncodeToString(preview),
	}
}

func intsFromBytes(data []byte) []any {
	out := make([]any, 0, len(data))
	for _, b := range data {
		out = append(out, int(b))
	}
	return out
}

func mustReadRest(r *Reader) []byte {
	b, err := r.Read(r.Remaining())
	if err != nil {
		return nil
	}
	return b
}

func getMap(data any, key string) map[string]any {
	m, ok := data.(map[string]any)
	if !ok {
		return nil
	}
	v, ok := m[key].(map[string]any)
	if !ok {
		return nil
	}
	return v
}

func getNested(data any, keys ...string) any {
	current := data
	for _, key := range keys {
		m, ok := current.(map[string]any)
		if !ok {
			return nil
		}
		current = m[key]
	}
	return current
}

func asString(value any) string {
	if value == nil {
		return ""
	}
	switch v := value.(type) {
	case string:
		return v
	default:
		return fmt.Sprint(v)
	}
}
