package gvas

import (
	"bytes"
	"encoding/binary"
	"testing"
)

func TestReadKeepsSiblingsAfterCharacterRawWarning(t *testing.T) {
	data := characterRawGVASFixture()
	file, err := Read(data)
	if err != nil {
		t.Fatal(err)
	}
	world := boundaryPropertyValue(t, file.Properties, "worldSaveData").(map[string]any)
	entries := boundaryPropertyValue(t, world, "CharacterSaveParameterMap").([]any)
	if len(entries) != 1 {
		t.Fatalf("expected one character entry, got %d", len(entries))
	}
	entry := entries[0].(map[string]any)["value"].(map[string]any)
	raw := boundaryPropertyValue(t, entry, "RawData").(map[string]any)
	character, ok := raw["object"].(map[string]any)
	if !ok {
		t.Fatalf("expected decoded character properties, got %#v", raw)
	}
	if boundaryPropertyValue(t, character, "Level") != 5 || boundaryPropertyValue(t, file.Properties, "WorldLevel") != 9 {
		t.Fatalf("unexpected properties after raw warning: %#v", file.Properties)
	}
	if len(file.Warnings) != 1 {
		t.Fatalf("expected one raw warning, got %#v", file.Warnings)
	}
	warning := file.Warnings[0]
	wantOffset := bytes.Index(data, []byte("FutureField")) - 4 // FString length precedes the name.
	if warning.Code != "unsupported_property" || warning.Path != ".worldSaveData.CharacterSaveParameterMap.Value.RawData.FutureField" ||
		warning.Offset != wantOffset || warning.Size != 3 {
		t.Fatalf("unexpected raw warning: %#v, want offset %d", warning, wantOffset)
	}
}

func characterRawGVASFixture() []byte {
	var raw bytes.Buffer
	propertyTag(&raw, "FutureField", "FutureProperty", 3)
	raw.WriteByte(0)
	raw.Write([]byte{1, 2, 3})
	writeBoundaryInt(&raw, "Level", 5)
	fstring(&raw, "None")
	u32(&raw, 0) // four bytes preceding the group ID
	writeZeroGUID(&raw)

	var entries bytes.Buffer
	u32(&entries, 0) // removal count
	u32(&entries, 1) // entry count
	fstring(&entries, "None")
	propertyTag(&entries, "RawData", "ArrayProperty", 4+uint32(raw.Len()))
	fstring(&entries, "ByteProperty")
	entries.WriteByte(0)
	u32(&entries, uint32(raw.Len()))
	entries.Write(raw.Bytes())
	fstring(&entries, "None")

	var world bytes.Buffer
	propertyTag(&world, "CharacterSaveParameterMap", "MapProperty", uint32(entries.Len()))
	fstring(&world, "StructProperty")
	fstring(&world, "StructProperty")
	world.WriteByte(0)
	world.Write(entries.Bytes())
	fstring(&world, "None")

	var file bytes.Buffer
	gvasHeader(&file)
	propertyTag(&file, "worldSaveData", "StructProperty", uint32(world.Len()))
	fstring(&file, "PalWorldSaveData")
	writeZeroGUID(&file)
	file.WriteByte(0)
	file.Write(world.Bytes())
	writeBoundaryInt(&file, "WorldLevel", 9)
	fstring(&file, "None")
	return file.Bytes()
}

