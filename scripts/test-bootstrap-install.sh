#!/usr/bin/env bash
set -euo pipefail

archive="${1:?usage: test-bootstrap-install.sh <linux-archive>}"
archive="$(readlink -f -- "$archive")"
archive_name="$(basename -- "$archive")"
[[ "$archive_name" =~ ^palpanel_(v[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.-]+)?)_linux_amd64\.tar\.gz$ ]] || {
  printf 'unexpected archive name: %s\n' "$archive_name" >&2
  exit 1
}
version="${BASH_REMATCH[1]}"
root_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

mkdir -p "$tmp/release" "$tmp/systemd"
cp "$archive" "$tmp/release/$archive_name"
(cd "$tmp/release" && sha256sum "$archive_name" >SHA256SUMS)

export PALPANEL_TEST_MODE=1
export PALPANEL_RELEASE_BASE_URL="file://$tmp/release"
export PALPANEL_INSTALL_ROOT="$tmp/opt/palpanel"
export PALPANEL_ETC_DIR="$tmp/etc/palpanel"
export PALPANEL_SYSTEM_DATA_DIR="$tmp/var/lib/palpanel"
export PALPANEL_SYSTEMD_DIR="$tmp/systemd"
PALPANEL_SERVICE_USER="$(id -un)"
export PALPANEL_SERVICE_USER
export PALPANEL_SKIP_SYSTEMD=1
export PALPANEL_SKIP_HEALTH_CHECK=1

mkdir -p "$tmp/download-bin"
export PALPANEL_FAKE_RELEASE_DIR="$tmp/release"
export PALPANEL_FAKE_CURL_LOG="$tmp/curl.log"
PALPANEL_REAL_CURL="$(command -v curl)"
export PALPANEL_REAL_CURL
cat >"$tmp/download-bin/curl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
original=("$@")
url=""
output=""
authorized=no
follow=no
while (( $# )); do
  case "$1" in
    -H|--header)
      [[ "${2,,}" != authorization:* ]] || authorized=yes
      shift 2
      ;;
    -o|--output) output="$2"; shift 2 ;;
    --url) url="$2"; shift 2 ;;
    --location|-L) follow=yes; shift ;;
    *://*) url="$1"; shift ;;
    *) shift ;;
  esac
done
printf '%s %s %s\n' "$authorized" "$follow" "$url" >>"$PALPANEL_FAKE_CURL_LOG"
case "$url" in
  file://*) exec "$PALPANEL_REAL_CURL" "${original[@]}" ;;
  https://github.com/*)
    [[ "$follow" == no && "$authorized" == yes ]] || exit 1
    printf 'https://release-assets.example/%s' "${url##*/}"
    ;;
  https://release-assets.example/*)
    [[ "$authorized" == no ]] || exit 1
    cp -- "$PALPANEL_FAKE_RELEASE_DIR/${url##*/}" "$output"
    ;;
  *) exit 1 ;;
esac
EOF
chmod +x "$tmp/download-bin/curl"

PATH="$tmp/download-bin:$PATH" GITHUB_TOKEN=fixture-only \
"$root_dir/install.sh" --version "$version" --listen 127.0.0.1:18080 --no-docker >"$tmp/install.out"
if grep -q '^yes ' "$PALPANEL_FAKE_CURL_LOG"; then
  printf 'installer passed an Authorization header to a custom release base\n' >&2
  exit 1
fi
grep -qx 'PALPANEL_LISTEN_ADDR=127.0.0.1:18080' "$PALPANEL_ETC_DIR/palpanel.env"
[[ -x "$PALPANEL_INSTALL_ROOT/current/bin/palpanel" ]]
[[ -x "$PALPANEL_INSTALL_ROOT/current/bin/sav-cli" ]]
[[ -x "$PALPANEL_INSTALL_ROOT/current/bin/palcalc-bridge" ]]
grep -q '^Panel URL: http://127.0.0.1:18080/$' "$tmp/install.out"
grep -q '^Open the panel URL to register the first administrator\.$' "$tmp/install.out"

