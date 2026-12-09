package gvas

import (
	"bytes"
	"encoding/binary"
	"strings"
	"testing"
)

func TestReadMinimalGVAS(t *testing.T) {
	var b bytes.Buffer
	u32(&b, 0x53415647)
	i32(&b, 3)
	i32(&b, 0x20a)
	i32(&b, 0x3f0)
	u16(&b, 5)
	u16(&b, 1)
	u16(&b, 1)
	u32(&b, 0)
	fstring(&b, "++UE5+Release-5.1")
	i32(&b, 3)
	u32(&b, 0)
	fstring(&b, "/Script/Pal.PalWorldSaveGame")
	fstring(&b, "None")
	u32(&b, 0)

	file, err := Read(b.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	if file.Header.SaveGameVersion != 3 {
		t.Fatalf("unexpected save game version: %d", file.Header.SaveGameVersion)
	}
	if len(file.Properties) != 0 {
		t.Fatalf("expected no properties, got %d", len(file.Properties))
	}
}

func i32(b *bytes.Buffer, v int32)  { binary.Write(b, binary.LittleEndian, v) }
func u16(b *bytes.Buffer, v uint16) { binary.Write(b, binary.LittleEndian, v) }
func u32(b *bytes.Buffer, v uint32) { binary.Write(b, binary.LittleEndian, v) }

func fstring(b *bytes.Buffer, s string) {
	i32(b, int32(len(s)+1))
	b.WriteString(s)
	b.WriteByte(0)
}

// gvasHeader writes the same header as TestReadMinimalGVAS so the property
// tests only need to append a property list.
func gvasHeader(b *bytes.Buffer) {
	u32(b, 0x53415647)
	i32(b, 3)
	i32(b, 0x20a)
	i32(b, 0x3f0)
	u16(b, 5)
	u16(b, 1)
	u16(b, 1)
	u32(b, 0)
	fstring(b, "++UE5+Release-5.1")
	i32(b, 3)
	u32(b, 0)
	fstring(b, "/Script/Pal.PalWorldSaveGame")
}

// propertyTag writes the size and the zero array index before tag metadata.
func propertyTag(b *bytes.Buffer, name, typeName string, size uint32) {
	fstring(b, name)
	fstring(b, typeName)
	u32(b, size)
	u32(b, 0)
}

func TestReadRejectsArrayCountThatCannotFit(t *testing.T) {
	// Five million elements cannot exist when no bytes follow the count. The
	// count is below the fixed "unreasonable" ceiling, so only comparing it
	// with the remaining bytes rejects it before a slice is reserved.
	var b bytes.Buffer
	gvasHeader(&b)
	propertyTag(&b, "Pal", "ArrayProperty", 4)
	fstring(&b, "IntProperty")
	b.WriteByte(0) // no optional guid
	u32(&b, 5_000_000)
	fstring(&b, "None")

	file, err := Read(b.Bytes())
	if err == nil {
		t.Fatalf("expected an error for an impossible array count, got %#v", file)
	}
	if !strings.Contains(err.Error(), "array count 5000000 exceeds the") || !strings.HasSuffix(err.Error(), "bytes remaining") {
		t.Fatalf("error should name the impossible count: %v", err)
	}
}

func TestReadAcceptsArrayCountBackedByData(t *testing.T) {
	// The same shape with a count the remaining bytes can hold still parses,
	// so the bound rejects only what is certainly malformed.
	var b bytes.Buffer
	gvasHeader(&b)
	propertyTag(&b, "Pal", "ArrayProperty", 12)
	fstring(&b, "IntProperty")
	b.WriteByte(0)
	u32(&b, 2)
	i32(&b, 3)
	i32(&b, 7)
	fstring(&b, "None")

	file, err := Read(b.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	values, ok := file.Properties["Pal"].(map[string]any)["value"].(map[string]any)["values"].([]any)
	if !ok || len(values) != 2 || values[0] != 3 || values[1] != 7 {
		t.Fatalf("valid int array decoded incorrectly: %#v", file.Properties["Pal"])
	}
}

func TestReadRejectsSetCountLargerThanRemainingBytes(t *testing.T) {
	// SetProperty had no ceiling at all, so a forged count used to reserve a
	// slice of count elements before a single element was read.
	var b bytes.Buffer
	gvasHeader(&b)
	propertyTag(&b, "Pal", "SetProperty", 8)
	fstring(&b, "IntProperty")
	b.WriteByte(0)
	u32(&b, 0) // termination type
	u32(&b, 0xFFFFFFFF)
	fstring(&b, "None")

	file, err := Read(b.Bytes())
	if err == nil {
		t.Fatalf("expected an error for an impossible set count, got %#v", file)
	}
	if !strings.Contains(err.Error(), "set count 4294967295 exceeds the") || !strings.HasSuffix(err.Error(), "bytes remaining") {
		t.Fatalf("error should name the impossible count: %v", err)
	}
}

func TestReadRejectsSetAndMapCountsThatCannotFit(t *testing.T) {
	tests := []struct {
		name string
		body func(*bytes.Buffer)
		want string
	}{
		{name: "set", want: "set count 1000000 exceeds", body: func(b *bytes.Buffer) {
			propertyTag(b, "Pal", "SetProperty", 8)
			fstring(b, "IntProperty")
			b.WriteByte(0)
			u32(b, 0) // termination type
			u32(b, 1000000)
		}},
		{name: "map", want: "map count 1000000 exceeds", body: func(b *bytes.Buffer) {
			propertyTag(b, "Pal", "MapProperty", 8)
			fstring(b, "Guid")
			fstring(b, "IntProperty")
			b.WriteByte(0)
			u32(b, 0) // termination type
			u32(b, 1000000)
		}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			var b bytes.Buffer
			gvasHeader(&b)
			test.body(&b)
			fstring(&b, "None")

			file, err := Read(b.Bytes())
			if err == nil {
				t.Fatalf("expected an error for an impossible %s count, got %#v", test.name, file)
			}
			if !strings.Contains(err.Error(), test.want) {
				t.Fatalf("error should name the impossible count: %v", err)
			}
		})
	}
}

func TestReadRejectsCustomVersionCountThatCannotFit(t *testing.T) {
	// The header claims versions but the file ends right after the count.
	var b bytes.Buffer
	u32(&b, 0x53415647)
	i32(&b, 3)
	i32(&b, 0x20a)
	i32(&b, 0x3f0)
	u16(&b, 5)
	u16(&b, 1)
	u16(&b, 1)
	u32(&b, 0)
	fstring(&b, "++UE5+Release-5.1")
	i32(&b, 3)
	u32(&b, 100000)

	file, err := Read(b.Bytes())
	if err == nil {
		t.Fatalf("expected an error for an impossible custom version count, got %#v", file)
	}
	if !strings.Contains(err.Error(), "custom version count 100000 exceeds") {
		t.Fatalf("error should name the impossible count: %v", err)
	}
}

func TestTArrayRejectsCountThatCannotFit(t *testing.T) {
	// Below the fixed ceiling, so only the remaining-bytes comparison applies.
	data := make([]byte, 4)
	binary.LittleEndian.PutUint32(data, 8_000_000)
	if _, err := NewReader(data).TArray(readGUIDAny); err == nil {
		t.Fatal("expected an error for an array count larger than the remaining bytes")
	} else if !strings.Contains(err.Error(), "array count 8000000 exceeds the 0 bytes remaining") {
		t.Fatalf("error should name the impossible count: %v", err)
	}
}

func TestFStringRejectsMinInt32LengthWithoutOverflow(t *testing.T) {
	// Negating math.MinInt32 in int32 stays negative, which used to skip the
	// size guard. The widened negation rejects it explicitly.
	data := make([]byte, 4)
	binary.LittleEndian.PutUint32(data, 0x80000000)
	_, err := NewReader(data).FString()
	if err == nil {
		t.Fatal("expected an error for a UTF-16 length of math.MinInt32")
	}
	if !strings.Contains(err.Error(), "utf16 fstring is too large") {
		t.Fatalf("error should report the oversized length: %v", err)
	}
}

func TestReadKeepsSiblingAfterUnsupportedProperties(t *testing.T) {
	var b bytes.Buffer
	gvasHeader(&b)
	unknownOffset := b.Len()
	propertyTag(&b, "Extra", "FutureProperty", 3)
	b.WriteByte(1)
	b.Write(make([]byte, 16)) // the optional property GUID is outside the size
	b.Write([]byte{1, 2, 3})

	structOffset := b.Len()
	propertyTag(&b, "ExtraStruct", "StructProperty", 6)
	fstring(&b, "FutureNativeStruct")
	b.Write(make([]byte, 16))
	b.WriteByte(0)
	b.Write([]byte{4, 0, 0, 0, 'x', 0}) // cannot form a tagged property list

	propertyTag(&b, "Ready", "BoolProperty", 0)
	b.WriteByte(1) // bool value lives in the tag, not the payload
	b.WriteByte(0)
	writeBoundaryInt(&b, "Level", 17)
	fstring(&b, "None")
	u32(&b, 0)

	file, err := Read(b.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	if len(file.Properties) != 2 || boundaryPropertyValue(t, file.Properties, "Ready") != true ||
		boundaryPropertyValue(t, file.Properties, "Level") != 17 || file.TrailerLen != 4 {
		t.Fatalf("unexpected properties or trailer: %#v", file)
	}
	if len(file.Warnings) != 2 {
		t.Fatalf("expected two structured warnings, got %#v", file.Warnings)
	}
	unknown, structure := file.Warnings[0], file.Warnings[1]
	if unknown.Code != "unsupported_property" || unknown.Path != ".Extra" ||
		unknown.PropertyType != "FutureProperty" || unknown.Offset != unknownOffset || unknown.Size != 3 {
		t.Fatalf("unexpected property warning: %#v", unknown)
	}
	if structure.Code != "unsupported_struct" || structure.Path != ".ExtraStruct" ||
		structure.StructType != "FutureNativeStruct" || structure.Offset != structOffset || structure.Size != 6 {
		t.Fatalf("unexpected struct warning: %#v", structure)
	}
}

func TestReadEnforcesPropertySize(t *testing.T) {
	for _, tc := range []struct {
		name string
		size uint32
		want string
	}{
		{"short", 3, "read past end"},
		{"long", 5, "bytes unread"},
		{"oversized", 0xffffffff, "exceeds the"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var b bytes.Buffer
			gvasHeader(&b)
			propertyTag(&b, "Level", "IntProperty", tc.size)
			b.WriteByte(0)
			i32(&b, 42)
			fstring(&b, "None")
			if _, err := Read(b.Bytes()); err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("expected a property boundary error, got %v", err)
			}
		})
	}
}

