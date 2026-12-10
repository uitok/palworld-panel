package db

import (
	"database/sql"
	"encoding/json"
	"path/filepath"
	"testing"
)

func TestInstanceMigrationPreservesExistingDataAndLegacyWrites(t *testing.T) {
	path := filepath.Join(t.TempDir(), "instance.db")
	raw := createDatabaseAtVersion(t, path, 10)
	for _, statement := range []string{
		"INSERT INTO monitor_samples(id,created_at) VALUES ('old','2026-07-22T00:00:00Z')",
		"INSERT INTO schedules(id,type,created_at,updated_at) VALUES ('old','backup','','')",
		"INSERT INTO mods(id,name,source,package_name,path,created_at,updated_at) VALUES ('old','legacy','local','legacy','old','','')",
		"INSERT INTO save_sources(id,name,kind,active,created_at,updated_at) VALUES ('old','legacy','server',1,'','')",
	} {
		if _, err := raw.Exec(statement); err != nil {
			t.Fatal(err)
		}
	}
	if err := raw.Close(); err != nil {
		t.Fatal(err)
	}

	store, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ctx := t.Context()
	version, err := store.SchemaVersion(ctx)
	if err != nil || version != 11 {
		t.Fatalf("schema version = %d, %v", version, err)
	}
	if err := store.Migrate(ctx); err != nil {
		t.Fatalf("migrate twice: %v", err)
	}
	for _, err := range []error{
		store.InsertMonitorSample(ctx, MonitorSample{ID: "new"}),
		store.UpsertSchedule(ctx, Schedule{ID: "new", Type: "backup"}),
		store.UpsertMod(ctx, Mod{ID: "new", Name: "mod"}),
		store.UpsertSaveSource(ctx, SaveSource{ID: "new", Name: "archive", Kind: "import"}),
	} {
		if err != nil {
			t.Fatal(err)
		}
	}
	for _, table := range []string{"monitor_samples", "schedules", "mods", "save_sources"} {
		for _, id := range []string{"old", "new"} {
			var instance sql.NullString
			if err := store.db.QueryRowContext(ctx, "SELECT instance_id FROM "+table+" WHERE id=?", id).Scan(&instance); err != nil || !instance.Valid || instance.String != "default" {
				t.Fatalf("%s %s instance = %#v, %v", table, id, instance, err)
			}
		}
	}
	samples, err := store.ListMonitorSamples(ctx, 10)
	if err != nil || len(samples) != 2 || samples[0].InstanceID != "default" || samples[1].InstanceID != "default" {
		t.Fatalf("samples = %#v, %v", samples, err)
	}
	schedules, err := store.ListSchedules(ctx)
	if err != nil || len(schedules) != 2 || schedules[0].InstanceID != "default" || schedules[1].InstanceID != "default" {
		t.Fatalf("schedules = %#v, %v", schedules, err)
	}
	mods, err := store.ListMods(ctx)
	if err != nil || len(mods) != 2 || mods[0].InstanceID != "default" || mods[1].InstanceID != "default" {
		t.Fatalf("mods = %#v, %v", mods, err)
	}
	sources, err := store.ListSaveSources(ctx)
	if err != nil || len(sources) != 2 || sources[0].InstanceID != "default" || sources[1].InstanceID != "default" {
		t.Fatalf("sources = %#v, %v", sources, err)
	}
	active, err := store.ActiveSaveSource(ctx)
	if err != nil || active.ID != "old" || active.InstanceID != "default" {
		t.Fatalf("active source = %#v, %v", active, err)
	}
}

func TestSaveSourceResponseIdentifiesWorldMode(t *testing.T) {
	for _, tc := range []struct {
		kind, mode string
		readOnly   bool
	}{
		{kind: "server", mode: "live"},
		{kind: "import", mode: "archive", readOnly: true},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			data, err := json.Marshal(SaveSource{ID: "world", Kind: tc.kind, Active: true})
			if err != nil {
				t.Fatal(err)
			}
			var got struct {
				ID         string `json:"id"`
				Kind       string `json:"kind"`
				Active     bool   `json:"active"`
				InstanceID string `json:"instance_id"`
				WorldMode  string `json:"world_mode"`
				ReadOnly   *bool  `json:"read_only"`
			}
			if err := json.Unmarshal(data, &got); err != nil {
				t.Fatal(err)
			}
			if got.ID != "world" || got.Kind != tc.kind || !got.Active || got.InstanceID != "default" || got.WorldMode != tc.mode || got.ReadOnly == nil || *got.ReadOnly != tc.readOnly {
				t.Fatalf("unexpected response: %s", data)
			}
		})
	}
}
