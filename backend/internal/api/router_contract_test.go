package api

import (
	"encoding/json"
	"fmt"
	"math"
	"mime"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/goccy/go-yaml"

	"palpanel/internal/appconfig"
	"palpanel/internal/db"
	"palpanel/internal/docker"
	"palpanel/internal/mods"
	"palpanel/internal/monitor"
	"palpanel/internal/paldefender"
	"palpanel/internal/palrest"
	"palpanel/internal/scheduler"
	"palpanel/internal/server"
)

func TestNewContractRoutes(t *testing.T) {
	router, _ := newContractRouter(t, contractConfig(t), RoleViewer)
	assertOpenAPIContract(t, router)
	healthRequest := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	healthRecorder := httptest.NewRecorder()
	router.ServeHTTP(healthRecorder, healthRequest)
	if healthRecorder.Code != http.StatusOK || !strings.Contains(healthRecorder.Body.String(), `"status":"ok"`) ||
		!strings.Contains(healthRecorder.Body.String(), `"version":"dev"`) ||
		!strings.Contains(healthRecorder.Body.String(), `"commit":"unknown"`) ||
		!strings.Contains(healthRecorder.Body.String(), `"build_time":"unknown"`) {
		t.Fatalf("unexpected health response: %d %s", healthRecorder.Code, healthRecorder.Body.String())
	}
	readyRequest := httptest.NewRequest(http.MethodGet, "/api/ready", nil)
	readyRecorder := httptest.NewRecorder()
	router.ServeHTTP(readyRecorder, readyRequest)
	if readyRecorder.Code != http.StatusOK || !strings.Contains(readyRecorder.Body.String(), `"status":"ready"`) {
		t.Fatalf("unexpected readiness response: %d %s", readyRecorder.Code, readyRecorder.Body.String())
	}

	for _, path := range []string{
		"/api/server/startup",
		"/api/server/runtime",
		"/api/security/paldefender/status",
	} {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		authorizeTestRequest(req)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s expected 200, got %d: %s", path, rec.Code, rec.Body.String())
		}
	}

	routes := map[string]bool{}
	for _, route := range router.Routes() {
		routes[route.Method+" "+route.Path] = true
	}
	for _, want := range []string{
		"POST /api/players/:id/kick",
		"POST /api/players/:id/ban",
		"POST /api/players/:id/unban",
		"POST /api/server/force-stop",
		"GET /api/server/version",
		"GET /api/server/game-data",
		"GET /api/auth/me",
		"GET /api/server/world",
		"POST /api/server/world/reset",
		"POST /api/server/version/check",
		"POST /api/server/update-if-needed",
		"POST /api/security/paldefender/disable",
		"POST /api/security/paldefender/enable",
		"GET /api/server/host",
		"GET /api/server/docker/plan",
		"POST /api/server/docker/install",
		"GET /api/server/docker/mirrors/plan",
		"POST /api/server/docker/mirrors/configure",
		"POST /api/server/import",
		"GET /api/monitor/snapshot",
		"GET /api/monitor/history",
		"GET /api/schedules",
		"POST /api/schedules",
		"PUT /api/schedules/:id",
		"DELETE /api/schedules/:id",
		"POST /api/schedules/:id/run",
		"GET /api/alerts",
		"POST /api/alerts/:id/ack",
		"POST /api/mods/local/scan",
		"POST /api/mods/local/findings/:id/actions",
		"GET /api/mods/workshop/status",
		"GET /api/mods/workshop/auth/status",
		"POST /api/mods/workshop/auth/start",
		"POST /api/mods/workshop/auth/verify",
		"POST /api/mods/workshop/auth/qr/start",
		"GET /api/mods/workshop/auth/qr/status",
		"DELETE /api/mods/workshop/auth/qr",
		"GET /api/mods/workshop/search",
		"GET /api/mods/workshop/preview",
		"GET /api/mods/workshop/:id",
		"POST /api/mods/workshop/:id/translate",
		"GET /api/ai/translation/config",
		"PUT /api/ai/translation/config",
		"POST /api/ai/translation/test",
		"POST /api/backups/:name/restore",
		"GET /api/backups/:name/download",
		"DELETE /api/backups/:name",
		"POST /api/backups/:name/verify",
		"GET /api/save/index/status",
		"POST /api/save/index/rebuild",
		"GET /api/players",
		"GET /api/players/:id",
		"GET /api/players/:id/inventory",
		"GET /api/guilds",
		"GET /api/guilds/:id",
		"GET /api/bases",
		"GET /api/bases/:id",
		"GET /api/bases/:id/storage",
		"POST /api/bases/:id/clean",
		"GET /api/pals",
		"GET /api/pals/:id",
		"GET /api/map/entities",
		"GET /api/security/paldefender/gm/status",
		"GET /api/security/paldefender/gm/items",
		"GET /api/security/paldefender/gm/players",
		"GET /api/security/paldefender/gm/players/:id",
		"GET /api/security/paldefender/gm/players/:id/inventory",
		"POST /api/security/paldefender/gm/players/:id/items",
		"POST /api/security/paldefender/gm/players/:id/message",
		"POST /api/security/paldefender/gm/players/:id/kick",
		"POST /api/security/paldefender/gm/players/:id/ban",
		"POST /api/security/paldefender/gm/players/:id/unban",
		"POST /api/security/paldefender/gm/broadcast",
	} {
		if !routes[want] {
			t.Fatalf("missing route %s", want)
		}
	}

	req := httptest.NewRequest(http.MethodPost, "/api/mods/local/scan", nil)
	authorizeTestRequest(req)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "permission_denied") {
		t.Fatalf("viewer local Mod scan expected 403, got %d: %s", rec.Code, rec.Body.String())
	}
	req = httptest.NewRequest(http.MethodPost, "/api/mods/local/findings/localmod_test/actions", strings.NewReader(`{"action":"ignore","revision":"old"}`))
	req.Header.Set("Content-Type", "application/json")
	authorizeTestRequest(req)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("viewer local Mod action expected 403, got %d: %s", rec.Code, rec.Body.String())
	}

	req = httptest.NewRequest(http.MethodPost, "/api/server/docker/install", nil)
	authorizeTestRequest(req)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("viewer docker install expected 403, got %d: %s", rec.Code, rec.Body.String())
	}

	req = httptest.NewRequest(http.MethodPost, "/api/server/docker/mirrors/configure", nil)
	authorizeTestRequest(req)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("viewer docker mirror configure expected 403, got %d: %s", rec.Code, rec.Body.String())
	}

	req = httptest.NewRequest(http.MethodPost, "/api/save/index/rebuild", nil)
	authorizeTestRequest(req)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("viewer save index rebuild expected 403, got %d: %s", rec.Code, rec.Body.String())
	}
}

