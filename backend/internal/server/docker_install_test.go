package server

import (
	"context"
	"errors"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"palpanel/internal/appconfig"
)

func TestRecommendedRuntimeForOS(t *testing.T) {
	cases := []struct {
		goos string
		want string
	}{
		{goos: "windows", want: RuntimeWindowsSteamCMD},
		{goos: "linux", want: RuntimeWineDocker},
		{goos: "darwin", want: RuntimeWineDocker},
	}
	for _, tc := range cases {
		if got := RecommendedRuntimeForOS(tc.goos); got != tc.want {
			t.Fatalf("RecommendedRuntimeForOS(%q) = %q, want %q", tc.goos, got, tc.want)
		}
	}
}

func TestSelectDockerInstallSourceAutoPicksFastestAvailable(t *testing.T) {
	restore := stubDockerProbe(func(_ context.Context, rawURL string) sourceProbeResult {
		switch {
		case strings.Contains(rawURL, "aliyun"):
			return sourceProbeResult{Available: true, Latency: 10 * time.Millisecond}
		case strings.Contains(rawURL, "download.docker.com"):
			return sourceProbeResult{Available: true, Latency: 80 * time.Millisecond}
		default:
			return sourceProbeResult{Error: "unreachable", Latency: 2 * time.Second}
		}
	})
	defer restore()

	selected, sources := selectDockerInstallSource(context.Background(), debianHost(), "auto")
	if selected.ID != "aliyun" {
		t.Fatalf("expected aliyun source, got %#v", selected)
	}
	if len(sources) != 4 {
		t.Fatalf("expected four source candidates, got %d", len(sources))
	}
}

func TestDockerDerivedPackageRepositories(t *testing.T) {
	for _, tc := range []struct{ id, like, repo string }{
		{"alinux", "rhel centos fedora", "centos"}, {"tencentos", "", "centos"},
		{"anolis", "", "centos"}, {"openeuler", "", "centos"}, {"opencloudos", "", "centos"},
		{"amzn", "fedora", "centos"}, {"ol", "", "centos"}, {"custom", "rhel fedora", "centos"},
		{"linuxmint", "ubuntu debian", "ubuntu"}, {"pop", "", "ubuntu"}, {"zorin", "", "ubuntu"},
		{"kali", "debian", "debian"}, {"uos", "", "debian"}, {"kylin", "", "ubuntu"},
	} {
		t.Run(tc.id, func(t *testing.T) {
			host := HostCapabilities{OS: "linux", DistroID: tc.id, DistroIDLike: tc.like}
			if got, ok := dockerRepoDistro(host); !ok || got != tc.repo {
				t.Fatalf("repository = %q, %v; want %q", got, ok, tc.repo)
			}
		})
	}
}

func TestDockerTunaRepositoryAndRpmRelease(t *testing.T) {
	defer stubDockerProbe(func(_ context.Context, _ string) sourceProbeResult { return sourceProbeResult{} })()
	host := HostCapabilities{OS: "linux", DistroID: "alinux", DistroVersion: "3", PackageManager: "dnf"}
	source, _ := selectDockerInstallSource(context.Background(), host, "tuna")
	if source.URL != "https://mirrors.tuna.tsinghua.edu.cn/docker-ce/linux/centos" {
		t.Fatalf("unexpected TUNA repo: %#v", source)
	}
	script := buildDockerInstallScript(host, source, nil, "", "")
	for _, want := range []string{"DOCKER_RPM_RELEASE='8'", `sed -i "s|https://download.docker.com|${SOURCE_URL%/}|g"`, "systemctl restart palpanel.service"} {
		if !strings.Contains(script, want) {
			t.Errorf("install script missing %q", want)
		}
	}
}

func TestSelectDockerInstallSourceFallsBackToOfficialWhenAllFail(t *testing.T) {
	restore := stubDockerProbe(func(_ context.Context, _ string) sourceProbeResult {
		return sourceProbeResult{Error: "timeout", Latency: 2 * time.Second}
	})
	defer restore()

	selected, _ := selectDockerInstallSource(context.Background(), debianHost(), "auto")
	if selected.ID != "official" {
		t.Fatalf("expected official fallback, got %#v", selected)
	}
	if selected.Error == "" {
		t.Fatalf("expected fallback source to carry probe error")
	}
}