func TestReadUsesSizeSeparatelyFromArrayIndex(t *testing.T) {
	var b bytes.Buffer
	gvasHeader(&b)
	fstring(&b, "Level")
	fstring(&b, "IntProperty")
	u32(&b, 4)
	u32(&b, 2) // static array index, not the high bits of the payload size
	b.WriteByte(0)
	i32(&b, 42)
	fstring(&b, "None")
	file, err := Read(b.Bytes())
	if err != nil || boundaryPropertyValue(t, file.Properties, "Level") != 42 {
		t.Fatalf("array index changed the payload boundary: %v", err)
	}
}

func TestReadSkipsUnsupportedSoftObjectPath(t *testing.T) {
	var b, value bytes.Buffer
	gvasHeader(&b)
	fstring(&value, "/Fixture/Asset")
	fstring(&value, "Subobject")
	propertyTag(&b, "Reference", "SoftObjectProperty", uint32(value.Len()))
	b.WriteByte(0)
	b.Write(value.Bytes())
	writeBoundaryInt(&b, "Level", 42)
	fstring(&b, "None")

	file, err := Read(b.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	if len(file.Warnings) != 1 || file.Warnings[0].PropertyType != "SoftObjectProperty" ||
		boundaryPropertyValue(t, file.Properties, "Level") != 42 {
		t.Fatalf("expected a warning and intact sibling, got %#v", file)
	}
}

func TestReadLimitsPropertyNesting(t *testing.T) {
	var properties bytes.Buffer
	fstring(&properties, "None")
	for range maxPropertyDepth {
		inside := properties.Bytes()
		properties = bytes.Buffer{}
		propertyTag(&properties, "Nested", "StructProperty", uint32(len(inside)))
		fstring(&properties, "StructProperty")
		properties.Write(make([]byte, 16))
		properties.WriteByte(0)
		properties.Write(inside)
		fstring(&properties, "None")
	}
	var b bytes.Buffer
	gvasHeader(&b)
	b.Write(properties.Bytes())
	if _, err := Read(b.Bytes()); err == nil || !strings.Contains(err.Error(), "property nesting exceeds") {
		t.Fatalf("expected a nesting limit error, got %v", err)
	}
}

func TestReadSkipsSelectedWorldSections(t *testing.T) {
	data := boundaryWorldFixture(1 << 20)
	full, err := Read(data)
	if err != nil {
		t.Fatal(err)
	}
	fullWorld := boundaryPropertyValue(t, full.Properties, "worldSaveData").(map[string]any)
	if _, ok := fullWorld["FoliageGridSaveDataMap"]; !ok {
		t.Fatal("default Read did not decode foliage")
	}

	filtered, err := ReadWithOptions(data, ReadOptions{SkipProperty: skipFixtureFoliage})
	if err != nil {
		t.Fatal(err)
	}
	world := boundaryPropertyValue(t, filtered.Properties, "worldSaveData").(map[string]any)
	if len(world) != 1 || boundaryPropertyValue(t, world, "Level") != 9 || len(filtered.Warnings) != 0 {
		t.Fatalf("filter touched a sibling or emitted a warning: %#v", filtered)
	}
}

func BenchmarkReadWorldSections(b *testing.B) {
	data := boundaryWorldFixture(1 << 20)
	for _, c := range []struct {
		name    string
		options ReadOptions
	}{
		{"full", ReadOptions{}},
		{"filtered", ReadOptions{SkipProperty: skipFixtureFoliage}},
	} {
		b.Run(c.name, func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				if _, err := ReadWithOptions(data, c.options); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}

func boundaryWorldFixture(byteCount int) []byte {
	var world bytes.Buffer
	propertyTag(&world, "FoliageGridSaveDataMap", "ArrayProperty", 4+uint32(byteCount))
	fstring(&world, "ByteProperty")
	world.WriteByte(0)
	u32(&world, uint32(byteCount))
	world.Write(make([]byte, byteCount))
	writeBoundaryInt(&world, "Level", 9)
	fstring(&world, "None")

	var b bytes.Buffer
	gvasHeader(&b)
	propertyTag(&b, "worldSaveData", "StructProperty", uint32(world.Len()))
	fstring(&b, "PalWorldSaveData")
	b.Write(make([]byte, 16))
	b.WriteByte(0)
	b.Write(world.Bytes())
	fstring(&b, "None")
	return b.Bytes()
}

func skipFixtureFoliage(path string) bool {
	return path == ".worldSaveData.FoliageGridSaveDataMap"
}

func writeBoundaryInt(b *bytes.Buffer, name string, value int32) {
	propertyTag(b, name, "IntProperty", 4)
	b.WriteByte(0)
	i32(b, value)
}

func boundaryPropertyValue(t *testing.T, props map[string]any, name string) any {
	t.Helper()
	prop, ok := props[name].(map[string]any)
	if !ok {
		t.Fatalf("missing property %q in %#v", name, props)
	}
	return prop["value"]
}
