package gvas

import (
	"bytes"
	"encoding/binary"
	"math"
	"testing"
)

func FuzzRead(f *testing.F) {
	var fixture bytes.Buffer
	gvasHeader(&fixture)
	headerLen := fixture.Len()
	writeFuzzCharacterProperties(&fixture)
	u32(&fixture, 0) // trailer
	valid := fixture.Bytes()
	if _, err := Read(valid); err != nil {
		f.Fatalf("invalid GVAS seed: %v", err)
	}

	// The string length follows the fixed header: four i32s, three u16s,
	// and the u32 engine changelist. The custom format precedes its count.
	const branchOffset = 4*4 + 3*2 + 4
	branchLen := int(binary.LittleEndian.Uint32(valid[branchOffset:]))
	customCountOffset := branchOffset + 4 + branchLen + 4
	propertySizeOffset := headerLen + (4 + len("Level") + 1) + (4 + len("IntProperty") + 1)
	f.Add(valid)
	f.Add(characterRawGVASFixture())
	f.Add([]byte{})
	f.Add(valid[:branchOffset+2])
	f.Add(valid[:headerLen+1])
	f.Add(fuzzReplaceU32(valid, 0, 0))
	f.Add(fuzzReplaceU32(valid, 4, 2))
	f.Add(fuzzReplaceU32(valid, branchOffset, math.MaxInt32))
	f.Add(fuzzReplaceU32(valid, branchOffset, 1<<31)) // min int32 as a UTF-16 length
	f.Add(fuzzReplaceU32(valid, customCountOffset, math.MaxUint32))
	f.Add(fuzzReplaceU32(valid, propertySizeOffset, math.MaxUint32))

	f.Fuzz(func(t *testing.T, data []byte) {
		file, err := Read(data)
		if err == nil && (file == nil || file.Properties == nil || file.TrailerLen < 0 || file.TrailerLen > len(data)) {
			t.Fatal("Read returned an invalid successful result")
		}
	})
}

func FuzzDecodeCharacterRaw(f *testing.F) {
	var fixture bytes.Buffer
	writeFuzzCharacterProperties(&fixture)
	propertiesLen := fixture.Len()
	fixture.Write([]byte{1, 2, 3, 4})
	writeFixtureGUID(&fixture, 1)
	valid := fixture.Bytes()
	if _, err := DecodeCharacterRaw(valid); err != nil {
		f.Fatalf("invalid character seed: %v", err)
	}
	f.Add(valid)
	f.Add([]byte{})
	f.Add(valid[:propertiesLen-1])
	f.Add(valid[:len(valid)-1]) // partial optional group GUID
	f.Add(fuzzReplaceU32(valid, 0, math.MaxInt32))

	f.Fuzz(func(t *testing.T, data []byte) {
		raw, err := DecodeCharacterRaw(data)
		if err == nil && raw["object"] == nil {
			t.Fatal("DecodeCharacterRaw returned no property object on success")
		}
	})
}

func FuzzDecodeBaseCampRaw(f *testing.F) {
	var fixture bytes.Buffer
	writeFixtureGUID(&fixture, 1)
	nameOffset := fixture.Len()
	fstring(&fixture, "Camp")
	fixture.WriteByte(1) // state
	writeFuzzTransform(&fixture)
	u32(&fixture, math.Float32bits(125)) // area range
	writeFixtureGUID(&fixture, 17)
	writeFuzzTransform(&fixture)
	writeFixtureGUID(&fixture, 33)
	valid := fixture.Bytes()
	if _, err := DecodeBaseCampRaw(valid); err != nil {
		f.Fatalf("invalid base camp seed: %v", err)
	}
	f.Add(valid)
	f.Add([]byte{})
	f.Add(valid[:len(valid)-1])
	f.Add(fuzzReplaceU32(valid, nameOffset, math.MaxInt32))
	f.Add(fuzzReplaceU32(valid, nameOffset, 1<<31))

	f.Fuzz(func(t *testing.T, data []byte) {
		raw, err := DecodeBaseCampRaw(data)
		if err == nil && len(data) != 0 && raw["id"] == nil {
			t.Fatal("DecodeBaseCampRaw returned no camp ID on success")
		}
	})
}

func FuzzDecodeGroupRaw(f *testing.F) {
	const guild = "EPalGroupType::Guild"
	const organization = "EPalGroupType::Organization"
	var fixture bytes.Buffer
	writeFixtureGUID(&fixture, 1)
	nameOffset := fixture.Len()
	fstring(&fixture, "Group")
	handleCountOffset := fixture.Len()
	u32(&fixture, 0) // no character handles
	header := bytes.Clone(fixture.Bytes())

	fixture.WriteByte(1) // org type
	fixture.Write(make([]byte, 12))
	f.Add(bytes.Clone(fixture.Bytes()), organization)
	fixture.Truncate(len(header) + 1)
	u32(&fixture, 0) // leading bytes
	u32(&fixture, 0) // no base IDs
	i32(&fixture, 0) // unknown
	i32(&fixture, 1) // base level
	u32(&fixture, 0) // no base camp points
	fstring(&fixture, "Guild")
	writeZeroGUID(&fixture) // last name modifier
	u32(&fixture, 0)        // no markers
	u32(&fixture, 0)        // no chest roles
	i32(&fixture, 0)        // unknown
	writeZeroGUID(&fixture) // admin ID
	u32(&fixture, 0)        // no players
	u32(&fixture, 0)        // no role permissions
	u32(&fixture, 0)        // trailing bytes
	valid := fixture.Bytes()
	if raw, err := DecodeGroupRaw(valid, guild); err != nil || raw["role_permissions"] == nil {
		f.Fatalf("invalid guild seed: %v", err)
	}
	f.Add(valid, guild)
	f.Add(header, "") // common header for an unrecognized group type
	f.Add([]byte{}, guild)
	f.Add(valid[:len(valid)-1], guild)
	f.Add(fuzzReplaceU32(valid, nameOffset, math.MaxInt32), guild)
	f.Add(fuzzReplaceU32(valid, handleCountOffset, 1_000_000), guild)

	f.Fuzz(func(t *testing.T, data []byte, groupType string) {
		value, err := decodeGroupRaw(data, groupType)
		if err != nil {
			return
		}
		raw, ok := value.(map[string]any)
		if !ok || raw["group_type"] != groupType {
			t.Fatal("decodeGroupRaw returned an invalid group on success")
		}
	})
}

func writeFuzzCharacterProperties(fixture *bytes.Buffer) {
	propertyTag(fixture, "Level", "IntProperty", 4)
	fixture.WriteByte(0) // no optional GUID
	i32(fixture, 5)
	fstring(fixture, "None")
}

func writeFuzzTransform(fixture *bytes.Buffer) {
	for _, value := range []float64{0, 0, 0, 1, 0, 0, 0, 1, 1, 1} {
		writeF64(fixture, value)
	}
}

func fuzzReplaceU32(data []byte, offset int, value uint32) []byte {
	mutated := bytes.Clone(data)
	binary.LittleEndian.PutUint32(mutated[offset:], value)
	return mutated
}
