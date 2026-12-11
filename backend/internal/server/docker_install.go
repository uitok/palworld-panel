package server

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"palpanel/internal/db"
	"palpanel/internal/networkproxy"
)

const dockerInstallScriptName = "install-docker.sh"

var (
	dockerSourceProbe = probeDockerSource
)

type HostCapabilities struct {
	OS                       string           `json:"os"`
	Arch                     string           `json:"arch"`
	DistroID                 string           `json:"distro_id,omitempty"`
	DistroIDLike             string           `json:"distro_id_like,omitempty"`
	DistroName               string           `json:"distro_name,omitempty"`
	DistroVersion            string           `json:"distro_version,omitempty"`
	DistroCodename           string           `json:"distro_codename,omitempty"`
	PackageManager           string           `json:"package_manager,omitempty"`
	Systemd                  bool             `json:"systemd"`
	Supported                bool             `json:"supported"`
	UnsupportedReason        string           `json:"unsupported_reason,omitempty"`
	RecommendedRuntime       string           `json:"recommended_runtime"`
	Docker                   DockerCapability `json:"docker"`
	Sudo                     SudoCapability   `json:"sudo"`
	CurrentUser              string           `json:"current_user,omitempty"`
	CurrentUserInDockerGroup bool             `json:"current_user_in_docker_group"`
	Warnings                 []string         `json:"warnings,omitempty"`
}

type DockerCapability struct {
	CLIInstalled    bool   `json:"cli_installed"`
	CLIPath         string `json:"cli_path,omitempty"`
	DaemonReachable bool   `json:"daemon_reachable"`
	Version         string `json:"version,omitempty"`
	Error           string `json:"error,omitempty"`
}

type SudoCapability struct {
	IsRoot        bool   `json:"is_root"`
	SudoInstalled bool   `json:"sudo_installed"`
	Passwordless  bool   `json:"passwordless"`
	CanElevate    bool   `json:"can_elevate"`
	NeedsPassword bool   `json:"needs_password"`
	Message       string `json:"message,omitempty"`
}

type DockerInstallSource struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	URL       string `json:"url"`
	ProbeURL  string `json:"probe_url"`
	Available bool   `json:"available"`
	LatencyMS int64  `json:"latency_ms,omitempty"`
	Error     string `json:"error,omitempty"`
	Selected  bool   `json:"selected"`
}

type DockerInstallPlan struct {
	Host            HostCapabilities      `json:"host"`
	Source          string                `json:"source"`
	SourceURL       string                `json:"source_url,omitempty"`
	Sources         []DockerInstallSource `json:"sources"`
	Supported       bool                  `json:"supported"`
	CanAutoInstall  bool                  `json:"can_auto_install"`
	RequiresManual  bool                  `json:"requires_manual"`
	DockerInstalled bool                  `json:"docker_installed"`
	DockerReady     bool                  `json:"docker_ready"`
	ErrorCode       string                `json:"error_code,omitempty"`
	Message         string                `json:"message,omitempty"`
	ManualCommand   string                `json:"manual_command,omitempty"`
	Script          string                `json:"script,omitempty"`
	ScriptPath      string                `json:"script_path,omitempty"`
	Warnings        []string              `json:"warnings,omitempty"`
}

type DockerInstallRequest struct {
	Source                      string `json:"source"`
	Mirror                      string `json:"mirror,omitempty"`
	AddCurrentUserToDockerGroup bool   `json:"add_current_user_to_docker_group"`
}

type DockerInstallError struct {
	Code   string
	Status int
	Msg    string
}

func (e *DockerInstallError) Error() string {
	return e.Msg
}

func dockerInstallErr(status int, code, msg string) *DockerInstallError {
	return &DockerInstallError{Code: code, Status: status, Msg: msg}
}

func RecommendedRuntimeForOS(goos string) string {
	if goos == "windows" {
		return RuntimeWindowsSteamCMD
	}
	return RuntimeWineDocker
}

