package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPalDefenderRESTTokenRevocationRequiresSecurityPermission(t *testing.T) {
	const endpoint = "/api/security/paldefender/rest-token"
	for _, role := range []Role{RoleOperator, RoleAdmin} {
		t.Run(string(role), func(t *testing.T) {
			router, _, cfg, _, cleanup := newPalDefenderGMTestRouter(t, role, "http://127.0.0.1:1")
			defer cleanup()
			dir := filepath.Join(cfg.PalDefenderDir(), "RESTAPI", "Tokens")
			if err := os.MkdirAll(dir, 0o700); err != nil {
				t.Fatal(err)
			}
			path := filepath.Join(dir, "retire-this.json")
			if err := os.WriteFile(path, []byte(`{"Name":"RetireMe","Token":"only-local-fixture"}`), 0o600); err != nil {
				t.Fatal(err)
			}
			request := httptest.NewRequest(http.MethodDelete, endpoint, strings.NewReader(`{"name":"RetireMe"}`))
			request.Header.Set("Content-Type", "application/json")
			authorizeTestRequest(request)
			recorder := httptest.NewRecorder()
			router.ServeHTTP(recorder, request)
			if role == RoleOperator {
				if recorder.Code != http.StatusForbidden {
					t.Fatalf("operator revoke = %d %s", recorder.Code, recorder.Body.String())
				}
				if _, err := os.Stat(path); err != nil {
					t.Fatalf("unauthorized request modified token file: %v", err)
				}
				return
			}
			body := recorder.Body.String()
			if recorder.Code != http.StatusOK || !strings.Contains(body, `"revoked":true`) || !strings.Contains(body, `"reload_required":true`) {
				t.Fatalf("admin revoke = %d %s", recorder.Code, body)
			}
			if strings.Contains(body, "only-local-fixture") {
				t.Fatal("revocation response contained the removed credential")
			}
			if _, err := os.Stat(path); !os.IsNotExist(err) {
				t.Fatalf("admin request did not remove token file: %v", err)
			}
		})
	}
}
