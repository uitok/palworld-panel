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

// propertyTag writes the fixed part every property shares before its value.
func propertyTag(b *bytes.Buffer, name, typeName string, size uint64) {
	fstring(b, name)
	fstring(b, typeName)
	binary.Write(b, binary.LittleEndian, size)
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
	propertyTag(&b, "Pal", "ArrayProperty", 8)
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
	propertyTag(&b, "Pal", "SetProperty", 4)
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
			propertyTag(b, "Pal", "SetProperty", 4)
			fstring(b, "IntProperty")
			b.WriteByte(0)
			u32(b, 0) // termination type
			u32(b, 1000000)
		}},
		{name: "map", want: "map count 1000000 exceeds", body: func(b *bytes.Buffer) {
			propertyTag(b, "Pal", "MapProperty", 4)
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
