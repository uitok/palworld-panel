#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT

export PALPANEL_INSTALL_ROOT="$tmp/opt/palpanel"
export PALPANEL_ETC_DIR="$tmp/etc/palpanel"
export PALPANEL_SYSTEM_DATA_DIR="$tmp/game data"
export PALPANEL_REPO=uitok/palworld-panel
export PALPANEL_TEST_MODE=1
export PALPANEL_SKIP_SYSTEMD=0
export UPDATE_TEST_ASSETS="$tmp/assets"
export UPDATE_TEST_RESTARTS="$tmp/restarts"
export UPDATE_TEST_PROBES="$tmp/probes"
export UPDATE_TEST_REQUESTS="$tmp/requests"
mkdir -p "$PALPANEL_INSTALL_ROOT/v1.0.0/bin" "$PALPANEL_ETC_DIR" \
  "$PALPANEL_SYSTEM_DATA_DIR/server" "$tmp/fake-bin" "$UPDATE_TEST_ASSETS"
export PATH="$tmp/fake-bin:$PATH"

cat >"$tmp/fake-bin/systemctl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
[[ "$*" == 'restart palpanel-sav-cli.service palpanel-palcalc.service palpanel.service' ||
   "$*" == 'status palpanel.service palpanel-sav-cli.service palpanel-palcalc.service --no-pager' ]]
if [[ "$1" == restart ]]; then
  basename -- "$(readlink -f -- "$PALPANEL_INSTALL_ROOT/current")" >>"$UPDATE_TEST_RESTARTS"
fi
EOF

cat >"$tmp/fake-bin/curl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
url=''
output=''
format=''
noproxy=''
while (( $# )); do
  case "$1" in
    --output|-o) output="$2"; shift ;;
    --write-out|-w) format="$2"; shift ;;
    --noproxy) noproxy="$2"; shift ;;
    --url) url="$2"; shift ;;
    http://*|https://*) url="$1" ;;
  esac
  shift
done
case "$url" in
  http://*/api/health)
    [[ "$url" == 'http://[2001:db8::25]:19631/api/health' && "$noproxy" == '*' && "$format" == '%{http_code}' ]]
    release="$(basename -- "$(readlink -f -- "${UPDATE_TEST_PROBE_ROOT:-$PALPANEL_INSTALL_ROOT}/current")")"
    printf '%s\n' "$release" >>"$UPDATE_TEST_PROBES"
    [[ "$release" != v1.2.0 ]]
    printf 200
    ;;
  https://github.com/uitok/palworld-panel/releases/latest)
    [[ "$format" == '%{url_effective}' ]]
    printf 'https://github.com/uitok/palworld-panel/releases/tag/v1.4.0'
    ;;
  https://mirror.example/palpanel/*|https://github.com/uitok/palworld-panel/releases/download/v1.4.0/*)
    printf '%s\n' "$url" >>"$UPDATE_TEST_REQUESTS"
    if [[ -f "$UPDATE_TEST_ASSETS/${url##*/}" ]]; then
      cp -- "$UPDATE_TEST_ASSETS/${url##*/}" "$output"
      if [[ "$format" == '%{http_code}' ]]; then printf '200'; fi
    else
      if [[ "$format" == '%{http_code}' ]]; then printf '404'; fi
      exit 22
    fi
    ;;
  *) printf 'unexpected URL: %s\n' "$url" >&2; exit 1 ;;
esac
EOF

cat >"$tmp/fake-bin/sleep" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
chmod +x "$tmp/fake-bin/"*

make_executables() {
  local package="$1" name
  mkdir -p "$package/bin"
  cp -- "$script_dir/palpanelctl" "$package/palpanelctl"
  for name in palpanel sav-cli palcalc-bridge; do
    printf '#!/usr/bin/env bash\nexit 0\n' >"$package/bin/$name"
    chmod +x "$package/bin/$name"
  done
  chmod +x "$package/palpanelctl"
}

make_archive() {
  local package="palpanel_${1}_linux_amd64"
  make_executables "$tmp/$package"
  if [[ -n "${2:-}" ]]; then
    install -m 755 -- "$2" "$tmp/$package/palpanelctl"
  fi
  tar -czf "$UPDATE_TEST_ASSETS/$package.tar.gz" -C "$tmp" "$package"
  (cd -- "$UPDATE_TEST_ASSETS" && sha256sum "$package.tar.gz") >>"$UPDATE_TEST_ASSETS/checksums.txt"
}

expect_active() {
  [[ "$(readlink -f -- "$PALPANEL_INSTALL_ROOT/current")" == "$PALPANEL_INSTALL_ROOT/$1" ]]
}

make_executables "$PALPANEL_INSTALL_ROOT/v1.0.0"
ln -s "$PALPANEL_INSTALL_ROOT/v1.0.0" "$PALPANEL_INSTALL_ROOT/current"
ctl="$PALPANEL_INSTALL_ROOT/palpanelctl"
cp -- "$script_dir/palpanelctl" "$ctl"
chmod +x "$ctl"
printf 'PALPANEL_LISTEN_ADDR="[2001:db8::25]:19631"\n' >"$PALPANEL_ETC_DIR/palpanel.env"
printf 'world data\n' >"$PALPANEL_SYSTEM_DATA_DIR/server/Level.sav"
before="$(sha256sum "$PALPANEL_ETC_DIR/palpanel.env" "$PALPANEL_SYSTEM_DATA_DIR/server/Level.sav")"