func TestSelectDockerInstallSourceManualOverride(t *testing.T) {
	restore := stubDockerProbe(func(_ context.Context, rawURL string) sourceProbeResult {
		if strings.Contains(rawURL, "aliyun") {
			return sourceProbeResult{Available: true, Latency: time.Millisecond}
		}
		return sourceProbeResult{Available: true, Latency: 100 * time.Millisecond}
	})
	defer restore()

	selected, _ := selectDockerInstallSource(context.Background(), debianHost(), "official")
	if selected.ID != "official" {
		t.Fatalf("expected manual official source, got %#v", selected)
	}
}

func TestSudoCapabilityFromProbe(t *testing.T) {
	root := sudoCapabilityFromProbe(true, true, nil, "")
	if !root.CanElevate || !root.IsRoot {
		t.Fatalf("expected root to be able to elevate: %#v", root)
	}
	passwordless := sudoCapabilityFromProbe(false, true, nil, "")
	if !passwordless.CanElevate || !passwordless.Passwordless {
		t.Fatalf("expected passwordless sudo: %#v", passwordless)
	}
	needsPassword := sudoCapabilityFromProbe(false, true, errors.New("exit status 1"), "sudo: a password is required")
	if !needsPassword.NeedsPassword || needsPassword.CanElevate {
		t.Fatalf("expected sudo password requirement: %#v", needsPassword)
	}
	noSudo := sudoCapabilityFromProbe(false, false, errors.New("not found"), "")
	if noSudo.SudoInstalled || noSudo.CanElevate {
		t.Fatalf("expected no sudo capability: %#v", noSudo)
	}
}

func TestDockerInstallSupport(t *testing.T) {
	if ok, code, _ := dockerInstallSupport(debianHost()); !ok || code != "" {
		t.Fatalf("expected supported Debian host, got ok=%v code=%q", ok, code)
	}
	host := debianHost()
	host.Systemd = false
	if ok, code, _ := dockerInstallSupport(host); ok || code != "no_systemd" {
		t.Fatalf("expected no_systemd, got ok=%v code=%q", ok, code)
	}
	host = debianHost()
	host.DistroID = "arch"
	if ok, code, _ := dockerInstallSupport(host); ok || code != "unsupported_distribution" {
		t.Fatalf("expected unsupported_distribution, got ok=%v code=%q", ok, code)
	}
	host = debianHost()
	host.PackageManager = ""
	if ok, code, _ := dockerInstallSupport(host); ok || code != "unsupported_package_manager" {
		t.Fatalf("expected unsupported_package_manager, got ok=%v code=%q", ok, code)
	}
}

func TestBuildDockerInstallScriptForDebianApt(t *testing.T) {
	script := buildDockerInstallScript(debianHost(), DockerInstallSource{
		ID:  "official",
		URL: "https://download.docker.com/linux/debian",
	}, nil, "", "")
	for _, want := range []string{
		"apt-get install -y ca-certificates curl gnupg",
		"docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin",
		"https://download.docker.com/linux/debian",
		"VERSION_CODENAME",
		"systemctl enable --now docker",
	} {
		if !strings.Contains(script, want) {
			t.Fatalf("apt script missing %q:\n%s", want, script)
		}
	}
}

func TestBuildDockerInstallScriptForRpmManagers(t *testing.T) {
	for _, host := range []HostCapabilities{
		{OS: "linux", DistroID: "fedora", PackageManager: "dnf", Systemd: true},
		{OS: "linux", DistroID: "centos", PackageManager: "yum", Systemd: true},
	} {
		script := buildDockerInstallScript(host, DockerInstallSource{
			ID:  "aliyun",
			URL: "https://mirrors.aliyun.com/docker-ce/linux/" + host.DistroID,
		}, nil, "", "")
		for _, want := range []string{
			"config-manager --add-repo \"$REPO_URL\"",
			"\"$pm\" -y install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin",
			"ADD_CURRENT_USER_TO_DOCKER_GROUP",
		} {
			if !strings.Contains(script, want) {
				t.Fatalf("rpm script for %s missing %q:\n%s", host.PackageManager, want, script)
			}
		}
	}
}