func contractConfig(t *testing.T) appconfig.Config {
	t.Helper()
	root := t.TempDir()
	return appconfig.Config{
		DataDir:           root,
		ServerDir:         filepath.Join(root, "server"),
		WinePrefixDir:     filepath.Join(root, "wineprefix"),
		ToolsDir:          filepath.Join(root, "tools"),
		SteamCMDDir:       filepath.Join(root, "tools", "steamcmd"),
		UploadsDir:        filepath.Join(root, "uploads"),
		BackupsDir:        filepath.Join(root, "backups"),
		LogsDir:           filepath.Join(root, "logs"),
		SaveSourcesDir:    filepath.Join(root, "save-sources"),
		SaveIndexCacheDir: filepath.Join(root, "save-index"),
		DBPath:            filepath.Join(root, "test.db"),
		RequireAuth:       true,
		DockerBinary:      filepath.Join(root, "missing-docker"),
		DockerImage:       "test-image",
		DockerContainer:   "test-container",
		GamePort:          8211,
		QueryPort:         27015,
		RESTPort:          8212,
	}
}

func newContractRouter(t *testing.T, cfg appconfig.Config, role Role) (*gin.Engine, *db.Store) {
	t.Helper()
	if err := cfg.EnsureDirs(); err != nil {
		t.Fatalf("EnsureDirs returned error: %v", err)
	}
	store, err := db.Open(cfg.DBPath)
	if err != nil {
		t.Fatalf("db.Open returned error: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })
	provisionTestPrincipal(t, store, role)
	runner := docker.NewRunner(cfg)
	serverManager := server.NewManager(cfg, store, runner)
	restClient := palrest.New("", "", "")
	router := NewRouter(
		cfg,
		store,
		serverManager,
		mods.NewManager(cfg, store, runner),
		paldefender.NewManager(cfg, store),
		restClient,
		monitor.New(cfg, store, serverManager, restClient),
		scheduler.New(store, serverManager, restClient),
	)
	return router, store
}

type openAPIContract struct {
	Paths      map[string]map[string]any `yaml:"paths"`
	Components struct {
		Schemas map[string]map[string]any `yaml:"schemas"`
	} `yaml:"components"`
}

func readOpenAPIContract(t *testing.T) openAPIContract {
	t.Helper()
	body, err := os.ReadFile(filepath.Join("..", "..", "..", "docs", "openapi.yaml"))
	if err != nil {
		t.Fatalf("read OpenAPI document: %v", err)
	}
	var spec openAPIContract
	if err := yaml.Unmarshal(body, &spec); err != nil {
		t.Fatalf("parse OpenAPI document: %v", err)
	}
	return spec
}

func assertOpenAPIContract(t *testing.T, router *gin.Engine) {
	t.Helper()
	spec := readOpenAPIContract(t)
	documented := map[string]bool{}
	for path, pathItem := range spec.Paths {
		for method, rawOperation := range pathItem {
			switch method {
			case "get", "post", "put", "delete", "patch":
			default:
				continue
			}
			operation, ok := rawOperation.(map[string]any)
			if !ok {
				t.Errorf("OpenAPI operation %s %s is malformed", method, path)
				continue
			}
			key := strings.ToUpper(method) + " /api" + path
			documented[key] = true
			if strings.TrimSpace(fmt.Sprint(operation["operationId"])) == "" {
				t.Errorf("OpenAPI operation %s has no operationId", key)
			}
			if strings.TrimSpace(fmt.Sprint(operation["x-palpanel-permission"])) == "" {
				t.Errorf("OpenAPI operation %s has no permission", key)
			}
		}
	}
	actual := map[string]bool{}
	ginParameter := regexp.MustCompile(`:([A-Za-z_][A-Za-z0-9_]*)`)
	for _, route := range router.Routes() {
		if !strings.HasPrefix(route.Path, "/api/") {
			continue
		}
		path := route.Path
		path = ginParameter.ReplaceAllString(path, `{$1}`)
		actual[route.Method+" "+path] = true
	}
	for key := range actual {
		if !documented[key] {
			t.Errorf("API route is missing from OpenAPI: %s", key)
		}
	}
	for key := range documented {
		if !actual[key] {
			t.Errorf("OpenAPI operation has no API route: %s", key)
		}
	}
}

func TestOpenAPIResponseContract(t *testing.T) {
	spec := readOpenAPIContract(t)
	router, store := newContractRouter(t, contractConfig(t), RoleViewer)

	// SQLite returns a nil slice for an empty job list. Exercise both this
	// wire representation and actual Job values to validate array items.
	t.Run("empty jobs", func(t *testing.T) {
		rec := getContractResponse(router, "/jobs", true)
		spec.assertResponse(t, "/jobs", http.StatusOK, rec)
	})
	for _, status := range []string{"queued", "waiting", "running", "paused", "completed", "failed", "canceled"} {
		id := "contract-" + status
		if _, err := store.CreateJob(t.Context(), id, "contract-test", "Queued"); err != nil {
			t.Fatal(err)
		}
		progress := 0
		if status == "completed" {
			progress = 100
		}
		if err := store.UpdateJob(t.Context(), id, status, progress, status, ""); err != nil {
			t.Fatal(err)
		}
	}
	if err := store.UpsertSaveSource(t.Context(), db.SaveSource{
		ID: "contract-import", Name: "Contract import", Kind: "import",
		Path: filepath.Join(t.TempDir(), "world"),
	}); err != nil {
		t.Fatal(err)
	}

	for _, test := range []struct {
		name, path, documentPath string
		authorized               bool
		status                   int
	}{
		{"health", "/health", "/health", false, http.StatusOK},
		{"ready", "/ready", "/ready", false, http.StatusOK},
		{"auth status anonymous", "/auth/status", "/auth/status", false, http.StatusOK},
		{"auth status signed in", "/auth/status", "/auth/status", true, http.StatusOK},
		{"auth current user", "/auth/me", "/auth/me", true, http.StatusOK},
		{"auth error", "/auth/me", "/auth/me", false, http.StatusUnauthorized},
		{"jobs", "/jobs", "/jobs", true, http.StatusOK},
		{"waiting job", "/jobs/contract-waiting", "/jobs/{id}", true, http.StatusOK},
		{"completed job", "/jobs/contract-completed", "/jobs/{id}", true, http.StatusOK},
		{"missing job", "/jobs/missing", "/jobs/{id}", true, http.StatusNotFound},
		{"server status", "/server/status", "/server/status", true, http.StatusOK},
		{"save sources", "/save-sources", "/save-sources", true, http.StatusOK},
		{"save index status", "/save/index/status", "/save/index/status", true, http.StatusOK},
		{"players", "/players", "/players", true, http.StatusOK},
	} {
		t.Run(test.name, func(t *testing.T) {
			rec := getContractResponse(router, test.path, test.authorized)
			payload := spec.assertResponse(t, test.documentPath, test.status, rec)
			if test.path == "/auth/status" {
				data := contractObject(contractObject(payload)["data"])
				_, hasUser := data["user"]
				if data["initialized"] != true || data["authenticated"] != test.authorized || hasUser != test.authorized {
					t.Fatalf("unexpected authentication state: %v", data)
				}
			}
		})
	}

	t.Run("palworld config format issue", func(t *testing.T) {
		router, cfg, _ := newPalworldConfigSafetyRouter(t)
		writePalworldConfigFixture(t, cfg, "OptionSettings=(AdminPassword=unquoted)")
		rec := getContractResponse(router, "/config/palworld", true)
		spec.assertResponse(t, "/config/palworld", http.StatusOK, rec)
		if !strings.Contains(rec.Body.String(), `"code":"string_not_quoted"`) {
			t.Fatalf("fixture did not produce a format issue: %s", rec.Body)
		}
	})

	t.Run("players with coordinates", func(t *testing.T) {
		indexer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/health":
				_, _ = fmt.Fprint(w, `{"ok":true,"data":{"oodle":true}}`)
			case "/index":
				_, _ = fmt.Fprint(w, `{"ok":true,"data":{"version":1,"parser":"contract-test",
					"players":[{"player_uid":"contract-player","nickname":"Contract Player",
					"location":{"x":11.5,"y":-22.5,"z":33}}]}}`)
			default:
				http.NotFound(w, r)
			}
		}))
		t.Cleanup(indexer.Close)
		cfg := contractConfig(t)
		cfg.SaveIndexerEnabled = true
		cfg.SaveIndexerURL = indexer.URL
		cfg.SaveIndexTimeoutSeconds = 5
		writePlayerSourceWorld(t, filepath.Join(cfg.ServerDir, "Pal", "Saved", "SaveGames", "0", "contract-world"))
		router, _ := newContractRouter(t, cfg, RoleAdmin)
		rebuild := performConfigRequest(t, router, http.MethodPost, "/api/save/index/rebuild", "")
		if rebuild.Code != http.StatusOK {
			t.Fatalf("rebuild player index: %d %s", rebuild.Code, rebuild.Body)
		}
		list := spec.assertResponse(t, "/players", http.StatusOK, getContractResponse(router, "/players", true))
		players, _ := contractObject(contractObject(list)["data"])["players"].([]any)
		if len(players) != 1 {
			t.Fatalf("expected one player fixture, got %v", players)
		}
		detail := spec.assertResponse(t, "/players/{id}", http.StatusOK, getContractResponse(router, "/players/contract-player", true))
		player := contractObject(contractObject(contractObject(detail)["data"])["player"])
		if player["location_x"] != 11.5 || player["location_y"] != -22.5 || player["location_z"] != float64(33) {
			t.Fatalf("unexpected fixture coordinates: %v", player)
		}
	})

	t.Run("reject invalid job payload", func(t *testing.T) {
		rec := getContractResponse(router, "/jobs/contract-completed", true)
		payload := spec.assertResponse(t, "/jobs/{id}", http.StatusOK, rec)
		job := contractObject(contractObject(payload)["data"])
		for _, test := range []struct {
			field string
			value any
		}{
			{"status", "renamed-status"},
			{"progress", "100"},
			{"created_at", "invalid timestamp"},
			{"id", nil}, // remove a required field
		} {
			t.Run(test.field, func(t *testing.T) {
				original := job[test.field]
				if test.value == nil {
					delete(job, test.field)
				} else {
					job[test.field] = test.value
				}
				defer func() { job[test.field] = original }()
				schema := spec.responseSchema(t, "/jobs/{id}", http.StatusOK)
				if err := spec.validateSchema(schema, payload, "$", 0); err == nil ||
					!strings.Contains(err.Error(), "$.data."+test.field) {
					t.Fatalf("expected rejection at $.data.%s, got %v", test.field, err)
				}
			})
		}
	})
}