func TestDecodeCurrentGuildRawWithRoles(t *testing.T) {
	var body bytes.Buffer
	groupID := writeFixtureGUID(&body, 1)
	fstring(&body, "fixture-internal")
	u32(&body, 0) // character handles
	body.WriteByte(0)
	u32(&body, 0) // leading bytes
	u32(&body, 1)
	baseID := writeFixtureGUID(&body, 17)
	i32(&body, 0)
	i32(&body, 1)
	u32(&body, 1)
	pointID := writeFixtureGUID(&body, 33)
	fstring(&body, "Fixture Guild")
	writeZeroGUID(&body)
	u32(&body, 0) // guild markers
	u32(&body, 2)
	body.Write([]byte{2, 3})
	i32(&body, 0)
	playerID := writeFixtureGUID(&body, 49)
	u32(&body, 1)
	body.Write(fixtureGUIDBytes(49))
	writeI64(&body, 123456)
	fstring(&body, "Fixture Player")
	body.WriteByte(1)
	u32(&body, 1)
	body.WriteByte(2)
	u32(&body, 2)
	body.Write([]byte{3, 7})
	u32(&body, 0)

	raw, err := DecodeGroupRaw(body.Bytes(), "EPalGroupType::Guild")
	if err != nil {
		t.Fatal(err)
	}
	if raw["group_id"] != groupID || raw["guild_name"] != "Fixture Guild" || raw["admin_player_uid"] != playerID {
		t.Fatalf("unexpected guild identity fields: %#v", raw)
	}
	bases := raw["base_ids"].([]any)
	points := raw["map_object_instance_ids_base_camp_points"].([]any)
	players := raw["players"].([]any)
	if len(bases) != 1 || bases[0] != baseID || len(points) != 1 || points[0] != pointID || len(players) != 1 {
		t.Fatalf("current guild relationships were not decoded: %#v", raw)
	}
	player := players[0].(map[string]any)
	if player["role"] != 1 {
		t.Fatalf("expected guild role 1, got %#v", player)
	}
}