func TestSelectDockerRegistryMirrorsAutoPicksFastestAvailable(t *testing.T) {
	restore := stubDockerMirrorProbe(func(_ context.Context, rawURL string) sourceProbeResult {
		switch {
		case strings.Contains(rawURL, "docker.m.daocloud.io"):
			return sourceProbeResult{Available: true, Latency: 20 * time.Millisecond}
		case strings.Contains(rawURL, "docker.1ms.run"):
			return sourceProbeResult{Available: true, Latency: 10 * time.Millisecond}
		case strings.Contains(rawURL, "registry.cyou"):
			return sourceProbeResult{Available: true, Latency: 30 * time.Millisecond}
		default:
			return sourceProbeResult{Error: "timeout", Latency: 2 * time.Second}
		}
	})
	defer restore()

	mirrors, selected := selectDockerRegistryMirrors(context.Background(), "auto")
	if len(mirrors) != len(dockerRegistryMirrorDefinitions) {
		t.Fatalf("expected mirror candidates, got %d", len(mirrors))
	}
	if len(selected) != 3 {
		t.Fatalf("expected three selected mirrors, got %#v", selected)
	}
	if selected[0] != "https://docker.1ms.run" {
		t.Fatalf("expected fastest mirror first, got %#v", selected)
	}
}

func TestSelectDockerRegistryMirrorsManualOverride(t *testing.T) {
	restore := stubDockerMirrorProbe(func(_ context.Context, rawURL string) sourceProbeResult {
		if strings.Contains(rawURL, "dockerproxy.net") {
			return sourceProbeResult{Available: true, Latency: 100 * time.Millisecond}
		}
		return sourceProbeResult{Available: true, Latency: time.Millisecond}
	})
	defer restore()

	_, selected := selectDockerRegistryMirrors(context.Background(), "dockerproxy_net")
	if len(selected) != 1 || selected[0] != "https://dockerproxy.net" {
		t.Fatalf("expected manual dockerproxy.net mirror, got %#v", selected)
	}
}

func TestMergeDockerDaemonMirrorsPreservesExistingConfig(t *testing.T) {
	body := []byte(`{"log-driver":"json-file","registry-mirrors":["https://old.example/"]}`)
	out, mirrors, err := mergeDockerDaemonMirrors(body, []string{"https://docker.1ms.run", "https://old.example"})
	if err != nil {
		t.Fatalf("mergeDockerDaemonMirrors returned error: %v", err)
	}
	if len(mirrors) != 2 || mirrors[0] != "https://docker.1ms.run" || mirrors[1] != "https://old.example" {
		t.Fatalf("unexpected merged mirrors: %#v", mirrors)
	}
	if !strings.Contains(string(out), `"log-driver": "json-file"`) {
		t.Fatalf("expected existing daemon key to be preserved: %s", out)
	}
}

func TestBuildDockerMirrorScript(t *testing.T) {
	script := buildDockerMirrorScript([]string{"https://docker.1ms.run", "https://registry.cyou"})
	for _, want := range []string{
		"/etc/docker/daemon.json",
		"https://docker.1ms.run",
		"https://registry.cyou",
		"registry-mirrors",
		"systemctl restart docker",
		"docker info",
	} {
		if !strings.Contains(script, want) {
			t.Fatalf("mirror script missing %q:\n%s", want, script)
		}
	}
}

func debianHost() HostCapabilities {
	return HostCapabilities{
		OS:                 "linux",
		DistroID:           "debian",
		DistroCodename:     "trixie",
		PackageManager:     "apt",
		Systemd:            true,
		RecommendedRuntime: RuntimeWineDocker,
	}
}

func stubDockerProbe(fn func(context.Context, string) sourceProbeResult) func() {
	previous := dockerSourceProbe
	dockerSourceProbe = fn
	return func() {
		dockerSourceProbe = previous
	}
}

func stubDockerMirrorProbe(fn func(context.Context, string) sourceProbeResult) func() {
	previous := dockerRegistryMirrorProbe
	dockerRegistryMirrorProbe = fn
	return func() {
		dockerRegistryMirrorProbe = previous
	}
}

