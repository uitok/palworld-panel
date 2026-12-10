package db

import (
	"database/sql"
	"encoding/json"
	"errors"
	"path/filepath"
	"testing"
)

func TestGMItemBundlesAndGrantBatchesRoundTrip(t *testing.T) {
	store, err := Open(filepath.Join(t.TempDir(), "gm-bundles.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ctx := t.Context()

	created, err := store.CreateGMItemBundle(ctx, GMItemBundle{
		ID:          "bundle_starter",
		Name:        "Starter Pack",
		Description: "Initial supplies",
		Items:       json.RawMessage(`[{"item_id":"PalSphere","count":10}]`),
	})
	if err != nil || created.CreatedAt == "" {
		t.Fatalf("CreateGMItemBundle = %#v, %v", created, err)
	}
	got, err := store.GetGMItemBundle(ctx, created.ID)
	if err != nil || got.Name != "Starter Pack" {
		t.Fatalf("GetGMItemBundle = %#v, %v", got, err)
	}
	updated, err := store.UpdateGMItemBundle(ctx, GMItemBundle{
		ID:          created.ID,
		Name:        "Starter Pack v2",
		Description: "Updated supplies",
		Items:       json.RawMessage(`[{"item_id":"PalSphere_Mega","count":20}]`),
	})
	if err != nil || updated.Name != "Starter Pack v2" {
		t.Fatalf("UpdateGMItemBundle = %#v, %v", updated, err)
	}
	if list, err := store.ListGMItemBundles(ctx); err != nil || len(list) != 1 {
		t.Fatalf("ListGMItemBundles = %#v, %v", list, err)
	}

	batch := GMGrantBatch{
		ID:          "batch_1",
		Kind:        "items",
		BundleID:    created.ID,
		BundleName:  updated.Name,
		Grant:       json.RawMessage(`{"items":[{"item_id":"PalSphere_Mega","count":20}]}`),
		Fingerprint: "fp1",
		Receipts: []GMGrantReceipt{
			{PlayerID: "p1", IdempotencyKey: "k1"},
			{PlayerID: "p2", IdempotencyKey: "k2"},
			{PlayerID: "p3", IdempotencyKey: "k3"},
		},
	}
	if ok, err := store.ReserveGMGrantBatch(ctx, "admin", "req-1", batch); err != nil || !ok {
		t.Fatalf("ReserveGMGrantBatch = %v, %v", ok, err)
	}
	if dup, err := store.ReserveGMGrantBatch(ctx, "admin", "req-1", batch); err != nil || dup {
		t.Fatalf("duplicate ReserveGMGrantBatch = %v, %v", dup, err)
	}
	if started, err := store.StartGMGrantReceipt(ctx, "k1"); err != nil || !started {
		t.Fatalf("StartGMGrantReceipt k1 = %v, %v", started, err)
	}
	if err := store.FinishGMGrantReceipt(ctx, GMGrantReceipt{IdempotencyKey: "k1", Status: "succeeded", Result: json.RawMessage(`{"ok":true}`)}); err != nil {
		t.Fatal(err)
	}
	if err := store.CancelPendingGMGrantReceipts(ctx, batch.ID); err != nil {
		t.Fatal(err)
	}
	found, err := store.FindGMGrantBatch(ctx, "admin", "req-1")
	if err != nil || found.Total != 3 || found.Succeeded != 1 || found.Failed != 2 {
		t.Fatalf("FindGMGrantBatch = %#v, %v", found, err)
	}
	if gotBatch, err := store.GetGMGrantBatch(ctx, batch.ID); err != nil || gotBatch.ID != batch.ID {
		t.Fatalf("GetGMGrantBatch = %#v, %v", gotBatch, err)
	}
	if batches, err := store.ListGMGrantBatches(ctx); err != nil || len(batches) != 1 {
		t.Fatalf("ListGMGrantBatches = %#v, %v", batches, err)
	}
	if err := store.DeleteGMItemBundle(ctx, created.ID); err != nil {
		t.Fatal(err)
	}
	if err := store.DeleteGMItemBundle(ctx, created.ID); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("expected ErrNoRows on second delete, got %v", err)
	}
}
