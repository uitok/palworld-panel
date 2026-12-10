package paldefender

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestRevokeRESTTokenRemovesFileAndPanelCredential(t *testing.T) {
	m, cleanup := testManager(t)
	defer cleanup()
	ctx := context.Background()
	if err := os.MkdirAll(m.tokensDir(), 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(m.tokensDir(), "valid-external-filename.json")
	if err := os.WriteFile(path, []byte(`{"Name":"Operator","Token":"to-revoke","Permissions":["REST.Version.Read","REST.Reload.Config"]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := m.store.SetKV(ctx, kvRESTToken, "to-revoke"); err != nil {
		t.Fatal(err)
	}

	protocol := make(chan string, 2)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer to-revoke" {
			t.Error("expected panel credential on PalDefender request")
		}
		protocol <- r.Method + " " + r.URL.Path
		switch r.URL.Path {
		case "/v1/pdapi/ReloadConfig":
			if _, err := os.Stat(path); !os.IsNotExist(err) {
				t.Errorf("token persisted during reload: %v", err)
			}
			_ = json.NewEncoder(w).Encode(map[string]bool{"Success": true})
		case "/v1/pdapi/version":
			http.Error(w, `{"Error":{"Code":"INVALID_TOKEN"}}`, http.StatusUnauthorized)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	m.restBaseURL = server.URL

	result, err := m.RevokeRESTToken(ctx, "Operator")
	if err != nil || !result.Revoked || result.ReloadRequired {
		t.Fatalf("revoke result: %+v, %v", result, err)
	}
	if _, found, err := m.store.GetKV(ctx, kvRESTToken); err != nil || found {
		t.Fatalf("revoked credential remained in panel settings: found %v, err %v", found, err)
	}
	if len(protocol) != 2 || <-protocol != "POST /v1/pdapi/ReloadConfig" || <-protocol != "GET /v1/pdapi/version" {
		t.Fatal("expected reload and post-reload credential rejection probe")
	}
}

func TestRevokeRESTTokenReportsPendingReloadAndPreservesOtherCredential(t *testing.T) {
	m, cleanup := testManager(t)
	defer cleanup()
	ctx := context.Background()
	if err := os.MkdirAll(m.tokensDir(), 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(m.tokensDir(), "former.json")
	if err := os.WriteFile(path, []byte(`{"Name":"FormerOperator","Token":"former-secret"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := m.store.SetKV(ctx, kvRESTToken, "active-secret"); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/pdapi/ReloadConfig" && r.Header.Get("Authorization") == "Bearer active-secret" {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if r.URL.Path == "/v1/pdapi/version" && r.Header.Get("Authorization") == "Bearer former-secret" {
			w.WriteHeader(http.StatusOK)
			return
		}
		http.NotFound(w, r)
	}))
	defer server.Close()
	m.restBaseURL = server.URL

	result, err := m.RevokeRESTToken(ctx, "FormerOperator")
	if err != nil || !result.Revoked || !result.ReloadRequired {
		t.Fatalf("revoke result: %+v, %v", result, err)
	}
	if active, found, err := m.store.GetKV(ctx, kvRESTToken); err != nil || !found || active != "active-secret" {
		t.Fatalf("unrelated panel credential was modified: found %v, err %v", found, err)
	}
}

func TestCapabilitiesUsesActiveTokenFileAndWildcardPermissions(t *testing.T) {
	m, cleanup := testManager(t)
	defer cleanup()
	ctx := context.Background()
	if err := os.MkdirAll(m.tokensDir(), 0o755); err != nil {
		t.Fatal(err)
	}
	example := []byte(`{"Name":"Example","Token":"active","Permissions":["REST.*"]}`)
	token := []byte(`{"Name":"Panel","Token":"active","Permissions":"REST.Version.*"}`)
	if err := os.WriteFile(filepath.Join(m.tokensDir(), "TokenExample.json"), example, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(m.tokensDir(), "panel.json"), token, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := m.store.SetKV(ctx, kvRESTToken, "active"); err != nil {
		t.Fatal(err)
	}
	report, err := m.Capabilities(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(report.RESTPermissions) != 1 || report.RESTPermissions[0] != "REST.Version.*" {
		t.Fatalf("unexpected REST permissions: %v", report.RESTPermissions)
	}
	for _, missing := range report.MissingPerms {
		if missing == "REST.Version.Read" {
			t.Fatal("wildcard permission considered missing")
		}
	}
}
