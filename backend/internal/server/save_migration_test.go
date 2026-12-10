package server

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"

	"palpanel/internal/appconfig"
	"palpanel/internal/docker"
	"palpanel/internal/palconfig"
)

func TestMigrateWorldDeploysToEmptyTarget(t *testing.T) {
	const worldID = "A1B2C3D4E5F600112233445566778899"
	for _, configured := range []bool{false, true} {
		t.Run(map[bool]string{false: "source ID", true: "configured empty directory"}[configured], func(t *testing.T) {
			m, cleanup := newRunningWorldTestManager(t, true)
			defer cleanup()
			if err := os.Remove(filepath.Join(m.worldPath("running-world"), "Level.sav")); err != nil {
				t.Fatal(err)
			}
			if err := os.Remove(m.cfg.PalWorldSettingsPath()); err != nil {
				t.Fatal(err)
			}
			source := filepath.Join(m.cfg.DataDir, worldID)
			writeFile(t, filepath.Join(source, "Level.sav"), "imported-level")
			targetID := worldID
			if configured {
				targetID = "configured-world"
				writeFile(t, filepath.Join(m.worldPath(targetID), "LevelMeta.sav"), "partial-world")
				writeFile(t, m.migrationGameUserSettingsPath(), migrationGameUserSettingsSection+"\nDedicatedServerName="+targetID+"\n")
			} else {
				writeFile(t, m.migrationGameUserSettingsPath(), "[Unrelated]\nVolume=0.4\n")
			}
			m.migrationStatus = stoppedMigrationStatus
			m.migrationRemap = func(context.Context, string, string, []UIDMapping) error {
				return errors.New("cannot remap an empty mapping")
			}
			validated := false
			job, err := m.MigrateWorld(t.Context(), SaveMigrationRequest{
				SourceID: "import-one", SourcePath: source, Confirmation: saveMigrationConfirmation,
			}, WorldMigrationHooks{ValidateStage: func(_ context.Context, path string) error {
				validated = true
				if _, err := os.Stat(filepath.Join(m.worldPath(targetID), "Level.sav")); !os.IsNotExist(err) {
					return errors.New("target was activated before validation")
				}
				return verifyMigratedWorld(path, nil)
			}})
			if err != nil {
				t.Fatal(err)
			}
			done := waitForJob(t, m.store, job.ID)
			if done.Status != "completed" || !strings.Contains(done.Message, "target was empty") || !validated {
				t.Fatalf("deployment result = %#v, validated=%v", done, validated)
			}
			assertMigrationFile(t, filepath.Join(m.worldPath(targetID), "Level.sav"), "imported-level")
			assertMigrationFile(t, filepath.Join(source, "Level.sav"), "imported-level")
			settings, err := palconfig.Read(m.cfg.PalWorldSettingsPath())
			if err != nil || settings["RESTAPIEnabled"] != "True" {
				t.Fatalf("missing PalWorldSettings.ini defaults: %v, %v", settings, err)
			}
			gameSettings, err := os.ReadFile(m.migrationGameUserSettingsPath())
			if err != nil || !strings.Contains(string(gameSettings), migrationGameUserSettingsSection+"\nDedicatedServerName="+targetID) ||
				(!configured && !strings.Contains(string(gameSettings), "[Unrelated]\nVolume=0.4\n")) {
				t.Fatalf("GameUserSettings.ini = %q, %v", gameSettings, err)
			}
			if backups, err := m.ListBackups(); err != nil || len(backups) != 0 {
				t.Fatalf("unexpected backup of empty world: %#v, %v", backups, err)
			}
		})
	}
}

