package steamcmd

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestAuthenticatePersistsPasswordWithoutSteamGuardAndCleansScript(t *testing.T) {
	client, cfg := newTestClient(t)
	if err := os.Remove(cfg.SteamWorkshopCredentialsPath()); err != nil {
		t.Fatal(err)
	}
	password := `space quote" slash\fixture`
	guard := "123456"
	staleScript := filepath.Join(filepath.Dir(cfg.SteamWorkshopCredentialsPath()), "steamcmd-login-stale.txt")
	if err := os.WriteFile(staleScript, []byte("old secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	var scriptPath, scriptBody string
	client.runCommand = func(_ context.Context, _, _ string, args ...string) ([]byte, error) {
		scriptPath = argumentAfter(t, args, "+runscript")
		body, err := os.ReadFile(scriptPath)
		if err != nil {
			t.Fatal(err)
		}
		scriptBody = string(body)
		return []byte("Waiting for user info...OK"), nil
	}

	status, err := client.Authenticate(t.Context(), LoginRequest{AccountName: "fixture_user", Password: password, SteamGuardCode: guard})
	if err != nil {
		t.Fatal(err)
	}
	if !status.LoggedIn || !status.PasswordConfigured || !status.CredentialsSecure || status.SteamGuardRequired || status.LoginInProgress {
		t.Fatalf("status = %#v", status)
	}
	if !strings.Contains(scriptBody, steamScriptArg(password)) || !strings.Contains(scriptBody, steamScriptArg(guard)) {
		t.Fatalf("credential script did not quote submitted values: %q", scriptBody)
	}
	if _, err := os.Stat(scriptPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("temporary credential script remains: %v", err)
	}
	if _, err := os.Stat(staleScript); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("stale credential script remains: %v", err)
	}
	encryption := "local-keyfile-aes256gcm"
	if runtime.GOOS == "windows" {
		encryption = "windows-dpapi"
	}
	readEncryptedFixture(t, cfg.SteamWorkshopCredentialsPath(), password, encryption)
	saved, configured, err := client.readCredentials()
	if err != nil || !configured || saved.AccountName != "fixture_user" || saved.Password != password || saved.LastVerifiedAt == "" {
		t.Fatalf("saved credentials did not round-trip: configured=%t, err=%v", configured, err)
	}
}

func TestAuthenticateUsesManagedLinuxLoginRunnerAndPersistsCredentials(t *testing.T) {
	client, cfg := newTestClient(t)
	client.goos = "linux"
	if err := os.Remove(cfg.SteamWorkshopCredentialsPath()); err != nil {
		t.Fatal(err)
	}
	var received LoginRequest
	client.SetCredentialLoginRunner(func(_ context.Context, request LoginRequest) ([]byte, error) {
		received = request
		return []byte("Logging in using password and Steam Guard code...OK\nLogged in OK"), nil
	})
	status, err := client.Authenticate(t.Context(), LoginRequest{
		AccountName: "fixture_user", Password: "linux fixture password", SteamGuardCode: "654321",
	})
	if err != nil {
		t.Fatal(err)
	}
	if received.Password != "linux fixture password" || received.SteamGuardCode != "654321" {
		t.Fatalf("managed login request = %#v", received)
	}
	if !status.Supported || !status.SteamCMDInstalled || !status.LoggedIn || !status.PasswordConfigured || !status.CredentialsSecure {
		t.Fatalf("managed Linux credential status = %#v", status)
	}
	path := cfg.SteamWorkshopCredentialsPath()
	readEncryptedFixture(t, path, received.Password, "local-keyfile-aes256gcm")
	reopened := New(cfg)
	saved, configured, err := reopened.readCredentials()
	if err != nil || !configured || saved.Password != received.Password || saved.LastVerifiedAt != status.LastVerifiedAt {
		t.Fatalf("fresh client could not read encrypted file: configured=%t, err=%v", configured, err)
	}
	keyPath := filepath.Join(filepath.Dir(path), "steam-workshop-master.key")
	key, err := os.ReadFile(keyPath)
	if err != nil || len(key) != 32 {
		t.Fatalf("read 32-byte key: length=%d, err=%v", len(key), err)
	}
	if runtime.GOOS != "windows" {
		for _, privatePath := range []string{path, keyPath} {
			info, err := os.Stat(privatePath)
			if err != nil {
				t.Fatal(err)
			}
			if info.Mode().Perm() != 0o600 {
				t.Fatalf("%s permissions = %v", filepath.Base(privatePath), info.Mode().Perm())
			}
		}
	}
}

type encryptedCredentialFixture struct {
	Version        int    `json:"version"`
	AccountName    string `json:"account_name"`
	Encryption     string `json:"encryption"`
	Ciphertext     []byte `json:"ciphertext"`
	LastVerifiedAt string `json:"last_verified_at,omitempty"`
}

func readEncryptedFixture(t *testing.T, path, password, encryption string) encryptedCredentialFixture {
	t.Helper()
	body, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(body, []byte(password)) {
		t.Fatal("plaintext password found on disk")
	}
	var record encryptedCredentialFixture
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&record); err != nil {
		t.Fatalf("decode encrypted schema: %v", err)
	}
	if record.Version != 2 || record.AccountName != "fixture_user" || record.Encryption != encryption ||
		len(record.Ciphertext) == 0 || bytes.Contains(record.Ciphertext, []byte(password)) {
		t.Fatal("invalid encrypted credential record")
	}
	return record
}

