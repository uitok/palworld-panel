package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"palpanel/internal/appconfig"
	"palpanel/internal/networkproxy"
)

func TestDockerInstallRegistryPolicy(t *testing.T) {
	probe := func(_ context.Context, rawURL string) sourceProbeResult {
		for i, def := range dockerRegistryMirrorDefinitions {
			if rawURL == def.URL {
				return sourceProbeResult{Available: true, Latency: time.Duration(20-i) * time.Millisecond}
			}
		}
		return sourceProbeResult{Error: "unknown URL"}
	}
	defer stubDockerMirrorProbe(probe)()
	want := []string{"https://free.hubfast.cn", "https://docker.xuanyuan.me", "https://docker.jiaxin.site", "https://dockerproxy.link"}
	for _, tc := range []struct {
		name, source, mode string
		direct             bool
		probeHub           bool
		want               []string
	}{
		{"domestic-package-source", "tuna", "auto", true, false, want},
		{"unreachable-docker-hub", "official", "auto", false, true, want},
		{"reachable-docker-hub", "official", "auto", true, true, nil},
		{"explicit-none", "aliyun", "none", false, false, nil},
		{"explicit-id", "official", "one_ms", true, false, []string{"https://docker.1ms.run"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			probed := false
			got := dockerInstallMirrors(t.Context(), tc.source, tc.mode, func() bool {
				probed = true
				return tc.direct
			})
			if probed != tc.probeHub || !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("mirrors = %v, probeHub = %v; want %v, %v", got, probed, tc.want, tc.probeHub)
			}
		})
	}
}

func TestDockerPackageAndRegistryProbesUseManagedProxy(t *testing.T) {
	requests := make(chan string, 2)
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests <- r.Method + " " + r.URL.String()
		if r.URL.Path == "/v2/" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer proxy.Close()
	cfg := appconfig.Config{DataDir: t.TempDir()}
	enabled, proxyURL := true, proxy.URL
	if _, err := networkproxy.New(cfg).Update(networkproxy.ConfigUpdate{InstallEnabled: &enabled, InstallProxyURL: &proxyURL}); err != nil {
		t.Fatal(err)
	}
	ctx := (Manager{cfg: cfg}).withDockerProbeClient(t.Context())
	const endpoint = "http://docker-probe.invalid"
	if got := probeDockerSource(ctx, endpoint+"/gpg"); !got.Available {
		t.Fatalf("package source probe failed: %+v", got)
	}
	if got := probeDockerRegistryMirror(ctx, endpoint); !got.Available {
		t.Fatalf("registry probe failed: %+v", got)
	}
	if a, b := <-requests, <-requests; a != "HEAD "+endpoint+"/gpg" || b != "GET "+endpoint+"/v2/" {
		t.Fatalf("unexpected proxy requests %q, %q", a, b)
	}
}

func TestDockerSharedInstallerBlocksMatchStandaloneController(t *testing.T) {
	path := filepath.Join("..", "..", "..", "scripts", "palpanelctl")
	body, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	for name, embedded := range map[string]string{"DAEMON": dockerDaemonShell, "SETUP": dockerSetupShell} {
		block := "# BEGIN SHARED DOCKER " + name + "\n" + embedded + "# END SHARED DOCKER " + name + "\n"
		if !strings.Contains(string(body), block) {
			t.Errorf("shared installer block %s differs in palpanelctl", name)
		}
	}
}

func TestDockerMirrorSupport(t *testing.T) {
	t.Setenv("PATH", t.TempDir())
	for _, tc := range []struct {
		name string
		host HostCapabilities
		code string
	}{
		{"Windows", HostCapabilities{OS: "windows"}, "unsupported_os"},
		{"missing CLI", HostCapabilities{OS: "linux", Systemd: true}, "docker_not_installed"},
		{"missing service manager", HostCapabilities{OS: "linux", Docker: DockerCapability{CLIInstalled: true}}, "no_service_manager"},
		{"systemd", HostCapabilities{OS: "linux", Systemd: true, Docker: DockerCapability{CLIInstalled: true}}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ok, code, message := dockerMirrorSupport(tc.host)
			if ok != (tc.code == "") || code != tc.code || (message == "") != ok {
				t.Errorf("support = %t, %q, %q, want code %q", ok, code, message, tc.code)
			}
		})
	}
}