func TestApplyOSRelease(t *testing.T) {
	for _, tc := range []struct {
		id, name, like, codename, ubuntuCodename, wantRepo, wantCodename string
	}{
		{"UBUNTU", "Ubuntu", "debian", "other", "noble", "ubuntu", "noble"},
		{"debian", "Debian", "", "bookworm", "", "debian", "bookworm"},
		{"centos", "CentOS", "rhel", "", "", "centos", ""},
		{"alinux", "Alibaba Cloud Linux", "centos", "", "", "centos", ""},
		{"tencentos", "TencentOS", "", "", "", "centos", ""},
		{"anolis", "Anolis OS", "", "", "", "centos", ""},
		{"openeuler", "openEuler", "", "", "", "centos", ""},
		{"kali", "Kali Linux", "debian", "kali-rolling", "", "debian", "trixie"},
		{"unknown", "Unknown", "", "", "", "", ""},
	} {
		t.Run(tc.id, func(t *testing.T) {
			host := HostCapabilities{OS: "linux"}
			host.applyOSRelease(map[string]string{
				"ID": tc.id, "NAME": tc.name, "ID_LIKE": tc.like, "VERSION_ID": "8.1",
				"VERSION_CODENAME": tc.codename, "UBUNTU_CODENAME": tc.ubuntuCodename,
			})
			repo, ok := dockerRepoDistro(host)
			if host.DistroID != strings.ToLower(tc.id) || host.DistroName != tc.name ||
				host.DistroIDLike != tc.like || host.DistroVersion != "8.1" ||
				host.DistroCodename != tc.wantCodename || repo != tc.wantRepo || ok != (tc.wantRepo != "") {
				t.Fatalf("host = %+v, repository = %q (%t), want %q", host, repo, ok, tc.wantRepo)
			}
		})
	}
}

func TestDockerInstallManualCommand(t *testing.T) {
	host := HostCapabilities{}
	if got := dockerInstallManualCommand(host, "auto", ""); got != "" {
		t.Errorf("without a script: got %q", got)
	}
	if got := dockerInstallManualCommand(host, "auto", "/test/tools/my script.sh"); got != "sudo bash '/test/tools/my script.sh'" {
		t.Errorf("with a script: got %q", got)
	}

	// An executable fixture is only needed for the Linux CLI lookup.
	if runtime.GOOS == "linux" {
		dir := t.TempDir()
		writeExecutableFixture(t, dir, "palpanelctl", "exit 99")
		t.Setenv("PATH", dir)
		host.Systemd = true
		for _, tc := range []struct{ source, want string }{
			{"auto", "sudo palpanelctl setup-docker"},
			{" TUNA ", "sudo palpanelctl setup-docker --source tuna"},
		} {
			if got := dockerInstallManualCommand(host, tc.source, "/test/script.sh"); got != tc.want {
				t.Errorf("source %q: got %q, want %q", tc.source, got, tc.want)
			}
		}
	}
}

func TestDockerDetectPermissionDenied(t *testing.T) {
	for _, tc := range []struct {
		name   string
		err    error
		output string
		want   bool
	}{
		{"Docker API", errors.New("exit status 1"), "Permission denied connecting to the Docker API", true},
		{"Unix socket", errors.New("dial unix /var/run/docker.sock: permission denied"), "", true},
		{"unreachable daemon", errors.New("exit status 1"), "dial unix /var/run/docker.sock: connection refused", false},
		{"unrelated permissions", errors.New("log file: permission denied"), "", false},
		{"success", nil, "docker.sock: permission denied", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := dockerDetectPermissionDenied(tc.err, []byte(tc.output)); got != tc.want {
				t.Errorf("permission denied = %t, want %t", got, tc.want)
			}
		})
	}
}

func TestDockerPrivilegedCommand(t *testing.T) {
	for _, tc := range []struct {
		root bool
		want []string
	}{
		{true, []string{"docker", "info"}},
		{false, []string{"sudo", "-n", "docker", "info"}},
	} {
		if got := dockerPrivilegedCommand(t.Context(), tc.root, "docker", "info").Args; !slices.Equal(got, tc.want) {
			t.Errorf("root=%t: arguments = %q, want %q", tc.root, got, tc.want)
		}
	}
	if boolInt(false) != 0 || boolInt(true) != 1 {
		t.Error("boolInt must encode false as 0 and true as 1")
	}
}