func TestLegacyCredentialsMigrateOnStatusRead(t *testing.T) {
	client, cfg := newTestClient(t)
	client.goos = "linux"
	client.SetCredentialLoginRunner(func(context.Context, LoginRequest) ([]byte, error) {
		t.Fatal("status must not contact Steam")
		return nil, nil
	})
	path := cfg.SteamWorkshopCredentialsPath()
	const verifiedAt = "2025-04-12T10:11:12Z"
	if err := os.WriteFile(path, []byte(`{"version":1,"account_name":"fixture_user","password":"fixture password","last_verified_at":"`+verifiedAt+`"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	status, err := client.CredentialStatus("")
	if err != nil || !status.CredentialsSecure || !status.PasswordConfigured || !status.LoggedIn || status.LastVerifiedAt != verifiedAt {
		t.Fatalf("migrated status = %#v, %v", status, err)
	}
	record := readEncryptedFixture(t, path, "fixture password", "local-keyfile-aes256gcm")
	if record.LastVerifiedAt != verifiedAt {
		t.Fatalf("migrated verification time = %q", record.LastVerifiedAt)
	}
	saved, configured, err := client.readCredentials()
	if err != nil || !configured || saved.Password != "fixture password" {
		t.Fatalf("read migrated credentials: configured=%t, err=%v", configured, err)
	}
}

func TestLegacyCredentialsMigrateWithInvalidVerificationTime(t *testing.T) {
	client, cfg := newTestClient(t)
	client.goos = "linux"
	path := cfg.SteamWorkshopCredentialsPath()
	if err := os.WriteFile(path, []byte(`{"version":1,"account_name":"fixture_user","password":"fixture password","last_verified_at":"invalid timestamp"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	saved, configured, err := client.readCredentials()
	if err != nil || !configured || saved.Password != "fixture password" || saved.LastVerifiedAt != "" {
		t.Fatalf("invalid legacy verification time: configured=%t, last_verified_at=%q, err=%v", configured, saved.LastVerifiedAt, err)
	}
	if record := readEncryptedFixture(t, path, "fixture password", "local-keyfile-aes256gcm"); record.LastVerifiedAt != "" {
		t.Fatalf("invalid verification time persisted: %q", record.LastVerifiedAt)
	}
}

func TestLegacyCredentialsRemainUsableIfMigrationFails(t *testing.T) {
	client, cfg := newTestClient(t)
	client.goos = "linux"
	client.SetCredentialLoginRunner(func(context.Context, LoginRequest) ([]byte, error) {
		t.Fatal("status must not contact Steam")
		return nil, nil
	})
	path := cfg.SteamWorkshopCredentialsPath()
	keyPath := filepath.Join(filepath.Dir(path), "steam-workshop-master.key")
	if err := os.WriteFile(keyPath, []byte("invalid key"), 0o600); err != nil {
		t.Fatal(err)
	}
	legacy, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	status, err := client.CredentialStatus("")
	if err != nil || !status.PasswordConfigured || status.CredentialsSecure {
		t.Fatalf("legacy fallback status = %#v, %v", status, err)
	}
	after, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(legacy, after) {
		t.Fatalf("failed migration changed the legacy file: %v", err)
	}
	if err := os.Remove(keyPath); err != nil {
		t.Fatal(err)
	}
	status, err = client.CredentialStatus("")
	if err != nil || !status.CredentialsSecure {
		t.Fatalf("migration retry status = %#v, %v", status, err)
	}
}

func TestEncryptedCredentialsRejectInvalidRecords(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change func(t *testing.T, record map[string]any, keyPath string)
	}{
		{"tampered ciphertext", func(t *testing.T, record map[string]any, _ string) {
			ciphertext, err := base64.StdEncoding.DecodeString(record["ciphertext"].(string))
			if err != nil {
				t.Fatal(err)
			}
			ciphertext[len(ciphertext)-1] ^= 1
			record["ciphertext"] = base64.StdEncoding.EncodeToString(ciphertext)
		}},
		{"wrong account", func(_ *testing.T, record map[string]any, _ string) {
			record["account_name"] = "different_user"
		}},
		{"missing key", func(t *testing.T, _ map[string]any, keyPath string) {
			if err := os.Remove(keyPath); err != nil {
				t.Fatal(err)
			}
		}},
		{"short ciphertext", func(_ *testing.T, record map[string]any, _ string) {
			record["ciphertext"] = "AA=="
		}},
		{"unknown encryption", func(_ *testing.T, record map[string]any, _ string) {
			record["encryption"] = "unknown"
		}},
		{"v2 with plaintext", func(_ *testing.T, record map[string]any, _ string) {
			record["password"] = "fixture password"
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			client, cfg := newTestClient(t)
			client.goos = "linux"
			client.SetCredentialLoginRunner(func(context.Context, LoginRequest) ([]byte, error) {
				t.Fatal("status must not contact Steam")
				return nil, nil
			})
			path := cfg.SteamWorkshopCredentialsPath()
			keyPath := filepath.Join(t.TempDir(), "override.key")
			t.Setenv("PALPANEL_CREDENTIALS_KEY_FILE", keyPath)
			saved, configured, err := client.readCredentials()
			if err != nil || !configured || saved.Password != "fixture password" {
				t.Fatalf("set up encrypted credentials: configured=%t, err=%v", configured, err)
			}
			readEncryptedFixture(t, path, "fixture password", "local-keyfile-aes256gcm")
			if _, err := os.Stat(filepath.Join(filepath.Dir(path), "steam-workshop-master.key")); !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("default key path used despite override: %v", err)
			}
			body, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			var record map[string]any
			if err := json.Unmarshal(body, &record); err != nil {
				t.Fatal(err)
			}
			tc.change(t, record, keyPath)
			body, err = json.Marshal(record)
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, body, 0o600); err != nil {
				t.Fatal(err)
			}
			status, err := client.CredentialStatus("")
			if err == nil || status.CredentialsSecure || status.PasswordConfigured {
				t.Fatalf("invalid credentials accepted: status=%#v, err=%v", status, err)
			}
			if tc.name == "missing key" {
				if !errors.Is(err, os.ErrNotExist) {
					t.Fatalf("expected missing key error, got %v", err)
				}
				if _, err := os.Stat(keyPath); !errors.Is(err, os.ErrNotExist) {
					t.Fatalf("credential read recreated missing key: %v", err)
				}
			}
		})
	}
}