func TestMigrateWorldDeploysWhileEmptyServerIsRunning(t *testing.T) {
	m, cleanup := newRunningWorldTestManager(t, true)
	defer cleanup()
	if err := os.Remove(filepath.Join(m.worldPath("running-world"), "Level.sav")); err != nil {
		t.Fatal(err)
	}
	writeFile(t, m.migrationGameUserSettingsPath(), migrationGameUserSettingsSection+"\nDedicatedServerName=running-world\n")
	source := filepath.Join(m.cfg.DataDir, "import")
	writeFile(t, filepath.Join(source, "Level.sav"), "imported-level")
	m.migrationStatus = func(context.Context) (Status, error) {
		return Status{Container: docker.ContainerStatus{Status: "running"}}, nil
	}
	var lifecycle []string
	m.migrationStop = func(context.Context) error {
		lifecycle = append(lifecycle, "stop")
		// A first save can appear during shutdown. It must still be backed up.
		writeFile(t, filepath.Join(m.worldPath("running-world"), "Level.sav"), "first-world")
		return nil
	}
	m.migrationStart = func(context.Context) error {
		lifecycle = append(lifecycle, "start")
		return nil
	}
	job, err := m.MigrateWorld(t.Context(), SaveMigrationRequest{
		SourceID: "import-one", SourcePath: source, Confirmation: saveMigrationConfirmation,
	}, WorldMigrationHooks{Prepare: func(context.Context) error {
		return errors.New("REST is unavailable before the world loads")
	}})
	if err != nil {
		t.Fatal(err)
	}
	done := waitForJob(t, m.store, job.ID)
	if done.Status != "completed" || !strings.Contains(done.Message, "verified backup") ||
		!reflect.DeepEqual(lifecycle, []string{"stop", "start"}) {
		t.Fatalf("job = %#v, lifecycle = %v", done, lifecycle)
	}
	assertMigrationFile(t, filepath.Join(m.worldPath("running-world"), "Level.sav"), "imported-level")
}

func TestMigrateWorldTwoPhaseEvacuatesShellAndSwaps(t *testing.T) {
	const a = "aaaaaaaa-0000-0000-0000-000000000000"
	const b = "bbbbbbbb-0000-0000-0000-000000000000"
	const c = "cccccccc-0000-0000-0000-000000000000"
	const d = "dddddddd-0000-0000-0000-000000000000"
	mappings := []UIDMapping{{SourceUID: a, TargetUID: b}, {SourceUID: b, TargetUID: a}, {SourceUID: c, TargetUID: d}}
	for _, outcome := range []string{"success", "phase 1", "phase 2", "missing archive", "no consent"} {
		t.Run(outcome, func(t *testing.T) {
			m, cleanup := newRunningWorldTestManager(t, true)
			defer cleanup()
			m.migrationStatus = stoppedMigrationStatus
			source := filepath.Join(m.cfg.DataDir, "import")
			writeFile(t, filepath.Join(source, "Level.sav"), "imported-level")
			for uid, player := range map[string]string{a: "first", b: "second", c: "main", d: "shell"} {
				writeFile(t, filepath.Join(source, "Players", migrationPlayerFile(uid)), player)
			}
			var phases [][]UIDMapping
			var firstOutput string
			var archivedShell string
			m.migrationRemap = func(_ context.Context, input, output string, mappings []UIDMapping) error {
				phases = append(phases, mappings)
				if len(phases) == 1 {
					firstOutput = output
					if input != source || outcome == "phase 1" {
						return errors.New("phase 1 failure")
					}
				} else if input != firstOutput || outcome == "phase 2" {
					return errors.New("phase 2 failure")
				}
				if err := remapMigrationFixture(input, output, mappings); err != nil {
					return err
				}
				if len(phases) == 1 {
					for _, mapping := range mappings {
						if mapping.SourceUID == d {
							archivedShell = mapping.TargetUID
						}
					}
				} else if outcome == "missing archive" {
					return os.Remove(filepath.Join(output, "Players", migrationPlayerFile(archivedShell)))
				}
				return nil
			}
			job, err := m.MigrateWorld(t.Context(), SaveMigrationRequest{
				SourceID: "import-one", SourcePath: source, Mappings: mappings,
				Confirmation: saveMigrationConfirmation, ReplaceExistingTargets: outcome != "no consent",
			}, WorldMigrationHooks{})
			if err != nil {
				t.Fatal(err)
			}
			done := waitForJob(t, m.store, job.ID)
			target := m.worldPath("running-world")
			if outcome != "success" {
				calls := map[string]int{"phase 1": 1, "phase 2": 2, "missing archive": 2, "no consent": 0}[outcome]
				if done.Status != "failed" || len(phases) != calls {
					t.Fatalf("job=%#v, phases=%#v", done, phases)
				}
				if outcome == "missing archive" && done.Message != "staged world validation failed" {
					t.Fatalf("missing archive was not caught by staging verification: %#v", done)
				}
				assertMigrationFile(t, filepath.Join(target, "Level.sav"), "old-world")
				assertMigrationFile(t, filepath.Join(source, "Players", migrationPlayerFile(d)), "shell")
				return
			}
			if done.Status != "completed" || len(phases) != 2 {
				t.Fatalf("job=%#v, phases=%#v", done, phases)
			}
			archive := map[string]string{}
			for _, move := range phases[0] {
				if !strings.HasPrefix(move.TargetUID, "0000dead-0000-0000-0000-") {
					t.Fatalf("unexpected evacuation UID: %#v", move)
				}
				archive[move.SourceUID] = move.TargetUID
			}
			expected := []UIDMapping{{SourceUID: archive[a], TargetUID: b}, {SourceUID: archive[b], TargetUID: a}, {SourceUID: c, TargetUID: d}}
			if len(archive) != 3 || !reflect.DeepEqual(phases[1], expected) {
				t.Fatalf("expected bijective phase 2 %#v, got %#v", expected, phases[1])
			}
			for uid, player := range map[string]string{a: "second", b: "first", d: "main", archive[d]: "shell"} {
				assertMigrationFile(t, filepath.Join(target, "Players", migrationPlayerFile(uid)), player)
			}
			backups, err := m.ListBackups()
			if err != nil || len(backups) != 1 || backups[0].Reason != "pre-save-migration" {
				t.Fatalf("missing migration backup: %#v, %v", backups, err)
			}
			verified, err := m.VerifyBackup(backups[0].Name)
			if err != nil || !verified.Valid {
				t.Fatalf("backup verification failed: %#v, %v", verified, err)
			}
		})
	}
}