PATH="$tmp/download-bin:$PATH" GITHUB_TOKEN=fixture-only PALPANEL_RELEASE_BASE_URL='' PALPANEL_REPO=uitok/palworld-panel \
  "$root_dir/install.sh" --version "$version" >"$tmp/upgrade.out" 2>"$tmp/upgrade.err"
grep -Fq 'rerun with --docker' "$tmp/upgrade.err"
grep -Fxq "yes no https://github.com/uitok/palworld-panel/releases/download/$version/$archive_name" "$PALPANEL_FAKE_CURL_LOG"
grep -Fxq "no yes https://release-assets.example/$archive_name" "$PALPANEL_FAKE_CURL_LOG"
grep -qx 'PALPANEL_LISTEN_ADDR=127.0.0.1:18080' "$PALPANEL_ETC_DIR/palpanel.env"
grep -q '^Panel URL: http://127.0.0.1:18080/$' "$tmp/upgrade.out"

printf '%064d  %s\n' 0 "$archive_name" >"$tmp/release/SHA256SUMS"
if "$root_dir/install.sh" --version "$version" --no-docker >"$tmp/bad.out" 2>"$tmp/bad.err"; then
  printf 'installer accepted an invalid checksum\n' >&2
  exit 1
fi
grep -q 'checksum verification failed' "$tmp/bad.err"
(cd "$tmp/release" && sha256sum "$archive_name" >SHA256SUMS)

"$PALPANEL_INSTALL_ROOT/current/palpanelctl" uninstall --purge >/dev/null

mkdir -p "$tmp/fake-bin" "$tmp/legacy data%west"
printf 'legacy-data\n' >"$tmp/legacy data%west/preserve.marker"
cat >"$tmp/legacy.env" <<'EOF'
PALPANEL_DATA_DIR=/app/data
PALPANEL_LISTEN_ADDR=127.0.0.1:18081
PALPANEL_SERVER_DIR=/app/data/server
PALPANEL_RCON_PORT=25570
PALWORLD_ADMIN_PASSWORD=legacy-secret
EOF
cat >"$tmp/fake-bin/docker" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
command_name="${1:-}"
shift || true
case "$command_name" in
  inspect)
    if [[ "${1:-}" != "--format" ]]; then
      printf '{}\n'
      exit 0
    fi
    template="$2"
    case "$template" in
      *Config.Image*) printf 'uitok/palworld-panel:legacy\n' ;;
      *Config.Env*) cat "${PALPANEL_FAKE_DOCKER_ENV:?}" ;;
      *Mounts*) printf '%s|/app/data\n' "${PALPANEL_FAKE_DOCKER_DATA:?}" ;;
      *State.Running*) printf 'true\n' ;;
      *) exit 1 ;;
    esac
    ;;
  stop|start)
    printf '%s %s\n' "$command_name" "${1:-}" >>"${PALPANEL_FAKE_DOCKER_LOG:?}"
    ;;
  *) exit 1 ;;
