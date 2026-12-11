package indexer

import (
	"bytes"
	"compress/zlib"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type goldenWorld struct {
	currentLayout bool
	guilds        []goldenGuild
	bases         []goldenBase
	players       []goldenPlayer
}

type goldenGuild struct {
	id   int
	name string
}

type goldenBase struct {
	id, guild int
	name      string
	location  Coordinates
}

type goldenPlayer struct {
	id, guild, level int
	name             string
	corrupt          bool
}

func TestBuildGoldenWorlds(t *testing.T) {
	scenarios := []struct {
		name  string
		world goldenWorld
	}{
		{name: "empty-world", world: goldenWorld{}},
		{name: "multiple-guilds-and-bases", world: goldenWorld{
			guilds: []goldenGuild{{id: 2, name: "Fixture Grove"}, {id: 1, name: "Fixture Ridge"}},
			bases: []goldenBase{
				{id: 3, guild: 2, name: "Fixture Orchard", location: Coordinates{X: -25, Y: 110, Z: 6}},
				{id: 1, guild: 1, name: "Fixture Summit", location: Coordinates{X: 200, Y: -30, Z: 50}},
				{id: 2, guild: 1, name: "Fixture Quarry", location: Coordinates{X: 125, Y: 275, Z: 10}},
			},
			players: []goldenPlayer{
				{id: 2, guild: 2, name: "Fixture Rowan", level: 8},
				{id: 1, guild: 1, name: "Fixture Robin", level: 14},
			},
		}},
		{name: "corrupt-player-save", world: goldenWorld{
			currentLayout: true,
			guilds:        []goldenGuild{{id: 1, name: "Fixture Harbor"}},
			bases: []goldenBase{
				{id: 1, guild: 1, name: "Fixture Dock", location: Coordinates{X: 75, Y: -50, Z: 4}},
			},
			players: []goldenPlayer{
				{id: 1, guild: 1, name: "Fixture Ash", level: 3},
				{id: 2, guild: 1, name: "Fixture Birch", level: 7, corrupt: true},
				{id: 3, guild: 1, name: "Fixture Cedar", level: 11},
			},
		}},
	}

	for _, scenario := range scenarios {
		t.Run(scenario.name, func(t *testing.T) {
			root := t.TempDir()
			worldDir := filepath.Join(root, "FixtureWorld")
			writeGoldenWorld(t, worldDir, scenario.world)

			index, err := Build(root)
			if err != nil {
				t.Fatal(err)
			}
			if index.SourcePath != worldDir {
				t.Fatalf("Build resolved %q, want %q", index.SourcePath, worldDir)
			}
			// Keep entity order, warning text and the relative manifest paths
			// and sizes. Only host- and run-dependent metadata is replaced.
			index.SourcePath = "FixtureWorld"
			index.GeneratedAt = "2000-01-01T00:00:00Z"
			index.DurationMS = 0
			index.Snapshot.Fingerprint = "fixture-fingerprint"
			for i := range index.Snapshot.Files {
				if index.Snapshot.Files[i].Size <= 0 {
					t.Fatalf("expected positive file size for %s", index.Snapshot.Files[i].Path)
				}
				index.Snapshot.Files[i].Size = 0
				index.Snapshot.Files[i].MTime = 0
			}
			got, err := json.MarshalIndent(index, "", "  ")
			if err != nil {
				t.Fatal(err)
			}
			got = append(got, '\n')

			golden := filepath.Join("..", "..", "testdata", "golden", scenario.name+".json")
			if os.Getenv("PAL_UPDATE_GOLDENS") == "1" {
				if err := os.WriteFile(golden, got, 0o644); err != nil {
					t.Fatal(err)
				}
			}
			want, err := os.ReadFile(golden)
			if err != nil {
				t.Fatal(err)
			}
			want = bytes.ReplaceAll(want, []byte("\r\n"), []byte("\n"))
			if !bytes.Equal(got, want) {
				t.Fatalf("index JSON differs from %s\nwant:\n%s\ngot:\n%s", golden, want, got)
			}
		})
	}
}

func writeGoldenWorld(t *testing.T, worldDir string, world goldenWorld) {
	t.Helper()
	playersDir := filepath.Join(worldDir, "Players")
	if err := os.MkdirAll(playersDir, 0o700); err != nil {
		t.Fatal(err)
	}
	var level bytes.Buffer
	writeGoldenWorldHeader(t, &level)
	writeGoldenStruct(t, &level, "worldSaveData", "PalWorldSaveData", func(properties *bytes.Buffer) {
		writeGoldenMap(t, properties, "GroupSaveDataMap", "Guid", len(world.guilds), func(i int, entry *bytes.Buffer) {
			guild := world.guilds[i]
			entry.Write(parseFixtureGUID(t, goldenID(1, guild.id)))
			writeFString(t, entry, "GroupType")
			writeFString(t, entry, "EnumProperty")
			writeU64(t, entry, uint64(len("EPalGroupType::Guild")+5))
			writeFString(t, entry, "EPalGroupType")
			entry.WriteByte(0)
			writeFString(t, entry, "EPalGroupType::Guild")
			writeGoldenRawData(t, entry, goldenGuildRaw(t, guild, world))
			writeFString(t, entry, "None")
		})
		writeGoldenMap(t, properties, "BaseCampSaveData", "Guid", len(world.bases), func(i int, entry *bytes.Buffer) {
			base := world.bases[i]
			entry.Write(parseFixtureGUID(t, goldenID(2, base.id)))
			writeGoldenRawData(t, entry, goldenBaseRaw(t, base))
			writeFString(t, entry, "None")
		})
		writeGoldenMap(t, properties, "CharacterSaveParameterMap", "StructProperty", len(world.players), func(i int, entry *bytes.Buffer) {
			player := world.players[i]
			writeGUIDProperty(t, entry, "PlayerUId", goldenID(3, player.id))
			writeGUIDProperty(t, entry, "InstanceId", goldenID(4, player.id))
			writeFString(t, entry, "None")
			writeGoldenRawData(t, entry, goldenCharacterRaw(t, player))
			writeFString(t, entry, "None")
		})
		writeGoldenMap(t, properties, "ItemContainerSaveData", "StructProperty", len(world.players), func(i int, entry *bytes.Buffer) {
			player := world.players[i]
			writeGUIDProperty(t, entry, "ID", goldenID(5, player.id))
			writeFString(t, entry, "None")
			writeGoldenStruct(t, entry, "BelongInfo", "PalItemContainerBelongInfo", func(fields *bytes.Buffer) {
				writeGUIDProperty(t, fields, "GroupId", goldenID(1, player.guild))
				writeFString(t, fields, "None")
			})
			writeFString(t, entry, "None")
		})
		writeFString(t, properties, "None")
	})
	writeFString(t, &level, "None")
	writeU32(t, &level, 0)
	writeGoldenSave(t, filepath.Join(worldDir, "Level.sav"), level.Bytes(), world.currentLayout)
	for _, player := range world.players {
		path := filepath.Join(playersDir, strings.ReplaceAll(goldenID(3, player.id), "-", "")+".sav")
		if player.corrupt {
			if err := os.WriteFile(path, []byte("truncated"), 0o600); err != nil {
				t.Fatal(err)
			}
			continue
		}
		data := playerGVASFixture(t, map[string]string{"CommonContainerId": goldenID(5, player.id)})
		writeGoldenSave(t, path, data, false)
	}
}

func writeGoldenWorldHeader(t *testing.T, level *bytes.Buffer) {
	t.Helper()
	writeU32(t, level, 0x53415647) // GVAS
	writeI32(t, level, 3)
	writeI32(t, level, 0x20a)
	writeI32(t, level, 0x3f0)
	writeU16(t, level, 5)
	writeU16(t, level, 1)
	writeU16(t, level, 1)
	writeU32(t, level, 0)
	writeFString(t, level, "++UE5+Release-5.1")
	writeI32(t, level, 3)
	writeU32(t, level, 0)
	writeFString(t, level, "/Script/Pal.PalWorldSaveGame")
}

func goldenID(kind, id int) string {
	return fmt.Sprintf("%d0000000-0000-0000-0000-%012d", kind, id)
}

func goldenGuildRaw(t *testing.T, guild goldenGuild, world goldenWorld) []byte {
	t.Helper()
	var raw bytes.Buffer
	raw.Write(parseFixtureGUID(t, goldenID(1, guild.id)))
	writeFString(t, &raw, "fixture-internal")
	writeU32(t, &raw, 0) // Character handles.
	raw.WriteByte(0)     // Organization type.
	if world.currentLayout {
		writeU32(t, &raw, 0) // Leading bytes.
	}
	var bases []goldenBase
	for _, base := range world.bases {
		if base.guild == guild.id {
			bases = append(bases, base)
		}
	}
	writeU32(t, &raw, uint32(len(bases)))
	for _, base := range bases {
		raw.Write(parseFixtureGUID(t, goldenID(2, base.id)))
	}
	if world.currentLayout {
		writeI32(t, &raw, 0) // Unknown field in current layout.
	}
	writeI32(t, &raw, 1) // Base level.
	writeU32(t, &raw, 0) // Base camp map object points.
	writeFString(t, &raw, guild.name)
	if world.currentLayout {
		raw.Write(make([]byte, 16)) // Last member to modify the guild name.
		writeU32(t, &raw, 0)        // Guild markers.
		writeU32(t, &raw, 1)        // Roles allowed to access the guild chest.
		raw.WriteByte(1)
		writeI32(t, &raw, 0)
	}
	var members []goldenPlayer
	for _, player := range world.players {
		if player.guild == guild.id {
			members = append(members, player)
		}
	}
	if len(members) == 0 {
		raw.Write(make([]byte, 16))
	} else {
		raw.Write(parseFixtureGUID(t, goldenID(3, members[0].id)))
	}
	writeU32(t, &raw, uint32(len(members)))
	for _, player := range members {
		raw.Write(parseFixtureGUID(t, goldenID(3, player.id)))
		writeU64(t, &raw, 1_700_000_000+uint64(player.id))
		writeFString(t, &raw, player.name)
		if world.currentLayout {
			raw.WriteByte(1) // Guild role.
		}
	}
	if world.currentLayout {
		writeU32(t, &raw, 1) // Role permissions.
		raw.WriteByte(1)
		writeU32(t, &raw, 1)
		raw.WriteByte(7)
		writeU32(t, &raw, 0) // Trailing bytes.
	}
	return raw.Bytes()
}

func goldenBaseRaw(t *testing.T, base goldenBase) []byte {
	t.Helper()
	var raw bytes.Buffer
	raw.Write(parseFixtureGUID(t, goldenID(2, base.id)))
	writeFString(t, &raw, base.name)
	raw.WriteByte(0) // Base state.
	writeGoldenTransform(t, &raw, base.location)
	writeU32(t, &raw, 0x42c80000) // Area range, float32(100).
	raw.Write(parseFixtureGUID(t, goldenID(1, base.guild)))
	writeGoldenTransform(t, &raw, Coordinates{})
	raw.Write(make([]byte, 16)) // Owner map object.
	return raw.Bytes()
}

func goldenCharacterRaw(t *testing.T, player goldenPlayer) []byte {
	t.Helper()
	var raw bytes.Buffer
	writeGoldenStruct(t, &raw, "SaveParameter", "PalIndividualCharacterSaveParameter", func(fields *bytes.Buffer) {
		writeFString(t, fields, "IsPlayer")
		writeFString(t, fields, "BoolProperty")
		writeU64(t, fields, 0)
		fields.Write([]byte{1, 0}) // Value and optional GUID flag.
		writeFString(t, fields, "NickName")
		writeFString(t, fields, "StrProperty")
		writeU64(t, fields, uint64(len(player.name)+5))
		fields.WriteByte(0)
		writeFString(t, fields, player.name)
		writeFString(t, fields, "Level")
		writeFString(t, fields, "IntProperty")
		writeU64(t, fields, 4)
		fields.WriteByte(0)
		writeI32(t, fields, int32(player.level))
		writeFString(t, fields, "None")
	})
	writeFString(t, &raw, "None")
	writeU32(t, &raw, 0)
	raw.Write(parseFixtureGUID(t, goldenID(1, player.guild)))
	return raw.Bytes()
}

func writeGoldenTransform(t *testing.T, body *bytes.Buffer, location Coordinates) {
	t.Helper()
	for _, value := range []float64{0, 0, 0, 1, location.X, location.Y, location.Z, 1, 1, 1} {
		writeFloat64(t, body, value)
	}
}

func writeGoldenStruct(t *testing.T, out *bytes.Buffer, name, typeName string, build func(*bytes.Buffer)) {
	t.Helper()
	var value bytes.Buffer
	build(&value)
	writeFString(t, out, name)
	writeFString(t, out, "StructProperty")
	writeU64(t, out, uint64(value.Len()))
	writeFString(t, out, typeName)
	out.Write(make([]byte, 16))
	out.WriteByte(0)
	out.Write(value.Bytes())
}

func writeGoldenMap(t *testing.T, out *bytes.Buffer, name, keyType string, count int, build func(int, *bytes.Buffer)) {
	t.Helper()
	var value bytes.Buffer
	writeU32(t, &value, 0)
	writeU32(t, &value, uint32(count))
	for i := range count {
		build(i, &value)
	}
	writeFString(t, out, name)
	writeFString(t, out, "MapProperty")
	writeU64(t, out, uint64(value.Len()))
	writeFString(t, out, keyType)
	writeFString(t, out, "StructProperty")
	out.WriteByte(0)
	out.Write(value.Bytes())
}

func writeGoldenRawData(t *testing.T, body *bytes.Buffer, raw []byte) {
	t.Helper()
	writeFString(t, body, "RawData")
	writeFString(t, body, "ArrayProperty")
	writeU64(t, body, uint64(4+len(raw)))
	writeFString(t, body, "ByteProperty")
	body.WriteByte(0)
	writeU32(t, body, uint32(len(raw)))
	body.Write(raw)
}

func writeGoldenSave(t *testing.T, path string, gvas []byte, chunked bool) {
	t.Helper()
	payload := goldenZlib(t, gvas)
	var save bytes.Buffer
	if chunked {
		writeU32(t, &save, 0)
		writeU32(t, &save, 0)
		save.WriteString("CNK\x00")
	}
	writeU32(t, &save, uint32(len(gvas)))
	writeU32(t, &save, uint32(len(payload)))
	if chunked {
		save.WriteString("PlZ2")
		payload = goldenZlib(t, payload)
	} else {
		save.WriteString("PlZ1")
	}
	save.Write(payload)
	if err := os.WriteFile(path, save.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
}

func goldenZlib(t *testing.T, data []byte) []byte {
	t.Helper()
	var compressed bytes.Buffer
	// Stored blocks keep the snapshot's file sizes independent of compression
	// heuristics.
	writer, err := zlib.NewWriterLevel(&compressed, zlib.NoCompression)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := writer.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return compressed.Bytes()
}