func stoppedMigrationStatus(context.Context) (Status, error) {
	return Status{Container: docker.ContainerStatus{Status: "exited"}}, nil
}

func assertMigrationFile(t *testing.T, path, want string) {
	t.Helper()
	body, err := os.ReadFile(path)
	if err != nil || string(body) != want {
		t.Fatalf("%s = %q, %v; want %q", path, body, err, want)
	}
}

func remapMigrationFixture(input, output string, mappings []UIDMapping) error {
	if err := copyMigrationFixture(input, output); err != nil {
		return err
	}
	for _, mapping := range mappings {
		for _, other := range mappings {
			if mapping.TargetUID == other.SourceUID {
				return errors.New("remapper does not allow overlapping sources and targets")
			}
		}
		target := filepath.Join(output, "Players", migrationPlayerFile(mapping.TargetUID))
		if _, err := os.Stat(target); !os.IsNotExist(err) {
			return errors.New("remapper requires an unused target")
		}
		if err := os.Rename(filepath.Join(output, "Players", migrationPlayerFile(mapping.SourceUID)), target); err != nil {
			return err
		}
	}
	return nil
}

func TestSaveMigrationRollsBackWorldWhenVerificationFails(t *testing.T) {
	m, closeManager := newRunningWorldTestManager(t, true)
	defer closeManager()

	source := filepath.Join(m.cfg.DataDir, "save-sources", "old-world")
	writeFile(t, filepath.Join(source, "Level.sav"), "migrated-level")
	writeFile(t, filepath.Join(source, "Players", "25527209000000000000000000000000.sav"), "migrated-player")
	m.migrationRemap = func(_ context.Context, input, output string, mappings []UIDMapping) error {
		if input != source || len(mappings) != 1 {
			t.Fatalf("remap input=%q mappings=%#v", input, mappings)
		}
		return remapMigrationFixture(input, output, mappings)
	}
	m.migrationVerify = func(string, []UIDMapping) error {
		return errors.New("synthetic semantic verification failure")
	}
	started := false
	m.migrationStatus = func(context.Context) (Status, error) {
		return Status{Container: docker.ContainerStatus{Status: "running"}}, nil
	}
	m.migrationStop = func(context.Context) error { return nil }
	m.migrationStart = func(context.Context) error { started = true; return nil }

	job, err := m.MigrateWorld(t.Context(), SaveMigrationRequest{
		SourcePath: source,
		Mappings: []UIDMapping{{
			SourceUID: "25527209-0000-0000-0000-000000000000",
			TargetUID: "f8f86740-0000-0000-0000-000000000000",
		}},
		Confirmation: "MIGRATE PLAYERS",
	}, WorldMigrationHooks{})
	if err != nil {
		t.Fatal(err)
	}
	done := waitForJob(t, m.store, job.ID)
	if done.Status != "failed" || !strings.Contains(done.Error, "rolled back") {
		t.Fatalf("migration result = %#v", done)
	}
	body, err := os.ReadFile(filepath.Join(m.worldPath("running-world"), "Level.sav"))
	if err != nil || string(body) != "old-world" {
		t.Fatalf("original world was not restored: %q, %v", body, err)
	}
	if !started {
		t.Fatal("server was not restarted after rollback")
	}
	backups, err := m.ListBackups()
	if err != nil || len(backups) != 1 {
		t.Fatalf("verified migration backup missing: %#v, %v", backups, err)
	}
}