esac
EOF
cat >"$tmp/fake-bin/systemctl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
if [[ "$1" == restart ]]; then
  escaped_path="${PALPANEL_FAKE_DOCKER_DATA//%/%%}"
  grep -Fxq "ReadWritePaths=\"$escaped_path\"" \
    "$PALPANEL_SYSTEMD_DIR/palpanel.service.d/20-legacy-data.conf"
  if [[ "$PALPANEL_FAKE_DOCKER_DATA" == /tmp/* || "$PALPANEL_FAKE_DOCKER_DATA" == /var/tmp/* ]]; then
    grep -Fxq "BindPaths=\"$escaped_path\"" "$PALPANEL_SYSTEMD_DIR/palpanel.service.d/20-legacy-data.conf"
    grep -Fxq "BindReadOnlyPaths=\"$escaped_path\"" "$PALPANEL_SYSTEMD_DIR/palpanel-sav-cli.service.d/20-legacy-data.conf"
  fi
  [[ "${PALPANEL_FAKE_FAIL_RESTART:-0}" != 1 ]] || exit 5
fi
printf '%s\n' "$*" >>"${PALPANEL_FAKE_SYSTEMCTL_LOG:?}"
EOF
chmod +x "$tmp/fake-bin/docker" "$tmp/fake-bin/systemctl"
export PATH="$tmp/fake-bin:$PATH"
export PALPANEL_FAKE_DOCKER_ENV="$tmp/legacy.env"
export PALPANEL_FAKE_DOCKER_DATA="$tmp/legacy data%west"
export PALPANEL_FAKE_DOCKER_LOG="$tmp/docker.log"
export PALPANEL_FAKE_SYSTEMCTL_LOG="$tmp/systemctl.log"
export PALPANEL_SKIP_SYSTEMD=0
export PALPANEL_INSTALL_ROOT="$tmp/migrate/opt/palpanel"
export PALPANEL_ETC_DIR="$tmp/migrate/etc/palpanel"
export PALPANEL_SYSTEM_DATA_DIR="$tmp/migrate/unused-default"
export PALPANEL_SYSTEMD_DIR="$tmp/migrate/systemd"
"$root_dir/install.sh" --version "$version" --migrate-container legacy-palpanel --no-docker >"$tmp/migrate.out"
grep -Fxq "PALPANEL_DATA_DIR=$tmp/legacy data%west" "$PALPANEL_ETC_DIR/palpanel.env"
grep -Fxq "PALPANEL_SERVER_DIR=$tmp/legacy data%west/server" "$PALPANEL_ETC_DIR/palpanel.env"
grep -qx 'PALWORLD_ADMIN_PASSWORD=legacy-secret' "$PALPANEL_ETC_DIR/palpanel.env"
grep -qx 'stop legacy-palpanel' "$tmp/docker.log"
grep -Fxq 'restart palpanel-sav-cli.service palpanel-palcalc.service palpanel.service' "$tmp/systemctl.log"
if grep -q '^start ' "$tmp/docker.log"; then
  printf 'successful migration restarted the legacy container\n' >&2
  exit 1
fi
if grep -q '^Docker access: enabled' "$tmp/migrate.out"; then
  printf 'migration enabled Docker access despite --no-docker\n' >&2
  exit 1
fi
grep -Fxq 'legacy-data' "$tmp/legacy data%west/preserve.marker"
grep -q '^Legacy container: legacy-palpanel is stopped and retained for rollback\.$' "$tmp/migrate.out"

data_dropin="$PALPANEL_SYSTEMD_DIR/palpanel.service.d/20-legacy-data.conf"
sav_dropin="$PALPANEL_SYSTEMD_DIR/palpanel-sav-cli.service.d/20-legacy-data.conf"
printf '[Service]\nReadWritePaths=/srv/operator-data\n' >"$data_dropin"
cp "$data_dropin" "$tmp/operator-dropin.conf"
rm -f "$sav_dropin"
if PALPANEL_FAKE_FAIL_RESTART=1 "$root_dir/install.sh" --version "$version" --migrate-container legacy-palpanel --no-docker \
  >"$tmp/migrate-failed.out" 2>"$tmp/migrate-failed.err"; then
  printf 'migration succeeded even though systemctl restart failed\n' >&2
  exit 1
fi
cmp "$tmp/operator-dropin.conf" "$data_dropin"
[[ ! -e "$sav_dropin" ]]
grep -qx 'start legacy-palpanel' "$tmp/docker.log"
grep -Fxq 'legacy-data' "$tmp/legacy data%west/preserve.marker"
printf 'GitHub bootstrap installer verification passed\n'