"$ctl" status
mv -- "$PALPANEL_INSTALL_ROOT/v1.0.0/bin/palcalc-bridge" "$tmp/saved-bridge"
if "$ctl" status >"$tmp/status" 2>&1; then
  printf 'status succeeded without palcalc-bridge\n' >&2
  exit 1
fi
grep -Fq 'palcalc-bridge' "$tmp/status"
mv -- "$tmp/saved-bridge" "$PALPANEL_INSTALL_ROOT/v1.0.0/bin/palcalc-bridge"
printf '#!/usr/bin/env bash\nexit 64\n' >"$PALPANEL_INSTALL_ROOT/v1.0.0/palpanelctl"

mirror='https://mirror.example/palpanel'
make_archive v1.1.0
"$ctl" self-update --version v1.1.0 --mirror "$mirror"
expect_active releases/v1.1.0
[[ "$(stat -c '%a' "$PALPANEL_INSTALL_ROOT/releases")" == 755 ]]
[[ "$(readlink -f -- "$PALPANEL_INSTALL_ROOT/previous")" == "$PALPANEL_INSTALL_ROOT/v1.0.0" ]]
grep -Fxq 'v1.1.0' "$UPDATE_TEST_RESTARTS"
grep -Fxq 'v1.1.0' "$UPDATE_TEST_PROBES"
"$ctl" self-update --rollback
expect_active v1.0.0
"$ctl" self-update --version v1.1.0 --mirror "$mirror"
expect_active releases/v1.1.0

make_archive v1.2.0
if "$ctl" self-update --version v1.2.0 --mirror "$mirror" >"$tmp/unhealthy" 2>&1; then
  printf 'update succeeded despite a failed health probe\n' >&2
  exit 1
fi
grep -Fq 'rolled back' "$tmp/unhealthy"
expect_active releases/v1.1.0
[[ "$(tail -n 2 "$UPDATE_TEST_RESTARTS")" == $'v1.2.0\nv1.1.0' ]]
[[ "$(tail -n 1 "$UPDATE_TEST_PROBES")" == 'v1.1.0' ]]

make_archive v1.3.0
printf 'corrupted archive\n' >"$UPDATE_TEST_ASSETS/palpanel_v1.3.0_linux_amd64.tar.gz"
restarts_before="$(cat -- "$UPDATE_TEST_RESTARTS")"
if "$ctl" self-update --version v1.3.0 --mirror "$mirror" >"$tmp/corrupted" 2>&1; then
  printf 'corrupted archive was accepted\n' >&2
  exit 1
fi
grep -Fq 'checksum verification failed' "$tmp/corrupted"
expect_active releases/v1.1.0
[[ "$(cat -- "$UPDATE_TEST_RESTARTS")" == "$restarts_before" ]]
[[ ! -e "$PALPANEL_INSTALL_ROOT/releases/v1.3.0" ]]

make_archive v1.4.0
mv -- "$UPDATE_TEST_ASSETS/checksums.txt" "$UPDATE_TEST_ASSETS/SHA256SUMS"
"$ctl" self-update
expect_active releases/v1.4.0
grep -Fxq 'https://github.com/uitok/palworld-panel/releases/download/v1.4.0/SHA256SUMS' "$UPDATE_TEST_REQUESTS"
"$ctl" self-update --rollback
expect_active releases/v1.1.0
[[ "$(readlink -f -- "$PALPANEL_INSTALL_ROOT/previous")" == "$PALPANEL_INSTALL_ROOT/releases/v1.4.0" ]]
[[ "$(sha256sum "$PALPANEL_ETC_DIR/palpanel.env" "$PALPANEL_SYSTEM_DATA_DIR/server/Level.sav")" == "$before" ]]

portable="$tmp/portable"
make_executables "$portable"
mkdir -p "$portable/config" "$portable/data"
cp -- "$PALPANEL_ETC_DIR/palpanel.env" "$portable/config/"
printf 'portable data\n' >"$portable/data/marker"
cat >"$tmp/portable-controller" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
case "$1" in
  restart)
    [[ "$PALPANEL_CONFIG" == "$PALPANEL_PORTABLE_ROOT/config/palpanel.env" ]]
    [[ "$(cat -- "$PALPANEL_DATA_DIR/marker")" == 'portable data' ]]
    ;;
  status) printf 'portable v1.5.0\n' ;;
  *) exit 1 ;;
esac
EOF
mv -- "$UPDATE_TEST_ASSETS/SHA256SUMS" "$UPDATE_TEST_ASSETS/checksums.txt"
make_archive v1.5.0 "$tmp/portable-controller"
restarts_before="$(cat -- "$UPDATE_TEST_RESTARTS")"
UPDATE_TEST_PROBE_ROOT="$portable" "$portable/palpanelctl" self-update --version v1.5.0 --mirror "$mirror"
[[ "$(readlink -f -- "$portable/current")" == "$portable/releases/v1.5.0" ]]
[[ "$("$portable/palpanelctl" status)" == 'portable v1.5.0' ]]
[[ "$(cat -- "$UPDATE_TEST_RESTARTS")" == "$restarts_before" ]]
printf 'self-update verification passed\n'