func (m Manager) HostCapabilities(ctx context.Context) HostCapabilities {
	host := HostCapabilities{
		OS:                 runtime.GOOS,
		Arch:               runtime.GOARCH,
		RecommendedRuntime: RecommendedRuntimeForOS(runtime.GOOS),
		CurrentUser:        currentUsername(),
	}
	host.Supported = host.OS == "linux" || host.OS == "windows"
	if !host.Supported {
		host.UnsupportedReason = "unsupported_os"
	}
	if host.OS == "linux" {
		host.applyOSRelease(readOSRelease("/etc/os-release"))
		repoDistro, _ := dockerRepoDistro(host)
		host.PackageManager = detectPackageManager(repoDistro)
		host.Systemd = detectSystemd()
		host.CurrentUserInDockerGroup = currentUserInGroup("docker")
	} else if host.OS == "windows" {
		host.Systemd = false
	}
	host.Docker = detectDocker(ctx, m.cfg.DockerBinary)
	host.Sudo = detectSudo(ctx, host.OS)
	if host.OS == "linux" && host.PackageManager == "" {
		host.Warnings = append(host.Warnings, "unsupported Linux package manager")
	}
	if host.OS == "linux" && !host.Systemd {
		host.Warnings = append(host.Warnings, "systemd is not available; Docker service startup must be handled manually")
	}
	if host.OS == "linux" && host.Docker.CLIInstalled && !host.Docker.DaemonReachable && host.Docker.Error != "" {
		host.Warnings = append(host.Warnings, host.Docker.Error)
	}
	return host
}

func (m Manager) DockerInstallPlan(ctx context.Context, source string) (DockerInstallPlan, error) {
	return m.dockerInstallPlan(ctx, source, "auto")
}

func (m Manager) dockerInstallPlan(ctx context.Context, source, mirror string) (DockerInstallPlan, error) {
	host := m.HostCapabilities(ctx)
	ctx = m.withDockerProbeClient(ctx)
	probeCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	hub := make(chan bool, 1)
	packageSource := normalizeDockerSource(source)
	if host.OS == "linux" && !host.Docker.DaemonReachable && normalizeDockerMirror(mirror) == "auto" &&
		(packageSource == "auto" || packageSource == "official") {
		// Keep the direct Hub check within the same latency budget as source discovery.
		go func() { hub <- dockerHubDirectReachable(probeCtx) }()
	}
	selected, sources := selectDockerInstallSource(ctx, host, source)
	supported, code, msg := dockerInstallSupport(host)
	warnings := append([]string{}, host.Warnings...)
	if selected.Error != "" && normalizeDockerSource(source) == "auto" {
		warnings = append(warnings, "Docker source probe fell back to "+selected.ID+": "+selected.Error)
	}
	if host.OS == "linux" {
		warnings = append(warnings, "Adding a user to the docker group grants root-equivalent host control. Re-login or restart the PalPanel backend for new group membership to take effect.")
	}

	script := ""
	scriptPath := ""
	manualCommand := ""
	if host.OS == "linux" && selected.ID != "" {
		var mirrors []string
		if !host.Docker.DaemonReachable {
			mirrors = dockerInstallMirrors(ctx, selected.ID, mirror, func() bool { return <-hub })
		}
		script = buildDockerInstallScript(host, selected, mirrors, m.cfg.DataDir, m.cfg.ServerDirectory())
		path, err := m.writeDockerInstallScript(script)
		if err == nil {
			scriptPath = path
		} else {
			warnings = append(warnings, "failed to write manual script: "+err.Error())
		}
		manualCommand = dockerInstallManualCommand(host, source, scriptPath)
		if normalizeDockerMirror(mirror) != "auto" && strings.HasPrefix(manualCommand, "sudo palpanelctl ") {
			manualCommand += " --mirror " + normalizeDockerMirror(mirror)
		}
	}

	plan := DockerInstallPlan{
		Host:            host,
		Source:          selected.ID,
		SourceURL:       selected.URL,
		Sources:         sources,
		Supported:       supported,
		CanAutoInstall:  supported && host.Sudo.CanElevate,
		RequiresManual:  supported && !host.Sudo.CanElevate,
		DockerInstalled: host.Docker.CLIInstalled,
		DockerReady:     host.Docker.CLIInstalled && host.Docker.DaemonReachable,
		ErrorCode:       code,
		Message:         msg,
		ManualCommand:   manualCommand,
		Script:          script,
		ScriptPath:      scriptPath,
		Warnings:        warnings,
	}
	if plan.DockerReady {
		plan.Supported = true
		plan.ErrorCode = ""
		plan.Message = "Docker Engine is ready"
		plan.CanAutoInstall = false
		plan.RequiresManual = false
	}
	if plan.RequiresManual && plan.Message == "" {
		plan.Message = "root or passwordless sudo is required for automatic Docker installation"
		plan.ErrorCode = "sudo_required"
	}
	return plan, nil
}

