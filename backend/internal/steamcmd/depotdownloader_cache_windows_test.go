package steamcmd

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestWorkshopDepotWindowsJunctionKeepsCacheInPrivateRunDirectory(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	sessionRoot := filepath.Join(root, "steam-qr-session")
	target := filepath.Join(sessionRoot, "run-fixture", "account")
	if err := os.MkdirAll(target, 0o700); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "AssemFiles")
	if err := createDepotJunction(link, target); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Remove(link) })
	if err := os.WriteFile(filepath.Join(link, "account.config"), []byte("fixture-only"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := removeDepotStoreLink(link, filepath.Join(root, "another-session")); err == nil {
		t.Fatal("removed a junction belonging to a different session")
	}
	if err := removeDepotStoreLink(link, sessionRoot); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(link); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("junction remained: %v", err)
	}
	if got, err := os.ReadFile(filepath.Join(target, "account.config")); err != nil || string(got) != "fixture-only" {
		t.Fatalf("cache left the private directory or was removed with the junction: %q, %v", got, err)
	}
}