func TestAuthenticateSteamGuardFailureDoesNotPersistPassword(t *testing.T) {
	client, cfg := newTestClient(t)
	if err := os.Remove(cfg.SteamWorkshopCredentialsPath()); err != nil {
		t.Fatal(err)
	}
	client.runCommand = func(context.Context, string, string, ...string) ([]byte, error) {
		return []byte("Account logon denied, need two-factor code"), errors.New("exit status 5")
	}

	status, err := client.Authenticate(t.Context(), LoginRequest{AccountName: "fixture_user", Password: "wrong-or-unverified"})
	if !errors.Is(err, ErrSteamGuardRequired) || !status.SteamGuardRequired || status.PasswordConfigured {
		t.Fatalf("Authenticate = %#v, %v", status, err)
	}
	if _, err := os.Stat(cfg.SteamWorkshopCredentialsPath()); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("failed login persisted credentials: %v", err)
	}
}

func TestVerifyCredentialsUsesSavedPasswordAndDoesNotPersistGuard(t *testing.T) {
	client, cfg := newTestClient(t)
	var scriptBody string
	client.runCommand = func(_ context.Context, _, _ string, args ...string) ([]byte, error) {
		scriptBody = credentialScript(t, args)
		return []byte("Logging in using password and Steam Guard code...OK\nWaiting for user info...OK"), nil
	}
	status, err := client.VerifyCredentials(t.Context(), "fixture_user", "654321")
	if err != nil || !status.LoggedIn {
		t.Fatalf("VerifyCredentials = %#v, %v", status, err)
	}
	if !strings.Contains(scriptBody, steamScriptArg("fixture password")) || !strings.Contains(scriptBody, steamScriptArg("654321")) {
		t.Fatalf("verification script = %q", scriptBody)
	}
	body, err := os.ReadFile(cfg.SteamWorkshopCredentialsPath())
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(body), "654321") {
		t.Fatalf("Steam Guard code was persisted: %s", body)
	}
}