func dockerInstallManualCommand(host HostCapabilities, source, scriptPath string) string {
	if host.Systemd && (fileExists("/usr/local/bin/palpanelctl") || commandExists("palpanelctl")) {
		command := "sudo palpanelctl setup-docker"
		if source = normalizeDockerSource(source); source != "auto" {
			command += " --source " + source
		}
		return command
	}
	if scriptPath != "" {
		return "sudo bash " + shellQuote(scriptPath)
	}
	return ""
}

func (m Manager) InstallDocker(ctx context.Context, req DockerInstallRequest) (db.Job, error) {
	plan, err := m.dockerInstallPlan(ctx, req.Source, req.Mirror)
	if err != nil {
		return db.Job{}, err
	}
	if plan.DockerReady {
		return db.Job{}, dockerInstallErr(http.StatusConflict, "docker_ready", "Docker Engine is already reachable")
	}
	if !plan.Supported {
		if plan.ErrorCode == "" {
			plan.ErrorCode = "docker_install_unsupported"
		}
		if plan.Message == "" {
			plan.Message = "Docker automatic installation is not supported on this host"
		}
		return db.Job{}, dockerInstallErr(http.StatusBadRequest, plan.ErrorCode, plan.Message)
	}
	if !plan.Host.Sudo.CanElevate {
		return db.Job{}, dockerInstallErr(http.StatusConflict, "sudo_required", "Docker installation requires root or passwordless sudo; run the manual script as an administrator")
	}

	return m.startJob(ctx, "docker_install", "queued Docker Engine install", func(jobCtx context.Context, jobID string) {
		m.update(jobID, "running", 35, "configuring repository and installing Docker packages", "")
		managed, err := runDockerInstallScript(jobCtx, plan.Script, plan.Host.Sudo.IsRoot, req.AddCurrentUserToDockerGroup)
		if err != nil {
			m.update(jobID, "failed", 35, "Docker package installation failed", err.Error())
			return
		}
		if managed {
			// The installer already ran docker info. Persist success before restarting ourselves.
			m.update(jobID, "completed", 100, "Docker Engine ready; restarting PalPanel to activate Docker permissions", "")
			if err := queuePalPanelRestart(jobCtx, plan.Host.Sudo.IsRoot); err != nil {
				m.update(jobID, "failed", 100, "Docker Engine ready; PalPanel restart failed", err.Error())
			}
			return
		}
		m.update(jobID, "completed", 100, "Docker Engine ready; re-login if Docker group access has changed", "")
	})
}

func (m Manager) writeDockerInstallScript(script string) (string, error) {
	if strings.TrimSpace(script) == "" {
		return "", errors.New("empty Docker install script")
	}
	if err := os.MkdirAll(m.cfg.ToolsDir, 0o755); err != nil {
		return "", err
	}
	path := filepath.Join(m.cfg.ToolsDir, dockerInstallScriptName)
	if err := os.WriteFile(path, []byte(script), 0o750); err != nil {
		return "", err
	}
	return path, nil
}

type dockerSourceDefinition struct {
	ID      string
	Name    string
	BaseURL string
}

var dockerSourceDefinitions = []dockerSourceDefinition{
	{ID: "official", Name: "Docker Official", BaseURL: "https://download.docker.com"},
	{ID: "aliyun", Name: "Aliyun Docker CE Mirror", BaseURL: "https://mirrors.aliyun.com/docker-ce"},
	{ID: "tuna", Name: "Tsinghua TUNA Docker CE Mirror", BaseURL: "https://mirrors.tuna.tsinghua.edu.cn/docker-ce"},
	{ID: "azurecn", Name: "Azure China Docker CE Mirror", BaseURL: "https://mirror.azure.cn/docker-ce"},
}