func getContractResponse(router http.Handler, path string, authorized bool) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/api"+path, nil)
	if authorized {
		authorizeTestRequest(req)
	}
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func contractObject(value any) map[string]any {
	object, _ := value.(map[string]any)
	return object
}

func (spec openAPIContract) responseSchema(t *testing.T, path string, status int) map[string]any {
	t.Helper()
	var value any = spec.Paths[path]
	for _, key := range []string{"get", "responses", strconv.Itoa(status), "content", "application/json", "schema"} {
		value = contractObject(value)[key]
	}
	schema := contractObject(value)
	if len(schema) == 0 || schema["$ref"] == "#/components/schemas/SuccessEnvelope" {
		t.Fatalf("GET %s %d must document a typed JSON response schema", path, status)
	}
	return schema
}

func (spec openAPIContract) assertResponse(t *testing.T, path string, status int, rec *httptest.ResponseRecorder) any {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("GET %s: status = %d, want %d: %s", path, rec.Code, status, rec.Body)
	}
	mediaType, _, err := mime.ParseMediaType(rec.Header().Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		t.Fatalf("GET %s: expected JSON, got Content-Type %q", path, rec.Header().Get("Content-Type"))
	}
	var payload any
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("GET %s: decode response: %v", path, err)
	}
	if err := spec.validateSchema(spec.responseSchema(t, path, status), payload, "$", 0); err != nil {
		t.Fatalf("GET %s %d: %v\nresponse: %s", path, status, err, rec.Body)
	}
	return payload
}