func TestDecodeCharacterRawPreservesV11FieldsAndUnknownBytes(t *testing.T) {
	var raw bytes.Buffer
	writeBoundaryInt(&raw, "Level", 42)
	writeBoundaryInt(&raw, "V11RecruitableTowerBoss", 1)
	fstring(&raw, "None")
	raw.Write([]byte{7, 8, 9, 10})
	writeFixtureGUID(&raw, 121)
	raw.Write([]byte{0xaa, 0xbb, 0xcc})

	decoded, err := DecodeCharacterRaw(raw.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	object := decoded["object"].(map[string]any)
	if boundaryPropertyValue(t, object, "Level") != 42 ||
		boundaryPropertyValue(t, object, "V11RecruitableTowerBoss") != 1 {
		t.Fatalf("new character fields were not decoded: %#v", decoded)
	}
	if got := decoded["unknown_bytes"].([]any); len(got) != 4 || got[0] != 7 || got[3] != 10 {
		t.Fatalf("unexpected unknown bytes: %#v", decoded["unknown_bytes"])
	}
	if got := decoded["trailing_unparsed_data"].([]any); len(got) != 3 || got[0] != 0xaa {
		t.Fatalf("unexpected character trailing bytes: %#v", decoded["trailing_unparsed_data"])
	}
}

func TestDecodeBaseCampRawPreservesTrailingBytes(t *testing.T) {
	var raw bytes.Buffer
	writeZeroGUID(&raw)
	fstring(&raw, "v11-base")
	raw.WriteByte(1)
	for range 10 {
		writeF64(&raw, 0)
	}
	// Area range is float32, while the transforms above are float64.
	var area [4]byte
	binary.LittleEndian.PutUint32(area[:], 0x42c80000)
	raw.Write(area[:])
	writeZeroGUID(&raw)
	for range 10 {
		writeF64(&raw, 0)
	}
	writeZeroGUID(&raw)
	raw.Write([]byte{0xde, 0xad, 0xbe, 0xef})

	decoded, err := DecodeBaseCampRaw(raw.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	if decoded["name"] != "v11-base" {
		t.Fatalf("unexpected base camp: %#v", decoded)
	}
	if got := decoded["trailing_unparsed_data"].([]any); len(got) != 4 || got[0] != 0xde {
		t.Fatalf("unexpected base camp trailing bytes: %#v", decoded["trailing_unparsed_data"])
	}
}

func TestDecodeCurrentOrganizationRawPreservesExtension(t *testing.T) {
	var raw bytes.Buffer
	writeZeroGUID(&raw)
	fstring(&raw, "organization")
	u32(&raw, 0) // individual character handles
	raw.WriteByte(2)
	raw.Write(make([]byte, 12))
	raw.Write([]byte{1, 2, 3, 4})

	decoded, err := DecodeGroupRaw(raw.Bytes(), "EPalGroupType::Organization")
	if err != nil {
		t.Fatal(err)
	}
	if decoded["org_type"] != 2 {
		t.Fatalf("unexpected organization type: %#v", decoded)
	}
	if got := decoded["trailing_unparsed_data"].([]any); len(got) != 4 || got[0] != 1 {
		t.Fatalf("unexpected organization extension: %#v", decoded)
	}
}

func TestDecodeCurrentGuildRawPreservesExtension(t *testing.T) {
	var body bytes.Buffer
	writeZeroGUID(&body)
	fstring(&body, "guild")
	u32(&body, 0)
	body.WriteByte(0)
	body.Write(make([]byte, 4))
	u32(&body, 0)
	i32(&body, 0)
	i32(&body, 1)
	u32(&body, 0)
	fstring(&body, "Guild")
	writeZeroGUID(&body)
	u32(&body, 0)
	u32(&body, 0)
	i32(&body, 0)
	writeZeroGUID(&body)
	u32(&body, 0)
	u32(&body, 0)
	body.Write(make([]byte, 4))
	body.Write([]byte{0xf1, 0xf2})

	decoded, err := DecodeGroupRaw(body.Bytes(), "EPalGroupType::Guild")
	if err != nil {
		t.Fatal(err)
	}
	if got := decoded["trailing_unparsed_data"].([]any); len(got) != 2 || got[0] != 0xf1 {
		t.Fatalf("unexpected guild extension: %#v", decoded)
	}
}

func TestDecodeOneDotZeroContainerSlots(t *testing.T) {
	var character bytes.Buffer
	writeZeroGUID(&character)
	instanceID := writeFixtureGUID(&character, 65)
	character.WriteByte(0)
	character.Write(make([]byte, 5))

	characterRaw, err := DecodeCharacterContainerSlotRaw(character.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	if characterRaw["instance_id"] != instanceID {
		t.Fatalf("unexpected character instance: %#v", characterRaw)
	}

	var item bytes.Buffer
	i32(&item, 2)
	i32(&item, 7)
	fstring(&item, "Stone")
	writeFixtureGUID(&item, 81)
	writeFixtureGUID(&item, 97)
	item.Write([]byte{1, 2, 3, 4})

	itemRaw, err := DecodeItemContainerSlotRaw(item.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	itemValue := itemRaw["item"].(map[string]any)
	if itemRaw["slot_index"] != 2 || itemRaw["count"] != 7 || itemValue["static_id"] != "Stone" {
		t.Fatalf("unexpected item slot: %#v", itemRaw)
	}
}

func TestDecodeOneDotZeroMapObjectModelPrefix(t *testing.T) {
	var body bytes.Buffer
	instanceID := writeFixtureGUID(&body, 113)
	writeFixtureGUID(&body, 129)
	baseID := writeFixtureGUID(&body, 145)
	groupID := writeFixtureGUID(&body, 161)
	i32(&body, 20000)
	i32(&body, 20000)
	for _, value := range []float64{0, 0, 0, 1, 100, 200, 300, 1, 1, 1} {
		writeF64(&body, value)
	}
	body.Write(make([]byte, 32))

	raw, err := DecodeMapObjectModelRaw(body.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	if raw["instance_id"] != instanceID || raw["base_camp_id_belong_to"] != baseID || raw["group_id_belong_to"] != groupID {
		t.Fatalf("unexpected map object IDs: %#v", raw)
	}
	transform := raw["initial_transform_cache"].(map[string]any)
	translation := transform["translation"].(map[string]any)
	if translation["x"] != float64(100) || translation["y"] != float64(200) || translation["z"] != float64(300) {
		t.Fatalf("unexpected map object transform: %#v", transform)
	}
}

func fixtureGUIDBytes(seed byte) []byte {
	out := make([]byte, 16)
	for i := range out {
		out[i] = seed + byte(i)
	}
	return out
}

func writeFixtureGUID(body *bytes.Buffer, seed byte) string {
	value := fixtureGUIDBytes(seed)
	body.Write(value)
	return formatGUID(value)
}

func writeZeroGUID(body *bytes.Buffer) {
	body.Write(make([]byte, 16))
}

func writeI64(body *bytes.Buffer, value int64) {
	_ = binary.Write(body, binary.LittleEndian, value)
}

func writeF64(body *bytes.Buffer, value float64) {
	_ = binary.Write(body, binary.LittleEndian, value)
}