func TestWriteDockerInstallScript(t *testing.T) {
	checkDockerScriptWriter(t, dockerInstallScriptName, "empty Docker install script", Manager.writeDockerInstallScript)
}

func checkDockerScriptWriter(t *testing.T, name, emptyError string, write func(Manager, string) (string, error)) {
	t.Helper()
	tools := filepath.Join(t.TempDir(), "new tools")
	m := Manager{cfg: appconfig.Config{ToolsDir: tools}}
	if path, err := write(m, " \n\t"); path != "" || err == nil || err.Error() != emptyError {
		t.Fatalf("blank script = %q, %v", path, err)
	}
	if _, err := os.Stat(tools); !os.IsNotExist(err) {
		t.Fatalf("blank script created its destination: %v", err)
	}

	const script = "#!/bin/sh\nexit 0\n"
	path, err := write(m, script)
	if err != nil || path != filepath.Join(tools, name) {
		t.Fatalf("script path = %q, %v", path, err)
	}
	assertMigrationFile(t, path, script)
	if runtime.GOOS == "linux" {
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode().Perm()&0o100 == 0 {
			t.Error("owner cannot execute script")
		}
	}
	if _, err := write(Manager{cfg: appconfig.Config{ToolsDir: path}}, script); err == nil {
		t.Error("expected error when ToolsDir is a file")
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(path, 0o700); err != nil {
		t.Fatal(err)
	}
	if _, err := write(m, script); err == nil {
		t.Error("expected error when the script destination is a directory")
	}
}

func TestDockerInstallPlanWithoutDocker(t *testing.T) {
	m := offlineDockerTestManager(t)
	defer stubDockerProbe(func(context.Context, string) sourceProbeResult {
		return sourceProbeResult{Error: "offline"}
	})()
	defer stubDockerMirrorProbe(func(_ context.Context, url string) sourceProbeResult {
		return sourceProbeResult{Available: url == "https://docker.1ms.run"}
	})()

	plan, err := m.DockerInstallPlan(t.Context(), "aliyun")
	if err != nil || plan.DockerInstalled || plan.DockerReady {
		t.Fatalf("plan without Docker = %+v, %v", plan, err)
	}
	if runtime.GOOS != "linux" {
		if plan.Supported || plan.ErrorCode != "unsupported_os" || plan.ScriptPath != "" {
			t.Fatalf("unexpected non-Linux plan: %+v", plan)
		}
		_, err := m.InstallDocker(t.Context(), DockerInstallRequest{Source: "aliyun", Mirror: "none"})
		assertDockerValidationError(t, err, http.StatusBadRequest, "unsupported_os")
		return
	}

	// The distro and systemd detection read the host. Check their reported
	// capabilities without assuming the CI process runs on a particular distro.
	if plan.Source == "" {
		if plan.Supported || plan.ErrorCode != "unsupported_distribution" {
			t.Fatalf("unexpected plan without a package repository: %+v", plan)
		}
		return
	}
	if plan.Source != "aliyun" || !strings.Contains(plan.Script, "https://docker.1ms.run") {
		t.Fatalf("domestic plan did not include the available mirror: %+v", plan)
	}
	assertMigrationFile(t, plan.ScriptPath, plan.Script)
	if plan.CanAutoInstall != (plan.Supported && os.Geteuid() == 0) ||
		plan.RequiresManual != (plan.Supported && os.Geteuid() != 0) {
		t.Fatalf("incorrect plan elevation flags: %+v", plan)
	}
	without, err := m.dockerInstallPlan(t.Context(), "aliyun", "none")
	if err != nil || strings.Contains(without.Script, "https://docker.1ms.run") {
		t.Fatalf("plan with mirrors disabled = %+v, %v", without, err)
	}
	if strings.HasPrefix(without.ManualCommand, "sudo palpanelctl ") &&
		without.ManualCommand != "sudo palpanelctl setup-docker --source aliyun --mirror none" {
		t.Errorf("manual command did not preserve requested options: %q", without.ManualCommand)
	}
	if !plan.Supported || plan.RequiresManual {
		_, err := m.InstallDocker(t.Context(), DockerInstallRequest{Source: "aliyun", Mirror: "none"})
		if plan.RequiresManual {
			assertDockerValidationError(t, err, http.StatusConflict, "sudo_required")
		} else {
			assertDockerValidationError(t, err, http.StatusBadRequest, plan.ErrorCode)
		}
	}
}

func TestInstallDockerRejectsReadyEngine(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("uses an executable POSIX shell fixture for docker info")
	}
	m := offlineDockerTestManager(t)
	m.cfg.DockerBinary = writeExecutableFixture(t, m.cfg.ToolsDir, "fixture-docker", "echo 28.0.1")
	defer stubDockerProbe(func(context.Context, string) sourceProbeResult { return sourceProbeResult{} })()

	plan, err := m.DockerInstallPlan(t.Context(), "auto")
	if err != nil || !plan.Supported || !plan.DockerReady || plan.CanAutoInstall || plan.RequiresManual ||
		plan.Host.Docker.Version != "28.0.1" || plan.ErrorCode != "" {
		t.Fatalf("ready plan = %+v, %v", plan, err)
	}
	_, err = m.InstallDocker(t.Context(), DockerInstallRequest{})
	assertDockerValidationError(t, err, http.StatusConflict, "docker_ready")
}

