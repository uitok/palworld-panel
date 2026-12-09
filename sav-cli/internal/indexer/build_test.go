package indexer

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestBuildSkipsUnusedWorldSectionsAndKeepsMapObjects(t *testing.T) {
	dir := t.TempDir()
	var level bytes.Buffer
	writeGoldenWorldHeader(t, &level)
	writeGoldenStruct(t, &level, "worldSaveData", "PalWorldSaveData", func(world *bytes.Buffer) {
		// This unused section has a complete envelope and an invalid body.
		// Build can succeed only if it skips the value before reading its count.
		writeFString(t, world, "FoliageGridSaveDataMap")
		writeFString(t, world, "ArrayProperty")
		writeU64(t, world, 4)
		writeFString(t, world, "ByteProperty")
		world.WriteByte(0)
		writeU32(t, world, 1024)

		var objects bytes.Buffer
		writeU32(t, &objects, 1)
		writeGoldenStruct(t, &objects, "MapObjectSaveData", "PalMapObjectSaveData", func(object *bytes.Buffer) {
			writeFString(t, object, "Extra")
			writeFString(t, object, "FutureProperty")
			writeU64(t, object, 1)
			object.Write([]byte{0, 1}) // optional GUID flag and opaque payload
			writeGUIDProperty(t, object, "MapObjectInstanceId", goldenID(6, 1))
			writeGoldenStruct(t, object, "WorldLocation", "Vector", func(location *bytes.Buffer) {
				for _, coord := range []float64{12, 34, 56} {
					writeFloat64(t, location, coord)
				}
			})
			writeFString(t, object, "None")
		})
		writeFString(t, world, "MapObjectSaveData")
		writeFString(t, world, "ArrayProperty")
		writeU64(t, world, uint64(objects.Len()))
		writeFString(t, world, "StructProperty")
		world.WriteByte(0)
		world.Write(objects.Bytes())
		writeFString(t, world, "None")
	})
	writeFString(t, &level, "None")
	writeGoldenSave(t, filepath.Join(dir, "Level.sav"), level.Bytes(), false)

	index, err := Build(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(index.MapEntities) != 1 || index.MapEntities[0].ID != goldenID(6, 1) ||
		index.MapEntities[0].Location != (Coordinates{X: 12, Y: 34, Z: 56}) {
		t.Fatalf("expected retained map object after the skipped section, got %#v", index.MapEntities)
	}
	if len(index.Warnings) != 1 || !strings.Contains(index.Warnings[0], "Level.sav: GVAS unsupported_property") ||
		!strings.Contains(index.Warnings[0], ".MapObjectSaveData.Extra") {
		t.Fatalf("expected a warning only for the retained unsupported property, got %#v", index.Warnings)
	}
}

func TestBuildReturnsParserIncompatibleForPlM(t *testing.T) {
	dir := t.TempDir()
	level := make([]byte, 24)
	level[0] = 100
	level[4] = 12
	copy(level[8:12], []byte("PlM1"))
	copy(level[20:24], []byte("GVAS"))
	if err := os.WriteFile(filepath.Join(dir, "Level.sav"), level, 0o644); err != nil {
		t.Fatal(err)
	}
	_, err := Build(dir)
	var indexed *Error
	if !errors.As(err, &indexed) {
		t.Fatalf("expected indexer error, got %T %v", err, err)
	}
	if indexed.Code != CodeParserIncompatible {
		t.Fatalf("expected %s, got %s", CodeParserIncompatible, indexed.Code)
	}
}

// cancelAfterErr is a context that reports cancellation once Err has been
// asked calls times. It makes the walk abort at a known point instead of
// relying on timing.
type cancelAfterErr struct {
	context.Context
	calls int
	seen  int
}

func (c *cancelAfterErr) Err() error {
	c.seen++
	if c.seen >= c.calls {
		return context.Canceled
	}
	return nil
}

func TestBuildContextStopsWhenContextIsAlreadyCanceled(t *testing.T) {
	dir := t.TempDir()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	_, err := BuildContext(ctx, dir)
	var indexed *Error
	if !errors.As(err, &indexed) || indexed.Code != CodeIndexCanceled {
		t.Fatalf("expected %s, got %T %v", CodeIndexCanceled, err, err)
	}
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("the context error should stay reachable: %v", err)
	}
	if IsTimeout(err) {
		t.Fatal("a client disconnect must not be reported as a timeout")
	}
}

func TestBuildContextStopsDuringDirectoryWalk(t *testing.T) {
	// No Level.sav anywhere, so the world search has to walk the whole tree.
	root := t.TempDir()
	for i := range 200 {
		if err := os.MkdirAll(filepath.Join(root, "deep", string(rune('a'+i%26)), "leaf"), 0o755); err != nil {
			t.Fatal(err)
		}
	}

	// The first Err checks happen before the walk, so a later one cancels it.
	_, err := BuildContext(&cancelAfterErr{Context: context.Background(), calls: 3}, root)
	var indexed *Error
	if !errors.As(err, &indexed) || indexed.Code != CodeIndexCanceled {
		t.Fatalf("expected the walk to be canceled, got %T %v", err, err)
	}
}

func TestBuildContextReportsExpiredDeadlineAsTimeout(t *testing.T) {
	dir := t.TempDir()
	ctx, cancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
	defer cancel()

	_, err := BuildContext(ctx, dir)
	var indexed *Error
	if !errors.As(err, &indexed) || indexed.Code != CodeIndexCanceled {
		t.Fatalf("expected %s, got %T %v", CodeIndexCanceled, err, err)
	}
	if !IsTimeout(err) {
		t.Fatalf("an expired deadline should be reported as a timeout: %v", err)
	}
}

func TestBuildStillWorksWithoutContext(t *testing.T) {
	// The original entry point must behave exactly as before.
	_, err := Build(t.TempDir())
	var indexed *Error
	if !errors.As(err, &indexed) || indexed.Code != CodeLevelSavNotFound {
		t.Fatalf("expected %s, got %T %v", CodeLevelSavNotFound, err, err)
	}
	if IsTimeout(err) {
		t.Fatal("a missing save is not a timeout")
	}
}