func selectDockerInstallSource(ctx context.Context, host HostCapabilities, requested string) (DockerInstallSource, []DockerInstallSource) {
	requested = normalizeDockerSource(requested)
	repoDistro, ok := dockerRepoDistro(host)
	if !ok {
		return DockerInstallSource{}, nil
	}
	sources := make([]DockerInstallSource, 0, len(dockerSourceDefinitions))
	for _, def := range dockerSourceDefinitions {
		repoURL := def.BaseURL + "/linux/" + repoDistro
		sources = append(sources, DockerInstallSource{
			ID:       def.ID,
			Name:     def.Name,
			URL:      repoURL,
			ProbeURL: dockerProbeURL(host.PackageManager, repoURL),
		})
	}
	var wg sync.WaitGroup
	for i := range sources {
		wg.Add(1)
		go func(index int) {
			defer wg.Done()
			result := dockerSourceProbe(ctx, sources[index].ProbeURL)
			sources[index].Available = result.Available
			sources[index].LatencyMS = result.Latency.Milliseconds()
			sources[index].Error = result.Error
		}(i)
	}
	wg.Wait()

	selectedIndex := -1
	if requested != "auto" {
		for i := range sources {
			if sources[i].ID == requested {
				selectedIndex = i
				break
			}
		}
	}
	if selectedIndex == -1 {
		available := make([]int, 0, len(sources))
		for i, source := range sources {
			if source.Available {
				available = append(available, i)
			}
		}
		if len(available) > 0 {
			sort.SliceStable(available, func(i, j int) bool {
				return sources[available[i]].LatencyMS < sources[available[j]].LatencyMS
			})
			selectedIndex = available[0]
		}
	}
	if selectedIndex == -1 {
		for i := range sources {
			if sources[i].ID == "official" {
				selectedIndex = i
				break
			}
		}
	}
	if selectedIndex >= 0 {
		sources[selectedIndex].Selected = true
		return sources[selectedIndex], sources
	}
	return DockerInstallSource{}, sources
}

func normalizeDockerSource(source string) string {
	source = strings.ToLower(strings.TrimSpace(source))
	switch source {
	case "official", "aliyun", "tuna", "azurecn":
		return source
	default:
		return "auto"
	}
}

type dockerProbeClientKey struct{}

func (m Manager) withDockerProbeClient(ctx context.Context) context.Context {
	proxyURL, err := networkproxy.New(m.cfg).InstallProxyURL()
	if err == nil && proxyURL != "" {
		if client, err := networkproxy.HTTPClient(nil, proxyURL, 0); err == nil {
			return context.WithValue(ctx, dockerProbeClientKey{}, client)
		}
	}
	return ctx
}

func dockerProbeClient(ctx context.Context) *http.Client {
	if client, ok := ctx.Value(dockerProbeClientKey{}).(*http.Client); ok {
		return client
	}
	return http.DefaultClient // Default transport honors http.ProxyFromEnvironment.
}

type sourceProbeResult struct {
	Available bool
	Latency   time.Duration
	Error     string
}

func probeDockerSource(ctx context.Context, rawURL string) sourceProbeResult {
	if rawURL == "" {
		return sourceProbeResult{Error: "empty probe URL"}
	}
	probeCtx, cancel := context.WithTimeout(ctx, 2500*time.Millisecond)
	defer cancel()
	started := time.Now()
	status, err := probeURL(probeCtx, http.MethodHead, rawURL)
	if err == nil && status == http.StatusMethodNotAllowed {
		status, err = probeURL(probeCtx, http.MethodGet, rawURL)
	}
	latency := time.Since(started)
	if err != nil {
		return sourceProbeResult{Latency: latency, Error: err.Error()}
	}
	if status >= 200 && status < 400 {
		return sourceProbeResult{Available: true, Latency: latency}
	}
	return sourceProbeResult{Latency: latency, Error: fmt.Sprintf("HTTP %d", status)}
}

func probeURL(ctx context.Context, method, rawURL string) (int, error) {
	req, err := http.NewRequestWithContext(ctx, method, rawURL, nil)
	if err != nil {
		return 0, err
	}
	if method == http.MethodGet {
		req.Header.Set("Range", "bytes=0-0")
	}
	resp, err := dockerProbeClient(ctx).Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	return resp.StatusCode, nil
}

func dockerProbeURL(packageManager, repoURL string) string {
	if packageManager == "apt" {
		return strings.TrimRight(repoURL, "/") + "/gpg"
	}
	return strings.TrimRight(repoURL, "/") + "/docker-ce.repo"
}

func dockerRepoDistro(host HostCapabilities) (string, bool) {
	if host.OS != "linux" {
		return "", false
	}
	switch strings.ToLower(host.DistroID) {
	case "debian", "ubuntu", "fedora", "rhel", "centos":
		return strings.ToLower(host.DistroID), true
	case "linuxmint":
		if distroLikes(host, "debian") && !distroLikes(host, "ubuntu") {
			return "debian", true
		}
		return "ubuntu", true
	case "pop", "zorin", "kylin":
		return "ubuntu", true
	case "kali", "uos":
		return "debian", true
	case "rocky", "almalinux", "alma", "alinux", "tencentos", "anolis", "openeuler", "opencloudos", "amzn", "ol":
		return "centos", true
	}
	switch {
	case distroLikes(host, "ubuntu"):
		return "ubuntu", true
	case distroLikes(host, "debian"):
		return "debian", true
	case distroLikes(host, "rhel"), distroLikes(host, "centos"):
		return "centos", true
	case distroLikes(host, "fedora"):
		return "fedora", true
	}
	return "", false
}