// validateSchema checks the schema subset used by these responses, including
// the date-time format. It reports unknown keywords in schemas it visits.
func (spec openAPIContract) validateSchema(schema map[string]any, value any, path string, depth int) error {
	if depth > 100 || schema == nil {
		return fmt.Errorf("%s: invalid or circular schema", path)
	}
	check := func(child map[string]any, item any, itemPath string) error {
		return spec.validateSchema(child, item, itemPath, depth+1)
	}
	object, isObject := value.(map[string]any)
	array, isArray := value.([]any)
	number, isNumber := value.(float64)
	str, isString := value.(string)
	_, isBool := value.(bool)
	matchesType := func(kind any) bool {
		switch kind {
		case "object":
			return isObject
		case "array":
			return isArray
		case "string":
			return isString
		case "boolean":
			return isBool
		case "integer":
			return isNumber && math.Trunc(number) == number
		case "number":
			return isNumber
		case "null":
			return value == nil
		}
		return false
	}
	if kind, ok := schema["type"]; ok {
		matches := false
		if union, ok := kind.([]any); ok {
			matches = slices.ContainsFunc(union, matchesType)
		} else {
			matches = matchesType(kind)
		}
		if !matches {
			return fmt.Errorf("%s: got %T, want %v", path, value, kind)
		}
	}
	for key, constraint := range schema {
		switch key {
		case "type", "title", "description", "examples", "default":
		case "$ref":
			const prefix = "#/components/schemas/"
			name, local := strings.CutPrefix(fmt.Sprint(constraint), prefix)
			if !local || spec.Components.Schemas[name] == nil {
				return fmt.Errorf("%s: unresolved schema reference %v", path, constraint)
			}
			if err := check(spec.Components.Schemas[name], value, path); err != nil {
				return err
			}
		case "anyOf":
			var failures []string
			alternatives, _ := constraint.([]any)
			for _, option := range alternatives {
				if err := check(contractObject(option), value, path); err != nil {
					failures = append(failures, err.Error())
				}
			}
			if len(alternatives) == len(failures) {
				return fmt.Errorf("%s: no anyOf match (%s)", path, strings.Join(failures, "; "))
			}
		case "required":
			if isObject {
				fields, _ := constraint.([]any)
				for _, field := range fields {
					name := fmt.Sprint(field)
					if _, ok := object[name]; !ok {
						return fmt.Errorf("%s.%s: required field is missing", path, name)
					}
				}
			}
		case "properties":
			for name, field := range contractObject(constraint) {
				if item, ok := object[name]; ok {
					if err := check(contractObject(field), item, path+"."+name); err != nil {
						return err
					}
				}
			}
		case "additionalProperties":
			for name, item := range object {
				if _, ok := contractObject(schema["properties"])[name]; ok {
					continue
				}
				if allow, ok := constraint.(bool); ok {
					if !allow {
						return fmt.Errorf("%s.%s: additional property is forbidden", path, name)
					}
				} else if err := check(contractObject(constraint), item, path+"."+name); err != nil {
					return err
				}
			}
		case "items":
			for i, item := range array {
				if err := check(contractObject(constraint), item, fmt.Sprintf("%s[%d]", path, i)); err != nil {
					return err
				}
			}
		case "enum":
			options, _ := constraint.([]any)
			if !slices.ContainsFunc(options, func(option any) bool { return contractEqual(option, value) }) {
				return fmt.Errorf("%s: %v is not in enum %v", path, value, options)
			}
		case "const":
			if !contractEqual(constraint, value) {
				return fmt.Errorf("%s: got %v, want %v", path, value, constraint)
			}
		case "minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems":
			limit, err := strconv.ParseFloat(fmt.Sprint(constraint), 64)
			if err != nil {
				return fmt.Errorf("%s: malformed %s: %w", path, key, err)
			}
			var measured float64
			var applicable bool
			switch key {
			case "minimum", "maximum":
				measured, applicable = number, isNumber
			case "minLength", "maxLength":
				measured, applicable = float64(utf8.RuneCountInString(str)), isString
			case "minItems", "maxItems":
				measured, applicable = float64(len(array)), isArray
			}
			if applicable && ((strings.HasPrefix(key, "min") && measured < limit) ||
				(strings.HasPrefix(key, "max") && measured > limit)) {
				return fmt.Errorf("%s: %g violates %s %g", path, measured, key, limit)
			}
		case "format":
			if isString && constraint == "date-time" {
				if _, err := time.Parse(time.RFC3339, str); err != nil {
					return fmt.Errorf("%s: invalid date-time: %w", path, err)
				}
			}
		case "pattern":
			pattern, err := regexp.Compile(fmt.Sprint(constraint))
			if err != nil {
				return fmt.Errorf("%s: malformed pattern: %w", path, err)
			}
			if isString && !pattern.MatchString(str) {
				return fmt.Errorf("%s: %q does not match %s", path, str, pattern)
			}
		default:
			return fmt.Errorf("%s: unsupported schema keyword %q", path, key)
		}
	}
	return nil
}

