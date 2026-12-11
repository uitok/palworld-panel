package db

import (
	"context"
	"fmt"
	"path/filepath"
	"sync"
	"testing"
)

func TestSQLiteReadWriteSplitConcurrentAccess(t *testing.T) {
	store, err := Open(filepath.Join(t.TempDir(), "wal-split.db"))
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	defer store.Close()

	if store.readDB == nil || store.readDB == store.db {
		t.Fatalf("expected dedicated readDB pool for file-backed SQLite")
	}

	ctx := context.Background()
	var wg sync.WaitGroup
	errCh := make(chan error, 64)

	// Concurrent writer
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; i < 40; i++ {
			if err := store.SetKV(ctx, fmt.Sprintf("k-%d", i), fmt.Sprintf("v-%d", i)); err != nil {
				errCh <- fmt.Errorf("write %d: %w", i, err)
				return
			}
		}
	}()

	// Concurrent readers
	for r := 0; r < 4; r++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			for i := 0; i < 40; i++ {
				if _, err := store.SchemaVersion(ctx); err != nil {
					errCh <- fmt.Errorf("reader %d iter %d: %w", id, i, err)
					return
				}
				_, _, _ = store.GetKV(ctx, fmt.Sprintf("k-%d", i))
			}
		}(r)
	}
	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Fatal(err)
	}
}

func TestPruneBreedingResults(t *testing.T) {
	store, err := Open(filepath.Join(t.TempDir(), "prune.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	ctx := context.Background()
	for i := 0; i < 5; i++ {
		err := store.CreateBreedingResult(ctx, BreedingResult{
			ID:        fmt.Sprintf("res-%d", i),
			JobID:     fmt.Sprintf("job-%d", i),
			Subject:   "admin",
			Status:    "completed",
			CreatedAt: fmt.Sprintf("2026-12-09T00:00:0%dZ", i),
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	deleted, err := store.PruneBreedingResults(ctx, "admin", 2)
	if err != nil {
		t.Fatal(err)
	}
	if deleted != 3 {
		t.Fatalf("deleted = %d, want 3", deleted)
	}
	remaining, err := store.ListBreedingResults(ctx, "admin", 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(remaining) != 2 {
		t.Fatalf("remaining = %d, want 2", len(remaining))
	}
}