func distroLikes(host HostCapabilities, id string) bool {
	for _, like := range strings.Fields(strings.ToLower(host.DistroIDLike)) {
		if like == id {
			return true
		}
	}
	return false
}

func (host *HostCapabilities) applyOSRelease(release map[string]string) {
	host.DistroID = strings.ToLower(release["ID"])
	host.DistroIDLike = release["ID_LIKE"]
	host.DistroName = release["NAME"]
	host.DistroVersion = release["VERSION_ID"]
	host.DistroCodename = release["VERSION_CODENAME"]
	repo, _ := dockerRepoDistro(*host)
	if ubuntuCodename := release["UBUNTU_CODENAME"]; ubuntuCodename != "" && (repo == "ubuntu" || host.DistroCodename == "") {
		host.DistroCodename = ubuntuCodename
	}
	if host.DistroID == "kali" && host.DistroCodename == "kali-rolling" {
		host.DistroCodename = "trixie"
	}
}

func dockerRPMRelease(host HostCapabilities) string {
	major, _, _ := strings.Cut(host.DistroVersion, ".")
	switch host.DistroID + ":" + major {
	case "alinux:2", "amzn:2":
		return "7"
	case "alinux:3":
		return "8"
	case "amzn:2023":
		return "9"
	}
	switch host.DistroID {
	case "alinux", "anolis", "opencloudos", "openeuler", "tencentos", "ol":
		switch major {
		case "7", "8", "9", "10":
			return major
		default:
			return "8"
		}
	}
	return "" // Preserve the native $releasever for standard distributions.
}

func dockerInstallSupport(host HostCapabilities) (bool, string, string) {
	if host.OS != "linux" {
		return false, "unsupported_os", "Docker one-click installation is only supported on Linux hosts"
	}
	if _, ok := dockerRepoDistro(host); !ok {
		return false, "unsupported_distribution", "this Linux distribution is not supported by the Docker installer"
	}
	if host.PackageManager != "apt" && host.PackageManager != "dnf" && host.PackageManager != "yum" {
		return false, "unsupported_package_manager", "apt, dnf, or yum is required for Docker package installation"
	}
	if !host.Systemd {
		return false, "no_systemd", "systemd is required so PalPanel can enable and start the Docker service"
	}
	return true, "", ""
}

func buildDockerInstallScript(host HostCapabilities, source DockerInstallSource, mirrors []string, dataDir, serverDir string) string {
	sourceURL, _, _ := strings.Cut(source.URL, "/linux/")
	return "#!/usr/bin/env bash\nset -euo pipefail\n\n" +
		"DOCKER_REPO_URL=" + shellQuote(source.URL) + "\n" +
		"SOURCE_URL=" + shellQuote(sourceURL) + "\n" +
		"DOCKER_SOURCE_ID=" + shellQuote(source.ID) + "\n" +
		"DOCKER_CODENAME=" + shellQuote(host.DistroCodename) + " # VERSION_CODENAME from os-release\n" +
		"DOCKER_RPM_RELEASE=" + shellQuote(dockerRPMRelease(host)) + "\n" +
		"DOCKER_PACKAGE_MANAGER=" + shellQuote(host.PackageManager) + "\n" +
		"DETECTED_PANEL_USER=" + shellQuote(host.CurrentUser) + "\n" +
		"PALPANEL_SETUP_DATA_DIR=" + shellQuote(dataDir) + "\n" +
		"PALPANEL_SETUP_SERVER_DIR=" + shellQuote(serverDir) + "\n" +
		"MIRRORS_JSON=" + dockerMirrorsShellJSON(mirrors) + "\n\n" +
		dockerDaemonShell + "\n" + dockerSetupShell + `
main() {
  if [[ "$(id -u)" != 0 ]]; then
    echo "Run this script as root or with sudo." >&2
    exit 1
  fi
  lock_docker_setup
  printf 'Using Docker source: %s (%s)\n' "$DOCKER_SOURCE_ID" "$DOCKER_REPO_URL"
  if ! command -v docker >/dev/null; then
    install_docker_packages "$DOCKER_PACKAGE_MANAGER"
  fi
  local target_user
  target_user="$(systemd_palpanel_user)"
  if [[ -z "$target_user" ]] && id palpanel >/dev/null 2>&1; then
    target_user=palpanel
  fi
  if [[ -z "$target_user" && ( "${2:-}" == --add-current-user || "${ADD_CURRENT_USER_TO_DOCKER_GROUP:-0}" == 1 ) ]]; then
    target_user="${TARGET_DOCKER_USER:-${DETECTED_PANEL_USER:-${SUDO_USER:-}}}"
  fi
  finish_docker_setup "$target_user" "$PALPANEL_SETUP_DATA_DIR" "$PALPANEL_SETUP_SERVER_DIR"
  if [[ "${1:-}" == --defer-palpanel-restart ]]; then
    if palpanel_uses_systemd; then echo PALPANEL_RESTART_REQUIRED; fi
  else
    restart_palpanel_after_docker_setup
  fi
}

main "$@"
`
}