func contractEqual(schemaValue, jsonValue any) bool {
	want, wantErr := json.Marshal(schemaValue)
	got, gotErr := json.Marshal(jsonValue)
	return wantErr == nil && gotErr == nil && string(want) == string(got)
}

func TestOpenAPIAuthenticationAndModImportSchemas(t *testing.T) {
	type schemaReference struct {
		Ref string `yaml:"$ref"`
	}
	type response struct {
		Content map[string]struct {
			Schema schemaReference `yaml:"schema"`
		} `yaml:"content"`
	}
	type operation struct {
		Permission string `yaml:"x-palpanel-permission"`
		Parameters []struct {
			Name     string `yaml:"name"`
			In       string `yaml:"in"`
			Required bool   `yaml:"required"`
		} `yaml:"parameters"`
		RequestBody struct {
			Content map[string]struct {
				Schema schemaReference `yaml:"schema"`
			} `yaml:"content"`
		} `yaml:"requestBody"`
		Responses map[string]response `yaml:"responses"`
	}
	var spec struct {
		Paths map[string]struct {
			Get    operation `yaml:"get"`
			Post   operation `yaml:"post"`
			Put    operation `yaml:"put"`
			Delete operation `yaml:"delete"`
		} `yaml:"paths"`
		Components struct {
			SecuritySchemes map[string]struct {
				Type   string `yaml:"type"`
				In     string `yaml:"in"`
				Name   string `yaml:"name"`
				Scheme string `yaml:"scheme"`
			} `yaml:"securitySchemes"`
			Schemas map[string]struct {
				Properties map[string]struct {
					WriteOnly bool `yaml:"writeOnly"`
				} `yaml:"properties"`
			} `yaml:"schemas"`
		} `yaml:"components"`
	}
	body, err := os.ReadFile(filepath.Join("..", "..", "..", "docs", "openapi.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if err := yaml.Unmarshal(body, &spec); err != nil {
		t.Fatal(err)
	}

	community := spec.Paths["/community-servers"].Get
	communityParameters := map[string]bool{}
	for _, parameter := range community.Parameters {
		communityParameters[parameter.Name] = true
	}
	for _, name := range []string{"region", "search", "min_players", "max_players", "password", "version", "status", "page", "page_size"} {
		if !communityParameters[name] {
			t.Errorf("GET /community-servers is missing query parameter %s", name)
		}
	}
	for _, response := range []string{"200", "400", "401", "429", "502", "503"} {
		if _, ok := community.Responses[response]; !ok {
			t.Errorf("GET /community-servers is missing response %s", response)
		}
	}
	for _, schema := range []string{"CommunityServer", "CommunityServerResult", "CommunityServerSourceStatus", "CommunityServerResultEnvelope", "CommunityServerSourceStatusEnvelope"} {
		if _, ok := spec.Components.Schemas[schema]; !ok {
			t.Errorf("OpenAPI is missing schema %s", schema)
		}
	}
	for _, schema := range []string{"SafeLifecycleRequest", "BreedingStatus", "AstrBotControlRequest", "AstrBotCommunityServerRequest", "AstrBotServerStatus", "ModConfigFile", "ModConfigDocument", "ModConfigWriteRequest", "ModConfigRestoreRequest", "ModConfigBackup", "ModConfigurationAdapter", "ModConfigurationActionRequest", "ModConfigurationActionResult"} {
		if _, ok := spec.Components.Schemas[schema]; !ok {
			t.Errorf("OpenAPI is missing schema %s", schema)
		}
	}
	for _, operation := range []operation{
		spec.Paths["/mods/configurations/{adapter}"].Get,
		spec.Paths["/mods/configurations/{adapter}"].Put,
		spec.Paths["/mods/configurations/{adapter}/backups"].Get,
		spec.Paths["/mods/configurations/{adapter}/backups/{backup}/restore"].Post,
	} {
		var hasFile bool
		for _, parameter := range operation.Parameters {
			if parameter.Name == "file" && parameter.In == "query" {
				hasFile = true
			}
		}
		if !hasFile {
			t.Error("Mod adapter operation is missing the opaque file query parameter")
		}
	}

	assertRequestSchema := func(path, mediaType, want string) {
		t.Helper()
		got := spec.Paths[path].Post.RequestBody.Content[mediaType].Schema.Ref
		if got != "#/components/schemas/"+want {
			t.Errorf("%s %s request schema = %q, want %s", path, mediaType, got, want)
		}
	}
	assertRequestSchema("/auth/register", "application/json", "AuthCredentials")
	assertRequestSchema("/auth/login", "application/json", "AuthCredentials")
	assertRequestSchema("/auth/api-keys", "application/json", "DevelopmentKeyInput")
	assertRequestSchema("/mods/import/inspect", "application/json", "ModImportInspectRequest")
	assertRequestSchema("/mods/import/inspect", "multipart/form-data", "ModImportUploadRequest")
	assertRequestSchema("/mods/import/inspect/{id}/select", "application/json", "ModImportSelectRequest")
	assertRequestSchema("/mods/import", "application/json", "ModImportRequest")
	assertRequestSchema("/save-sources/import/inspect", "multipart/form-data", "SaveImportInspectRequest")
	assertRequestSchema("/save-sources/import/inspect/{id}/select", "application/json", "SaveImportSelectRequest")
	assertRequestSchema("/save-sources/import", "multipart/form-data", "SaveSourceImportRequest")
	assertRequestSchema("/save-sources/import", "application/json", "SaveImportCommitRequest")
	if got := spec.Paths["/save-sources/import"].Post.Responses["409"].Content["application/json"].Schema.Ref; got != "#/components/schemas/SaveImportConflictEnvelope" {
		t.Errorf("save import 409 response schema = %q", got)
	}
	assertRequestSchema("/security/paldefender/gm/players/{id}/items", "application/json", "PalDefenderGiveItemsRequest")
	assertRequestSchema("/security/paldefender/gm/players/{id}/custom-pals", "application/json", "PalDefenderGiveCustomPalsRequest")
	assertRequestSchema("/security/paldefender/gm/players/{id}/message", "application/json", "PalDefenderMessageRequest")
	assertRequestSchema("/security/paldefender/gm/broadcast", "application/json", "PalDefenderBroadcastRequest")
	for _, path := range []string{
		"/security/paldefender/gm/players/{id}/items",
		"/security/paldefender/gm/players/{id}/custom-pals",
		"/security/paldefender/gm/players/{id}/message",
		"/security/paldefender/gm/players/{id}/kick",
		"/security/paldefender/gm/players/{id}/ban",
		"/security/paldefender/gm/players/{id}/unban",
		"/security/paldefender/gm/broadcast",
	} {
		var found bool
		for _, parameter := range spec.Paths[path].Post.Parameters {
			if parameter.Name == "Idempotency-Key" && parameter.In == "header" && parameter.Required {
				found = true
				break
			}
		}
		if !found {
			t.Errorf("POST %s must require the Idempotency-Key header", path)
		}
	}
	assertRequestSchema("/ai/translation/test", "application/json", "AITranslationConfigUpdate")
	assertRequestSchema("/settings/network-proxy/test", "application/json", "NetworkProxyTestRequest")
	assertRequestSchema("/server/safe-stop", "application/json", "SafeLifecycleRequest")
	assertRequestSchema("/server/safe-restart", "application/json", "SafeLifecycleRequest")
	assertRequestSchema("/integrations/astrbot/server-control", "application/json", "AstrBotControlRequest")
	assertRequestSchema("/integrations/astrbot/community-servers", "application/json", "AstrBotCommunityServerRequest")
	assertRequestSchema("/mods/configurations/{adapter}/backups/{backup}/restore", "application/json", "ModConfigRestoreRequest")
	assertRequestSchema("/mods/configurations/{adapter}/actions", "application/json", "ModConfigurationActionRequest")
	assertRequestSchema("/mods/{id}/files/{file}/backups/{backup}/restore", "application/json", "ModConfigRestoreRequest")
	if got := spec.Paths["/mods/configurations/{adapter}"].Put.RequestBody.Content["application/json"].Schema.Ref; got != "#/components/schemas/ModConfigWriteRequest" {
		t.Errorf("PUT /mods/configurations/{adapter} request schema = %q", got)
	}
	if got := spec.Paths["/mods/{id}/files/{file}"].Put.RequestBody.Content["application/json"].Schema.Ref; got != "#/components/schemas/ModConfigWriteRequest" {
		t.Errorf("PUT /mods/{id}/files/{file} request schema = %q", got)
	}
	if got := spec.Paths["/ai/translation/config"].Put.RequestBody.Content["application/json"].Schema.Ref; got != "#/components/schemas/AITranslationConfigUpdate" {
		t.Errorf("PUT /ai/translation/config request schema = %q", got)
	}
	if got := spec.Paths["/config/palworld"].Put.RequestBody.Content["application/json"].Schema.Ref; got != "#/components/schemas/PalworldConfigUpdateRequest" {
		t.Errorf("PUT /config/palworld request schema = %q", got)
	}
	if got := spec.Paths["/config/palworld/apply"].Post.RequestBody.Content["application/json"].Schema.Ref; got != "#/components/schemas/PalworldConfigApplyRequest" {
		t.Errorf("POST /config/palworld/apply request schema = %q", got)
	}
	if got := spec.Paths["/config/palworld/validate"].Post.RequestBody.Content["application/json"].Schema.Ref; got != "#/components/schemas/PalworldConfigValidateRequest" {
		t.Errorf("POST /config/palworld/validate request schema = %q", got)
	}
	for _, operation := range []struct {
		name string
		ref  string
	}{
		{name: "GET /config/palworld", ref: spec.Paths["/config/palworld"].Get.Responses["200"].Content["application/json"].Schema.Ref},
		{name: "PUT /config/palworld", ref: spec.Paths["/config/palworld"].Put.Responses["200"].Content["application/json"].Schema.Ref},
	} {
		if operation.ref != "#/components/schemas/PalworldConfigEnvelope" {
			t.Errorf("%s response schema = %q", operation.name, operation.ref)
		}
	}
	if got := spec.Paths["/config/palworld/apply"].Post.Responses["202"].Content["application/json"].Schema.Ref; got != "#/components/schemas/JobEnvelope" {
		t.Errorf("POST /config/palworld/apply response schema = %q", got)
	}
	if got := spec.Paths["/config/palworld/schema"].Get.Responses["200"].Content["application/json"].Schema.Ref; got != "#/components/schemas/PalworldConfigSchemaEnvelope" {
		t.Errorf("GET /config/palworld/schema response schema = %q", got)
	}
	if got := spec.Paths["/config/palworld/validate"].Post.Responses["200"].Content["application/json"].Schema.Ref; got != "#/components/schemas/PalworldConfigValidationEnvelope" {
		t.Errorf("POST /config/palworld/validate response schema = %q", got)
	}
	for _, property := range []string{"revision_sha256", "secret_state", "format_issues", "draft"} {
		if _, ok := spec.Components.Schemas["PalworldConfig"].Properties[property]; !ok {
			t.Errorf("PalworldConfig is missing %s", property)
		}
	}
	if got := spec.Paths["/settings/network-proxy"].Put.RequestBody.Content["application/json"].Schema.Ref; got != "#/components/schemas/NetworkProxyConfigUpdate" {
		t.Errorf("PUT /settings/network-proxy request schema = %q", got)
	}
	for _, property := range []string{"install_proxy_url", "community_proxy_url"} {
		if !spec.Components.Schemas["NetworkProxyConfigUpdate"].Properties[property].WriteOnly {
			t.Errorf("NetworkProxyConfigUpdate.%s must be writeOnly", property)
		}
	}
	for _, property := range []string{"api_key", "proxy_url", "custom_headers"} {
		if !spec.Components.Schemas["AITranslationConfigUpdate"].Properties[property].WriteOnly {
			t.Errorf("AITranslationConfigUpdate.%s must be writeOnly", property)
		}
	}
	for _, tt := range []struct {
		method, path, want string
	}{
		{"POST", "/community-servers/refresh", "ops:trigger"},
		{"POST", "/mods/local/scan", "ops:trigger"},
		{"POST", "/breeding/presets", "breeding:write"},
		{"DELETE", "/breeding/presets/{id}", "breeding:write"},
		{"POST", "/breeding/custom-containers", "breeding:write"},
		{"DELETE", "/breeding/custom-containers/{id}", "breeding:write"},
		{"POST", "/breeding/jobs", "breeding:write"},
		{"POST", "/breeding/jobs/{id}/pause", "breeding:write"},
		{"POST", "/breeding/jobs/{id}/resume", "breeding:write"},
		{"POST", "/breeding/jobs/{id}/cancel", "breeding:write"},
		{"GET", "/breeding/presets", "read"},
		{"GET", "/breeding/custom-containers", "read"},
	} {
		path := spec.Paths[tt.path]
		op := map[string]operation{"POST": path.Post, "DELETE": path.Delete, "GET": path.Get}[tt.method]
		if op.Permission != tt.want {
			t.Errorf("%s %s permission = %q, want %q", tt.method, tt.path, op.Permission, tt.want)
		}
	}
	if _, ok := spec.Paths["/mods/local/scan"].Post.Responses["200"]; !ok {
		t.Error("POST /mods/local/scan does not document its 200 response")
	}
	if permission := spec.Paths["/mods/local/findings/{id}/actions"].Post.Permission; permission != "mods:write" {
		t.Errorf("POST /mods/local/findings/{id}/actions permission = %q, want mods:write", permission)
	}
	if permission := spec.Paths["/mods/configurations/{adapter}/actions"].Post.Permission; permission != "mods:write" {
		t.Errorf("POST /mods/configurations/{adapter}/actions permission = %q, want mods:write", permission)
	}
	if permission := spec.Paths["/mods/workshop/auth/start"].Post.Permission; permission != "security:write" {
		t.Errorf("POST /mods/workshop/auth/start permission = %q, want security:write", permission)
	}
	if permission := spec.Paths["/mods/workshop/auth/verify"].Post.Permission; permission != "security:write" {
		t.Errorf("POST /mods/workshop/auth/verify permission = %q, want security:write", permission)
	}
	assertRequestSchema("/mods/local/findings/{id}/actions", "application/json", "LocalModActionRequest")

	responses := spec.Paths["/mods/import"].Post.Responses
	if _, ok := responses["202"]; !ok {
		t.Error("POST /mods/import does not document its 202 Job response")
	}
	if _, ok := responses["200"]; ok {
		t.Error("POST /mods/import must not document a synchronous 200 response")
	}
	cookie := spec.Components.SecuritySchemes["sessionCookie"]
	if cookie.Type != "apiKey" || cookie.In != "cookie" || cookie.Name != "palpanel_session" {
		t.Errorf("session cookie security scheme = %#v", cookie)
	}
	key := spec.Components.SecuritySchemes["developmentKey"]
	if key.Type != "http" || key.Scheme != "bearer" {
		t.Errorf("development key security scheme = %#v", key)
	}
}