func TestExplicitLoginFailureRequiresAnActualSteamGuardError(t *testing.T) {
	if err := explicitLoginFailure([]byte("Logging in using password and Steam Guard code...OK\nLogged in OK")); err != nil {
		t.Fatalf("successful Steam Guard login was rejected: %v", err)
	}
	for _, output := range []string{
		"Login Failure: Two-factor code mismatch (88)",
		"FAILED (Invalid Login Auth Code)",
		"Account logon denied, need two-factor code",
	} {
		if err := explicitLoginFailure([]byte(output)); !errors.Is(err, ErrSteamGuardRequired) {
			t.Errorf("explicitLoginFailure(%q) = %v", output, err)
		}
	}
	if err := explicitLoginFailure([]byte("Please confirm the login in the Steam Mobile app on your phone.\nTimed out waiting for confirmation.")); !errors.Is(err, ErrSteamMobileConfirmationRequired) {
		t.Fatalf("mobile confirmation timeout = %v", err)
	}
	if err := explicitLoginFailure([]byte("Please confirm the login in the Steam Mobile app on your phone.\nLogged in OK")); err != nil {
		t.Fatalf("approved mobile confirmation was rejected: %v", err)
	}
	if err := explicitLoginFailure([]byte("Please confirm the login in the Steam Mobile app on your phone.\nWaiting for user info...\x1b[0mOK\n")); err != nil {
		t.Fatalf("approved mobile confirmation with ANSI output was rejected: %v", err)
	}
}

func TestCachedLoginFailureRequiresReauthorizationWithoutCache(t *testing.T) {
	if err := cachedLoginFailure([]byte("Cached credentials not found. FAILED (No cached credentials and @NoPromptForPassword is set)")); !errors.Is(err, ErrLoginRequired) {
		t.Fatalf("cached login failure = %v", err)
	}
	if err := cachedLoginFailure([]byte("Logging in using cached credentials.\nLogged in OK")); err != nil {
		t.Fatalf("cached login success = %v", err)
	}
	if err := cachedLoginFailure([]byte("Logging in using cached credentials.\x1b[0mOK\nWaiting for user info...\x1b[0mOK")); err != nil {
		t.Fatalf("cached login success with ANSI output = %v", err)
	}
}

func TestExplicitCredentialErrorsAreRedacted(t *testing.T) {
	client, _ := newTestClient(t)
	client.runCommand = func(context.Context, string, string, ...string) ([]byte, error) {
		return []byte("transport failure for fixture_user with fixture password and 123456"), errors.New("exit status 1")
	}
	_, err := client.Authenticate(t.Context(), LoginRequest{AccountName: "fixture_user", Password: "fixture password", SteamGuardCode: "123456"})
	if err == nil || strings.Contains(err.Error(), "fixture_user") || strings.Contains(err.Error(), "fixture password") || strings.Contains(err.Error(), "123456") {
		t.Fatalf("credential error was not redacted: %v", err)
	}
	if !strings.Contains(err.Error(), "[REDACTED]") {
		t.Fatalf("redaction marker missing: %v", err)
	}
}

func TestClearCredentialsRemovesSavedFile(t *testing.T) {
	client, cfg := newTestClient(t)
	if _, _, err := client.readCredentials(); err != nil {
		t.Fatal(err)
	}
	status, err := client.ClearCredentials(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if status.PasswordConfigured || status.CredentialsSecure || status.LoggedIn || !status.VerificationRequired {
		t.Fatalf("status = %#v", status)
	}
	if _, err := os.Stat(cfg.SteamWorkshopCredentialsPath()); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("credential file remains: %v", err)
	}
	if leftovers, err := filepath.Glob(filepath.Join(filepath.Dir(cfg.SteamWorkshopCredentialsPath()), "steamcmd-login-*.txt")); err != nil || len(leftovers) != 0 {
		t.Fatalf("temporary scripts remain: %#v, %v", leftovers, err)
	}
}