const dockerSetupShell = `# This block is also embedded in the backend's portable installer.
install_docker_packages() {
  local pm="$1" repo_file=/etc/yum.repos.d/docker-ce.repo
  if [[ "$pm" == apt ]]; then
    if [[ ! "$DOCKER_CODENAME" =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]*$ ]]; then
      echo 'A compatible UBUNTU_CODENAME or VERSION_CODENAME is required for Docker apt packages.' >&2
      return 1
    fi
    apt-get update
    apt-get install -y ca-certificates curl gnupg
    install -d -m 0755 /etc/apt/keyrings
    curl -fsSL "$DOCKER_REPO_URL/gpg" -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] %s %s stable\n' \
      "$(dpkg --print-architecture)" "$DOCKER_REPO_URL" "$DOCKER_CODENAME" > /etc/apt/sources.list.d/docker.list
    apt-get update
    apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
    return
  fi
  local REPO_URL="$DOCKER_REPO_URL/docker-ce.repo"
  if [[ "$pm" == dnf ]]; then
    dnf -y install ca-certificates curl dnf-plugins-core
    if ! dnf config-manager --add-repo "$REPO_URL"; then
      dnf config-manager addrepo --overwrite --from-repofile="$REPO_URL"
    fi
  else
    yum -y install ca-certificates curl yum-utils
    yum-config-manager --add-repo "$REPO_URL"
  fi
  if [[ "$SOURCE_URL" != https://download.docker.com ]]; then
    sed -i "s|https://download.docker.com|${SOURCE_URL%/}|g" "$repo_file"
  fi
  if [[ -n "$DOCKER_RPM_RELEASE" ]]; then
    # Match the literal RPM variable in both forms.
    # shellcheck disable=SC2016
    sed -i 's@\${releasever}\|\$releasever@'"$DOCKER_RPM_RELEASE"'@g' "$repo_file"
  fi
  "$pm" -y install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
}

palpanel_uses_systemd() {
  command -v systemctl >/dev/null && {
    systemctl is-active --quiet palpanel.service ||
      systemctl list-unit-files --no-legend palpanel.service 2>/dev/null |
        awk '$1 == "palpanel.service" { found = 1 } END { exit !found }'
  }
}

systemd_palpanel_user() {
  if palpanel_uses_systemd; then
    systemctl show --property=User --value palpanel.service
  fi
}

finish_docker_setup() {
  local target_user="$1" data_dir="$2" server_dir="$3"
  local path target_group access acl
  if [[ "$MIRRORS_JSON" != '[]' ]]; then
    printf 'Configuring Docker registry mirrors: %s\n' "$MIRRORS_JSON"
    merge_docker_registry_mirrors "${DOCKER_DAEMON_CONFIG:-/etc/docker/daemon.json}" "$MIRRORS_JSON"
  fi
  if command -v systemctl >/dev/null && [[ -d /run/systemd/system ]]; then
    systemctl enable --now docker
    if [[ "$MIRRORS_JSON" != '[]' ]]; then restart_docker; fi
  else
    restart_docker
  fi
  docker info >/dev/null

  if [[ -n "$target_user" && "$target_user" != root ]]; then
    groupadd -f docker
    usermod -aG docker "$target_user"
    printf 'Docker group access granted to %s (root-equivalent).\n' "$target_user"
    target_group="$(id -gn "$target_user")"
    for path in "$data_dir" "$server_dir"; do
      [[ -n "$path" ]] || continue
      [[ "$path" == /* && "$path" != / && ! -L "$path" ]] || {
        echo "Invalid PalPanel directory: $path" >&2
        return 1
      }
      if [[ ! -e "$path" ]]; then
        install -d -m 0750 -o "$target_user" -g "$target_group" -- "$path"
      fi
      [[ -d "$path" ]] || { echo "Invalid PalPanel directory: $path" >&2; return 1; }
      # Preserve bind-mount ownership whenever the service account already has access.
      if [[ "$path" == "$server_dir" ]]; then
        chmod g+rwx -- "$path"
        access=-w
        acl=rwx
      else
        chmod g+x -- "$path"
        access=-x
        acl=--x
      fi
      if ! runuser -u "$target_user" -- test "$access" "$path"; then
        if ! command -v setfacl >/dev/null || ! setfacl -m "u:$target_user:$acl" -- "$path"; then
          chgrp -- "$target_group" "$path"
        fi
        runuser -u "$target_user" -- test "$access" "$path" || {
          echo "PalPanel user $target_user cannot access $path. Check ownership and parent directory permissions." >&2
          return 1
        }
      fi
    done
  fi
}

restart_palpanel_after_docker_setup() {
  if palpanel_uses_systemd; then
    systemctl restart palpanel.service
  fi
}
`

