//go:build windows

package steamcmd

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestWindowsDPAPICredentialRoundTrip(t *testing.T) {
	client, cfg := newTestClient(t)
	path := cfg.SteamWorkshopCredentialsPath()
	saved, configured, err := client.readCredentials()
	if err != nil || !configured || saved.Password != "fixture password" {
		t.Fatalf("migrate with DPAPI: configured=%t, err=%v", configured, err)
	}
	record := readEncryptedFixture(t, path, "fixture password", "windows-dpapi")
	saved, configured, err = New(cfg).readCredentials()
	if err != nil || !configured || saved.Password != "fixture password" {
		t.Fatalf("decrypt with DPAPI: configured=%t, err=%v", configured, err)
	}
	keyPath := filepath.Join(filepath.Dir(path), "steam-workshop-master.key")
	if _, err := os.Stat(keyPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("DPAPI created a keyfile: %v", err)
	}
	record.AccountName = "different_user"
	body, err := json.Marshal(record)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, body, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, configured, err := client.readCredentials(); err == nil || configured {
		t.Fatalf("DPAPI accepted changed account entropy: configured=%t, err=%v", configured, err)
	}
}
