package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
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