func TestDockerMirrorPlanWithoutDocker(t *testing.T) {
	m := offlineDockerTestManager(t)
	const mirrorURL = "https://docker.1ms.run"
	defer stubDockerMirrorProbe(func(_ context.Context, url string) sourceProbeResult {
		return sourceProbeResult{Available: url == mirrorURL}
	})()

	plan, err := m.DockerMirrorPlan(t.Context(), "auto")
	code := "unsupported_os"
	if runtime.GOOS == "linux" {
		code = "docker_not_installed"
	}
	if err != nil || plan.Supported || plan.DockerInstalled || plan.CanAutoConfigure || plan.RequiresManual ||
		plan.ErrorCode != code || !slices.Equal(plan.SelectedMirrors, []string{mirrorURL}) {
		t.Fatalf("mirror plan = %+v, %v", plan, err)
	}
	if runtime.GOOS == "linux" {
		if plan.ScriptPath != filepath.Join(m.cfg.ToolsDir, dockerMirrorScriptName) ||
			!strings.Contains(plan.Script, mirrorURL) || !strings.HasPrefix(plan.ManualCommand, "sudo bash ") {
			t.Fatalf("unexpected manual script details: %+v", plan)
		}
		assertMigrationFile(t, plan.ScriptPath, plan.Script)
	} else if plan.ScriptPath != "" || plan.ManualCommand != "" {
		t.Fatalf("unexpected script for non-Linux host: %+v", plan)
	}
	_, err = m.ConfigureDockerMirrors(t.Context(), DockerMirrorRequest{Mirror: "auto"})
	assertDockerValidationError(t, err, http.StatusBadRequest, code)
}

func TestDockerMirrorPlanWithReadyEngine(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("mirror configuration is supported only on Linux")
	}
	m := offlineDockerTestManager(t)
	m.cfg.DockerBinary = writeExecutableFixture(t, m.cfg.ToolsDir, "fixture-docker", "echo 28.0.1")

	serviceDir := t.TempDir()
	writeExecutableFixture(t, serviceDir, "service", "exit 99")
	t.Setenv("PATH", serviceDir)
	defer stubDockerMirrorProbe(func(context.Context, string) sourceProbeResult {
		return sourceProbeResult{Error: "offline"}
	})()

	plan, err := m.DockerMirrorPlan(t.Context(), "auto")
	if err != nil || !plan.Supported || !plan.DockerReady || plan.ErrorCode != "no_mirror_available" ||
		plan.Message == "" || plan.CanAutoConfigure || plan.RequiresManual || len(plan.SelectedMirrors) != 0 {
		t.Fatalf("unavailable mirror plan = %+v, %v", plan, err)
	}
	_, err = m.ConfigureDockerMirrors(t.Context(), DockerMirrorRequest{Mirror: "auto"})
	assertDockerValidationError(t, err, http.StatusConflict, "no_mirror_available")

	plan, err = m.DockerMirrorPlan(t.Context(), "none")
	if err != nil || plan.ErrorCode != "" || plan.Message == "" || plan.ScriptPath != "" {
		t.Fatalf("disabled mirror plan = %+v, %v", plan, err)
	}

	// The isolated PATH contains no sudo. Root can still configure a
	// reachable mirror, while non-root callers receive a manual command.
	const mirrorURL = "https://docker.1ms.run"
	defer stubDockerMirrorProbe(func(_ context.Context, url string) sourceProbeResult {
		return sourceProbeResult{Available: url == mirrorURL}
	})()
	plan, err = m.DockerMirrorPlan(t.Context(), "one_ms")
	isRoot := os.Geteuid() == 0
	if err != nil || !plan.Supported || !slices.Equal(plan.SelectedMirrors, []string{mirrorURL}) ||
		plan.CanAutoConfigure != isRoot || plan.RequiresManual == isRoot {
		t.Fatalf("mirror plan with an available mirror = %+v, %v", plan, err)
	}
	if !isRoot {
		if plan.ErrorCode != "sudo_required" || plan.ManualCommand == "" {
			t.Fatalf("expected manual mirror configuration: %+v", plan)
		}
		_, err := m.ConfigureDockerMirrors(t.Context(), DockerMirrorRequest{Mirror: "one_ms"})
		assertDockerValidationError(t, err, http.StatusConflict, "sudo_required")
	}
}

func TestWriteDockerMirrorScript(t *testing.T) {
	checkDockerScriptWriter(t, dockerMirrorScriptName, "empty Docker mirror script", Manager.writeDockerMirrorScript)
}

func TestReadDockerDaemonMirrors(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "daemon.json")
	if mirrors, err := readDockerDaemonMirrors(path); err != nil || len(mirrors) != 0 {
		t.Fatalf("missing daemon config = %v, %v", mirrors, err)
	}
	writeFile(t, path, `{"registry-mirrors":["https://mirror.example/"]}`)
	if mirrors, err := readDockerDaemonMirrors(path); err != nil || !slices.Equal(mirrors, []string{"https://mirror.example"}) {
		t.Fatalf("saved daemon config = %v, %v", mirrors, err)
	}
	writeFile(t, path, "{ broken JSON")
	if _, err := readDockerDaemonMirrors(path); err == nil {
		t.Error("readDockerDaemonMirrors accepted malformed JSON")
	}
	if _, err := readDockerDaemonMirrors(dir); err == nil {
		t.Error("readDockerDaemonMirrors accepted a directory")
	}
}