func offlineDockerTestManager(t *testing.T) Manager {
	t.Helper()
	root := t.TempDir()
	bin := t.TempDir()
	t.Setenv("PATH", bin)
	if runtime.GOOS == "linux" {
		writeExecutableFixture(t, bin, "apt-get", "exit 99")
	}
	return Manager{cfg: appconfig.Config{
		DataDir: root, ServerDir: filepath.Join(root, "server"), ToolsDir: filepath.Join(root, "tools"),
		DockerBinary: filepath.Join(bin, "missing-docker"),
	}}
}

func writeExecutableFixture(t *testing.T, dir, name, body string) string {
	t.Helper()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+body+"\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	return path
}

func assertDockerValidationError(t *testing.T, err error, status int, code string) {
	t.Helper()
	var installErr *DockerInstallError
	if !errors.As(err, &installErr) || installErr.Status != status || installErr.Code != code {
		t.Fatalf("error = %v, want status %d and code %q", err, status, code)
	}
	if installErr.Msg == "" || err.Error() != installErr.Msg {
		t.Errorf("error text = %q, message = %q", err.Error(), installErr.Msg)
	}
}

func TestReadOSReleaseIgnoresCommentsAndMalformedLines(t *testing.T) {
	path := filepath.Join(t.TempDir(), "os-release")
	if got := readOSRelease(path); len(got) != 0 {
		t.Fatalf("absent os-release = %v", got)
	}
	writeFile(t, path, "# fixture\r\n\r\nmalformed line\r\n ID = ubuntu\r\nNAME=\"Ubuntu Linux\"\r\nVERSION_ID='24.04'\r\n")
	want := map[string]string{"ID": "ubuntu", "NAME": "Ubuntu Linux", "VERSION_ID": "24.04"}
	if got := readOSRelease(path); !maps.Equal(got, want) {
		t.Fatalf("os-release = %v, want %v", got, want)
	}
}

func TestDockerScriptRunnersReportMissingTools(t *testing.T) {
	t.Setenv("PATH", t.TempDir())
	ctx := t.Context()
	if restart, err := runDockerInstallScript(ctx, "exit 0", true, true); err == nil || restart ||
		!strings.Contains(err.Error(), "Docker setup failed") {
		t.Errorf("install script: restart = %t, err = %v", restart, err)
	}
	if err := queuePalPanelRestart(ctx, true); err == nil || !strings.Contains(err.Error(), "systemctl restart palpanel.service failed") {
		t.Errorf("restart error = %v", err)
	}
	for _, root := range []bool{true, false} {
		binary := "sudo"
		if root {
			binary = "bash"
		}
		if err := runDockerMirrorScript(ctx, filepath.Join(t.TempDir(), "missing.sh"), root); err == nil ||
			!strings.Contains(err.Error(), binary+" failed") {
			t.Errorf("mirror script as root=%t: %v", root, err)
		}
	}
}