func TestSaveMigrationDeploysVerifiedWorldAndRestartsServer(t *testing.T) {
	m, closeManager := newRunningWorldTestManager(t, true)
	defer closeManager()

	source := filepath.Join(m.cfg.DataDir, "save-sources", "old-world")
	writeFile(t, filepath.Join(source, "Level.sav"), "migrated-level")
	writeFile(t, filepath.Join(source, "Players", "25527209000000000000000000000000.sav"), "migrated-player")
	m.migrationRemap = func(_ context.Context, input, output string, mappings []UIDMapping) error {
		return remapMigrationFixture(input, output, mappings)
	}
	m.migrationVerify = func(worldPath string, _ []UIDMapping) error {
		body, err := os.ReadFile(filepath.Join(worldPath, "Level.sav"))
		if err != nil || string(body) != "migrated-level" {
			return errors.New("migrated world is unavailable")
		}
		return nil
	}
	started := false
	m.migrationStatus = func(context.Context) (Status, error) {
		return Status{Container: docker.ContainerStatus{Status: "running"}}, nil
	}
	m.migrationStop = func(context.Context) error { return nil }
	m.migrationStart = func(context.Context) error { started = true; return nil }

	job, err := m.MigrateWorld(t.Context(), SaveMigrationRequest{
		SourcePath:   source,
		Mappings:     []UIDMapping{{SourceUID: "25527209-0000-0000-0000-000000000000", TargetUID: "f8f86740-0000-0000-0000-000000000000"}},
		Confirmation: "MIGRATE PLAYERS",
	}, WorldMigrationHooks{})
	if err != nil {
		t.Fatal(err)
	}
	done := waitForJob(t, m.store, job.ID)
	if done.Status != "completed" {
		t.Fatalf("migration result = %#v", done)
	}
	body, err := os.ReadFile(filepath.Join(m.worldPath("running-world"), "Level.sav"))
	if err != nil || string(body) != "migrated-level" {
		t.Fatalf("migrated world was not deployed: %q, %v", body, err)
	}
	if !started {
		t.Fatal("server was not restarted")
	}
}

func TestSaveMigrationStopsPartialStartBeforeRollback(t *testing.T) {
	m, closeManager := newRunningWorldTestManager(t, true)
	defer closeManager()

	source := filepath.Join(m.cfg.DataDir, "save-sources", "old-world")
	writeFile(t, filepath.Join(source, "Level.sav"), "migrated-level")
	writeFile(t, filepath.Join(source, "Players", "25527209000000000000000000000000.sav"), "migrated-player")
	m.migrationRemap = func(_ context.Context, input, output string, mappings []UIDMapping) error {
		return remapMigrationFixture(input, output, mappings)
	}
	m.migrationVerify = func(string, []UIDMapping) error { return nil }
	m.migrationStatus = func(context.Context) (Status, error) {
		return Status{Container: docker.ContainerStatus{Status: "running"}}, nil
	}
	stopCalls := 0
	m.migrationStop = func(context.Context) error { stopCalls++; return nil }
	startCalls := 0
	m.migrationStart = func(context.Context) error {
		startCalls++
		if startCalls == 1 {
			return errors.New("synthetic partial start failure")
		}
		return nil
	}

	job, err := m.MigrateWorld(t.Context(), SaveMigrationRequest{
		SourcePath:   source,
		Mappings:     []UIDMapping{{SourceUID: "25527209-0000-0000-0000-000000000000", TargetUID: "f8f86740-0000-0000-0000-000000000000"}},
		Confirmation: "MIGRATE PLAYERS",
	}, WorldMigrationHooks{})
	if err != nil {
		t.Fatal(err)
	}
	done := waitForJob(t, m.store, job.ID)
	if done.Status != "failed" || stopCalls != 2 || startCalls != 2 {
		t.Fatalf("migration result=%#v stopCalls=%d startCalls=%d", done, stopCalls, startCalls)
	}
	body, err := os.ReadFile(filepath.Join(m.worldPath("running-world"), "Level.sav"))
	if err != nil || string(body) != "old-world" {
		t.Fatalf("original world was not restored after partial start: %q, %v", body, err)
	}
}

