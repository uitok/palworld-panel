package selfupdate

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

func (s *Service) local() localUpdater {
	exe, err := os.Executable()
	if err != nil {
		return localUpdater{}
	}
	root := os.Getenv("PALPANEL_INSTALL_ROOT")
	if root == "" {
		root = "/opt/palpanel"
	}
	if isSystemInstall(root, exe) {
		local := localUpdater{root: root, system: true, previous: linkedVersion(root)}
		broker := os.Getenv("PALPANEL_SYSTEM_UPDATE_HELPER")
		if filepath.IsAbs(broker) && executableFile(broker) {
			local.launcher = broker
		} else if os.Geteuid() == 0 && executableFile("/usr/bin/systemd-run") {
			local.launcher = "/usr/bin/systemd-run"
		}
		return local
	}
	pkg := filepath.Dir(filepath.Dir(exe))
	ctl := filepath.Join(pkg, "palpanelctl")
	if !executableFile(ctl) {
		return localUpdater{}
	}
	portable := os.Getenv("PALPANEL_PORTABLE_ROOT")
	if portable == "" && filepath.Base(filepath.Dir(pkg)) == "releases" {
		portable = filepath.Dir(filepath.Dir(pkg))
	}
	if portable == "" {
		portable = pkg
	}
	config := os.Getenv("PALPANEL_CONFIG")
	if config == "" {
		config = filepath.Join(portable, "config", "palpanel.env")
	}
	if info, err := os.Stat(config); err != nil || !info.Mode().IsRegular() {
		return localUpdater{}
	}
	return localUpdater{launcher: ctl, root: portable, previous: linkedVersion(portable)}
}

func isSystemInstall(root, executable string) bool {
	if !filepath.IsAbs(root) || !executableFile(filepath.Join(root, "palpanelctl")) {
		return false
	}
	active, activeErr := os.Stat(filepath.Join(root, "current", "bin", "palpanel"))
	running, runningErr := os.Stat(executable)
	return activeErr == nil && runningErr == nil && os.SameFile(active, running)
}

func linkedVersion(root string) string {
	previous, err := filepath.EvalSymlinks(filepath.Join(root, "previous"))
	if err != nil || !executableFile(filepath.Join(previous, "bin", "palpanel")) {
		return ""
	}
	current, _ := filepath.EvalSymlinks(filepath.Join(root, "current"))
	if previous == current {
		return ""
	}
	version := filepath.Base(previous)
	if !validVersion(version) {
		version = strings.TrimPrefix(strings.TrimSuffix(version, "_linux_amd64"), "palpanel_")
	}
	if !validVersion(version) {
		return ""
	}
	return version
}

func executableFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular() && info.Mode().Perm()&0o111 != 0
}

func (s *Service) run(local localUpdater, tag, mirror string, rollback bool) error {
	args := []string{"self-update", "--version", tag}
	if rollback {
		args = []string{"self-update", "--rollback"}
	} else if mirror != "" {
		args = append(args, "--mirror", mirror+"/"+releaseBase)
	}
	if local.system {
		if local.launcher == "/usr/bin/systemd-run" {
			// A separate unit survives the updater restarting palpanel.service.
			unit := []string{"--unit=palpanel-web-updater", "--quiet", "--wait", "--collect", "--setenv=PALPANEL_INSTALL_ROOT=" + local.root}
			args = append(append(unit, filepath.Join(local.root, "palpanelctl")), args...)
		}
		cmd := exec.Command(local.launcher, args...)
		// The host broker owns the system service environment, including its download proxy.
		cmd.Env = []string{"PATH=/usr/sbin:/usr/bin:/sbin:/bin", "LANG=C"}
		return cmd.Run()
	}
	proxy, err := s.proxyURL()
	if err != nil {
		return err
	}
	cmd := exec.Command(local.launcher, args...)
	cmd.Dir = local.root
	cmd.Env = append(os.Environ(), "PALPANEL_PORTABLE_ROOT="+local.root, "PALPANEL_REPO="+repository)
	if proxy != "" && !rollback {
		cmd.Env = append(cmd.Env, "HTTPS_PROXY="+proxy, "https_proxy="+proxy, "NO_PROXY=", "no_proxy=")
	}
	// Portable palpanelctl stops only its own PID files. Detach from the caller's session.
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	return cmd.Run()
}
