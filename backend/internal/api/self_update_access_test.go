package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestSelfUpdateSystemRoutePermissions(t *testing.T) {
	server := &Server{}
	for _, test := range []struct {
		role       Role
		wantStatus int
		wantCode   string
	}{
		{RoleViewer, http.StatusForbidden, "permission_denied"},
		{RoleOperator, http.StatusForbidden, "admin_required"},
		{RoleAdmin, http.StatusBadRequest, "panel_update_invalid"},
	} {
		t.Run(string(test.role), func(t *testing.T) {
			router := gin.New()
			group := router.Group("/api", func(c *gin.Context) {
				c.Set(principalKey, Principal{Name: "test", Role: test.role})
			})
			server.registerSystemRoutes(group)
			for _, endpoint := range []struct {
				method, path, body string
			}{
				{http.MethodGet, "/api/system/update/check?mirror=invalid", ""},
				{http.MethodPost, "/api/system/update/apply", `{"version":"invalid"}`},
			} {
				req := httptest.NewRequest(endpoint.method, endpoint.path, strings.NewReader(endpoint.body))
				req.Header.Set("Content-Type", "application/json")
				rec := httptest.NewRecorder()
				router.ServeHTTP(rec, req)
				if rec.Code != test.wantStatus || !strings.Contains(rec.Body.String(), test.wantCode) {
					t.Errorf("%s %s returned %d %s, want %d %s", endpoint.method, endpoint.path, rec.Code, rec.Body, test.wantStatus, test.wantCode)
				}
			}
		})
	}
}