func runDockerInstallScript(ctx context.Context, script string, isRoot, addUser bool) (bool, error) {
	timeoutCtx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	args := []string{"-s", "--", "--defer-palpanel-restart"}
	if addUser {
		args = append(args, "--add-current-user")
	}
	cmd := dockerPrivilegedCommand(timeoutCtx, isRoot, "bash", args...)
	// Execute the exact plan, since the downloadable copy can be regenerated concurrently.
	cmd.Stdin = strings.NewReader(script)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return false, fmt.Errorf("Docker setup failed: %w: %s", err, limitString(string(out), 4000))
	}
	return strings.HasSuffix(strings.TrimSpace(string(out)), "\nPALPANEL_RESTART_REQUIRED"), nil
}

func queuePalPanelRestart(ctx context.Context, isRoot bool) error {
	timeoutCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	out, err := dockerPrivilegedCommand(timeoutCtx, isRoot, "systemctl", "restart", "--no-block", "palpanel.service").CombinedOutput()
	if err != nil {
		return fmt.Errorf("systemctl restart palpanel.service failed: %w: %s", err, limitString(string(out), 1000))
	}
	return nil
}

func dockerPrivilegedCommand(ctx context.Context, isRoot bool, name string, args ...string) *exec.Cmd {
	if isRoot {
		return exec.CommandContext(ctx, name, args...)
	}
	return exec.CommandContext(ctx, "sudo", append([]string{"-n", name}, args...)...)
}

func detectDocker(ctx context.Context, configured string) DockerCapability {
	path, ok := resolveDockerBinary(configured)
	docker := DockerCapability{CLIInstalled: ok, CLIPath: path}
	if !ok {
		docker.Error = "Docker CLI not found"
		return docker
	}
	timeoutCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(timeoutCtx, path, "info", "--format", "{{.ServerVersion}}")
	out, err := cmd.CombinedOutput()
	if err != nil {
		permissionDenied := runtime.GOOS == "linux" && dockerDetectPermissionDenied(err, out)
		if permissionDenied && currentUserInGroup("docker") && commandExists("sg") {
			sgCmd := exec.CommandContext(timeoutCtx, "sg", "docker", "-c", shellQuote(path)+" info --format '{{.ServerVersion}}'")
			sgOut, sgErr := sgCmd.CombinedOutput()
			if sgErr == nil {
				docker.DaemonReachable = true
				docker.Version = strings.TrimSpace(string(sgOut))
				return docker
			}
		}
		docker.Error = "docker info failed: " + limitString(strings.TrimSpace(string(out)), 1000)
		if docker.Error == "docker info failed: " {
			docker.Error = err.Error()
		}
		if permissionDenied {
			docker.Error += "; after usermod -aG docker, run sudo systemctl restart palpanel.service to activate the new group (systemd hardening can prevent sg docker from switching groups)"
		}
		return docker
	}
	docker.DaemonReachable = true
	docker.Version = strings.TrimSpace(string(out))
	return docker
}

func dockerDetectPermissionDenied(err error, out []byte) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error() + " " + string(out))
	return strings.Contains(msg, "permission denied") &&
		(strings.Contains(msg, "docker.sock") || strings.Contains(msg, "docker api") || strings.Contains(msg, "var/run/docker"))
}