func copyMigrationFixture(source, target string) error {
	return filepath.Walk(source, func(path string, info os.FileInfo, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		relative, err := filepath.Rel(source, path)
		if err != nil {
			return err
		}
		destination := filepath.Join(target, relative)
		if info.IsDir() {
			return os.MkdirAll(destination, 0o700)
		}
		payload, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		return os.WriteFile(destination, payload, 0o600)
	})
}

func TestRemoveMigrationSettingsIsIdempotent(t *testing.T) {
	path := filepath.Join(t.TempDir(), "GameUserSettings.ini")
	writeFile(t, path, "migration settings")
	for range 2 {
		if err := removeMigrationSettings(path); err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Fatalf("settings file still present or unreadable: %v", err)
		}
	}
	writeFile(t, filepath.Join(path, "child"), "keep")
	if err := removeMigrationSettings(path); err == nil {
		t.Fatal("removed a nonempty directory")
	}
	assertMigrationFile(t, filepath.Join(path, "child"), "keep")
}

func TestUIDRemapperPathPrecedence(t *testing.T) {
	const env = "PALPANEL_UID_REMAPPER_PATH"
	root := t.TempDir()
	name := "palworld-uid-remap"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	m := Manager{cfg: appconfig.Config{
		RuntimeRoot:    filepath.Join(root, "runtime"),
		RepositoryRoot: filepath.Join(root, "repo"),
	}}
	runtimePath := filepath.Join(m.cfg.RuntimeRoot, "bin", name)
	repoPath := filepath.Join(m.cfg.RepositoryRoot, "tools", "palworld-uid-remap", "target", "release", name)
	override := filepath.Join(root, "custom remapper")
	t.Setenv(env, "  "+override+"  ")
	if got := m.uidRemapperPath(); got != override {
		t.Fatalf("configured remapper = %q, want %q", got, override)
	}

	// A remapper bundled next to the test executable legitimately wins over
	// the runtime and repository directories.
	t.Setenv(env, " ")
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	if bundled := filepath.Join(filepath.Dir(exe), name); fileExists(bundled) {
		if got := m.uidRemapperPath(); got != bundled {
			t.Fatalf("bundled remapper = %q, want %q", got, bundled)
		}
		return
	}
	if got := m.uidRemapperPath(); got != name {
		t.Fatalf("fallback remapper = %q, want %q", got, name)
	}
	writeFile(t, repoPath, "repository fixture")
	if got := m.uidRemapperPath(); got != repoPath {
		t.Fatalf("repository remapper = %q, want %q", got, repoPath)
	}
	writeFile(t, runtimePath, "runtime fixture")
	if got := m.uidRemapperPath(); got != runtimePath {
		t.Fatalf("runtime remapper = %q, want %q", got, runtimePath)
	}
}

func TestMigrationErrorDetail(t *testing.T) {
	for _, tc := range []struct {
		err            error
		fallback, want string
	}{
		{errors.New("migration failed"), "fallback", "migration failed"},
		{nil, "fallback", "fallback"},
		{nil, " \t", "unknown error"},
	} {
		if got := errorDetail(tc.err, tc.fallback); got != tc.want {
			t.Errorf("errorDetail(%v, %q) = %q, want %q", tc.err, tc.fallback, got, tc.want)
		}
	}
}

