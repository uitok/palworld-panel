package indexer

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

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