func resolveDockerBinary(configured string) (string, bool) {
	if configured == "" {
		configured = "docker"
	}
	if resolved, err := exec.LookPath(configured); err == nil {
		return resolved, true
	}
	if strings.ContainsAny(configured, `\/`) {
		if fileExists(configured) {
			return configured, true
		}
		return configured, false
	}
	defaultWindowsPath := `C:\Program Files\Docker\Docker\resources\bin\docker.exe`
	if runtime.GOOS == "windows" && fileExists(defaultWindowsPath) {
		return defaultWindowsPath, true
	}
	return configured, false
}

func detectSudo(ctx context.Context, goos string) SudoCapability {
	if goos != "linux" {
		return SudoCapability{Message: "sudo is not used on this host"}
	}
	isRoot := os.Geteuid() == 0
	if isRoot {
		return sudoCapabilityFromProbe(true, true, nil, "")
	}
	_, err := exec.LookPath("sudo")
	if err != nil {
		return sudoCapabilityFromProbe(false, false, err, "")
	}
	timeoutCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(timeoutCtx, "sudo", "-n", "true")
	out, runErr := cmd.CombinedOutput()
	return sudoCapabilityFromProbe(false, true, runErr, string(out))
}

func sudoCapabilityFromProbe(isRoot bool, sudoInstalled bool, probeErr error, output string) SudoCapability {
	if isRoot {
		return SudoCapability{IsRoot: true, CanElevate: true, Message: "running as root"}
	}
	if !sudoInstalled {
		return SudoCapability{SudoInstalled: false, Message: "sudo is not installed"}
	}
	if probeErr == nil {
		return SudoCapability{SudoInstalled: true, Passwordless: true, CanElevate: true, Message: "passwordless sudo is available"}
	}
	lower := strings.ToLower(output + " " + probeErr.Error())
	needsPassword := strings.Contains(lower, "password") || strings.Contains(lower, "sudo")
	message := strings.TrimSpace(output)
	if message == "" {
		message = probeErr.Error()
	}
	return SudoCapability{
		SudoInstalled: true,
		NeedsPassword: needsPassword,
		Message:       "sudo -n true failed: " + limitString(message, 1000),
	}
}

func detectPackageManager(distroID string) string {
	distroID = strings.ToLower(distroID)
	if (distroID == "debian" || distroID == "ubuntu") && commandExists("apt-get") {
		return "apt"
	}
	if commandExists("dnf") {
		return "dnf"
	}
	if commandExists("yum") {
		return "yum"
	}
	if commandExists("apt-get") {
		return "apt"
	}
	return ""
}

func commandExists(name string) bool {
	_, err := exec.LookPath(name)
	return err == nil
}

func detectSystemd() bool {
	return commandExists("systemctl") && dirExists("/run/systemd/system")
}

func readOSRelease(path string) map[string]string {
	body, err := os.ReadFile(path)
	if err != nil {
		return map[string]string{}
	}
	out := map[string]string{}
	for _, line := range strings.Split(string(body), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		value = strings.TrimSpace(value)
		if unquoted, err := strconv.Unquote(value); err == nil {
			value = unquoted
		} else {
			value = strings.Trim(value, `"'`)
		}
		out[strings.TrimSpace(key)] = value
	}
	return out
}

func currentUsername() string {
	if u, err := user.Current(); err == nil && u.Username != "" {
		return u.Username
	}
	if v := os.Getenv("SUDO_USER"); v != "" {
		return v
	}
	if v := os.Getenv("USER"); v != "" {
		return v
	}
	return ""
}

func currentUserInGroup(groupName string) bool {
	u, err := user.Current()
	if err != nil {
		return false
	}
	group, err := user.LookupGroup(groupName)
	if err != nil {
		return false
	}
	ids, err := u.GroupIds()
	if err != nil {
		return false
	}
	for _, gid := range ids {
		if gid == group.Gid {
			return true
		}
	}
	return false
}

func shellQuote(value string) string {
	if value == "" {
		return "''"
	}
	return "'" + strings.ReplaceAll(value, "'", "'\"'\"'") + "'"
}

func boolInt(v bool) int {
	if v {
		return 1
	}
	return 0
}

func limitString(value string, limit int) string {
	value = strings.TrimSpace(value)
	if len(value) <= limit {
		return value
	}
	return value[:limit] + "...(truncated)"
}