func TestMigrateWorldRejectsInvalidRequests(t *testing.T) {
	root := t.TempDir()
	source := filepath.Join(root, "source")
	writeFile(t, filepath.Join(source, "Level.sav"), "imported world")
	move := UIDMapping{SourceUID: "aaaaaaaa-0000-0000-0000-000000000000", TargetUID: "bbbbbbbb-0000-0000-0000-000000000000"}
	m := Manager{} // Validation must finish before any job is submitted.
	for _, tc := range []struct {
		name, path, confirmation, want string
		mappings                       []UIDMapping
	}{
		{"confirmation", source, "invalid", "confirmation must be exactly", nil},
		{"no source", " ", saveMigrationConfirmation, "source path is required", nil},
		{"missing level", root, saveMigrationConfirmation, "requires a non-empty Level.sav", nil},
		{"missing mappings", source, saveMigrationConfirmation, "requires at least one UID mapping", nil},
		{"invalid UID", source, saveMigrationConfirmation, "canonical lowercase GUIDs", []UIDMapping{{SourceUID: "bad", TargetUID: move.TargetUID}}},
		{"identical UIDs", source, saveMigrationConfirmation, "identical", []UIDMapping{{SourceUID: move.SourceUID, TargetUID: move.SourceUID}}},
		{"duplicate source", source, saveMigrationConfirmation, "duplicate", []UIDMapping{move, {SourceUID: move.SourceUID, TargetUID: "cccccccc-0000-0000-0000-000000000000"}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			job, err := m.MigrateWorld(t.Context(), SaveMigrationRequest{
				SourcePath: tc.path, Confirmation: tc.confirmation, Mappings: tc.mappings,
			}, WorldMigrationHooks{})
			if err == nil || !strings.Contains(err.Error(), tc.want) || job.ID != "" {
				t.Fatalf("job = %+v, error = %v, want %q", job, err, tc.want)
			}
		})
	}
}

func TestSaveMigrationRollsBackNewWorldSettings(t *testing.T) {
	for _, existing := range []bool{false, true} {
		name := "new settings"
		if existing {
			name = "existing settings"
		}
		t.Run(name, func(t *testing.T) {
			m := newStartupConfigTestManager(t)
			m.migrationStatus = stoppedMigrationStatus
			const worldID = "A1B2C3D4E5F600112233445566778899"
			const original = "[Unrelated]\nVolume=0.4\n"
			source := filepath.Join(m.cfg.DataDir, worldID)
			writeFile(t, filepath.Join(source, "Level.sav"), "imported world")
			gameSettings := m.migrationGameUserSettingsPath()
			if existing {
				writeFile(t, gameSettings, original)
			}

			verifyCalled := false
			m.migrationVerify = func(path string, _ []UIDMapping) error {
				verifyCalled = true
				if path != m.worldPath(worldID) {
					t.Errorf("deployed world path = %q", path)
				}
				content, err := os.ReadFile(gameSettings)
				if err != nil || !strings.Contains(string(content), "DedicatedServerName="+worldID) {
					t.Errorf("deployed world settings = %q, %v", content, err)
				}
				return errors.New("verification rejected world")
			}
			ctx := t.Context()
			job, err := m.store.CreateJob(ctx, "rollback-fixture", "save_migration", "queued")
			if err != nil {
				t.Fatal(err)
			}
			// Run the worker synchronously so fixture teardown cannot race it.
			m.runSaveMigration(ctx, job.ID, SaveMigrationRequest{SourcePath: source}, WorldMigrationHooks{})
			job, err = m.store.GetJob(ctx, job.ID)
			if err != nil || !verifyCalled || job.Status != "failed" || !strings.Contains(job.Error, "rolled back") {
				t.Fatalf("rollback job = %+v, %v, verified=%t", job, err, verifyCalled)
			}
			for _, path := range []string{m.worldPath(worldID), m.cfg.PalWorldSettingsPath()} {
				if _, err := os.Stat(path); !os.IsNotExist(err) {
					t.Errorf("rollback left %s: %v", path, err)
				}
			}
			if existing {
				assertMigrationFile(t, gameSettings, original)
			} else if _, err := os.Stat(gameSettings); !os.IsNotExist(err) {
				t.Errorf("rollback left GameUserSettings.ini: %v", err)
			}
			assertMigrationFile(t, filepath.Join(source, "Level.sav"), "imported world")
		})
	}
}

func TestRunUIDRemapperReportsMissingExecutableAndCleansMapping(t *testing.T) {
	root := t.TempDir()
	t.Setenv("PALPANEL_UID_REMAPPER_PATH", filepath.Join(root, "missing-remapper"))
	output := filepath.Join(root, "staging", "converted")
	m := Manager{}
	err := m.runUIDRemapper(t.Context(), filepath.Join(root, "input"), output, []UIDMapping{})
	if err == nil || !(errors.Is(err, os.ErrNotExist) || errors.Is(err, exec.ErrNotFound)) || !strings.Contains(err.Error(), "palworld-uid-remap failed") {
		t.Fatalf("missing remapper error = %v", err)
	}
	entries, err := os.ReadDir(filepath.Dir(output))
	if err != nil || len(entries) != 0 {
		t.Fatalf("staging after failed remap = %v, %v", entries, err)
	}
}
