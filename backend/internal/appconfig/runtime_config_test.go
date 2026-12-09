package appconfig

import (
	"errors"
	"path/filepath"
	"testing"

	"palpanel/internal/db"
)

func TestRuntimeConfigVersionAndCopiedConfig(t *testing.T) {
	root := t.TempDir()
	store, err := db.Open(filepath.Join(root, "runtime.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	startup := filepath.Join(root, "startup")
	imported := filepath.Join(root, "imported")
	cfg := (Config{ServerDir: startup}).WithRuntimeConfig()
	copyOfConfig := cfg
	if err := cfg.RuntimeConfig().SetImportedServerDirectory(t.Context(), store, imported); err != nil {
		t.Fatal(err)
	}
	if copyOfConfig.ServerDirectory() != imported || !copyOfConfig.ServerDirectoryImported() || copyOfConfig.ServerDir != startup {
		t.Fatalf("runtime and startup directories diverged incorrectly: %+v", copyOfConfig.ServerDirectory())
	}

	var setting RuntimeSetting[int]
	load := func() (int, error) { return 10, nil }
	fail := errors.New("persistence failed")
	_, err = setting.Update(cfg.RuntimeConfig(), load, func(int) (int, error) { return 99, fail })
	if !errors.Is(err, fail) {
		t.Fatalf("update error = %v", err)
	}
	if got, err := setting.Load(copyOfConfig.RuntimeConfig(), load); err != nil || got != 10 || cfg.RuntimeConfig().Version() != 1 {
		t.Fatalf("snapshot after failure = %d, %v, version %d", got, err, cfg.RuntimeConfig().Version())
	}
	_, err = setting.Update(cfg.RuntimeConfig(), load, func(value int) (int, error) { return value + 1, nil })
	if err != nil {
		t.Fatal(err)
	}
	if got, err := setting.Load(copyOfConfig.RuntimeConfig(), load); err != nil || got != 11 || cfg.RuntimeConfig().Version() != 2 {
		t.Fatalf("snapshot after update = %d, %v, version %d", got, err, cfg.RuntimeConfig().Version())
	}

	restarted := (Config{ServerDir: startup}).WithRuntimeConfig()
	if err := restarted.RuntimeConfig().RestoreServerDirectory(t.Context(), store); err != nil {
		t.Fatal(err)
	}
	if restarted.ServerDirectory() != imported || !restarted.ServerDirectoryImported() {
		t.Fatalf("server directory after restart = %q", restarted.ServerDirectory())
	}
}
