#!/usr/bin/env bash
set -euo pipefail
umask 077

repo="${PALPANEL_REPO:-uitok/palworld-panel}"
version="${PALPANEL_VERSION:-latest}"
listen_addr="${PALPANEL_LISTEN_ADDR:-127.0.0.1:8080}"
listen_explicit=0
[[ -v PALPANEL_LISTEN_ADDR ]] && listen_explicit=1
docker_mode="auto"
proxy_url="${PALPANEL_PROXY:-}"
github_token="${GITHUB_TOKEN:-${GH_TOKEN:-}}"
migrate_container=""
legacy_container_stopped=0
legacy_container_was_running=0
migration_completed=0
temporary_dir=""
migration_dropins=()

fail() {
  printf 'PalPanel installer: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat <<'EOF'
Usage: install.sh [OPTIONS]

Downloads and installs the latest PalPanel Linux amd64 release.

Options:
  --version TAG        install a specific release tag (default: latest)
  --listen HOST:PORT   panel listener (default: 127.0.0.1:8080)
  --docker             grant the service account Docker socket access (root-equivalent)
  --install-docker     install Docker, configure domestic mirrors when needed, and grant access
  --no-docker          skip granting Docker socket access (default)
  --proxy URL          proxy for GitHub downloads (for example socks5h://127.0.0.1:10808)
  --repo OWNER/REPO    GitHub repository (default: uitok/palworld-panel)
  --migrate-container NAME
                       migrate an older containerized PalPanel in place
  -h, --help           show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version)
      [[ $# -ge 2 ]] || fail "--version requires a tag"
      version="$2"
      shift 2
      ;;
    --version=*) version="${1#*=}"; shift ;;
    --listen)
      [[ $# -ge 2 ]] || fail "--listen requires HOST:PORT"
      listen_addr="$2"
      listen_explicit=1
      shift 2
      ;;
    --listen=*) listen_addr="${1#*=}"; listen_explicit=1; shift ;;
    --docker) docker_mode="enabled"; shift ;;
    --install-docker) docker_mode="install"; shift ;;
    --no-docker) docker_mode="disabled"; shift ;;
    --proxy)
      [[ $# -ge 2 ]] || fail "--proxy requires a URL"
      proxy_url="$2"
      shift 2
      ;;
    --proxy=*) proxy_url="${1#*=}"; shift ;;
    --repo)
      [[ $# -ge 2 ]] || fail "--repo requires OWNER/REPO"
      repo="$2"
      shift 2
      ;;
    --repo=*) repo="${1#*=}"; shift ;;
    --migrate-container)
      [[ $# -ge 2 ]] || fail "--migrate-container requires a container name"
      migrate_container="$2"
      shift 2
      ;;
    --migrate-container=*) migrate_container="${1#*=}"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) fail "unknown option: $1" ;;
  esac
done

[[ "$(uname -s)" == "Linux" ]] || fail "only Linux is supported"
case "$(uname -m)" in
  x86_64|amd64) ;;
  *) fail "only linux-amd64 is supported" ;;
esac
[[ "${PALPANEL_TEST_MODE:-0}" == "1" || "$(id -u)" -eq 0 ]] || fail "run this installer as root (for example: curl ... | sudo bash)"
[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || fail "invalid GitHub repository: $repo"
[[ "$listen_addr" =~ ^[^[:space:]#=]+:[0-9]+$ ]] || fail "invalid listen address: $listen_addr"
if [[ -n "$proxy_url" ]]; then
  [[ "$proxy_url" =~ ^(socks5h?|https?)://[^[:space:]]+$ ]] || fail "invalid proxy URL: $proxy_url"
fi
if [[ -n "$migrate_container" ]]; then
  [[ "$migrate_container" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ ]] || fail "invalid legacy container name: $migrate_container"
  command -v docker >/dev/null 2>&1 || fail "docker is required for --migrate-container"
fi
listen_host="${listen_addr%:*}"
listen_port="${listen_addr##*:}"
[[ -n "$listen_host" && "$listen_host" != *'/'* ]] || fail "invalid listen host: $listen_host"
(( ${#listen_port} <= 5 )) || fail "listen port must be between 1 and 65535"
listen_port_number=$((10#$listen_port))
(( listen_port_number >= 1 && listen_port_number <= 65535 )) || fail "listen port must be between 1 and 65535"

for command_name in curl sha256sum tar awk sed head mktemp seq sleep hostname grep tr date; do
  command -v "$command_name" >/dev/null 2>&1 || fail "$command_name is required"
done

map_legacy_path() {
  local value="$1"
  local mounts_file="$2"
  local source=""
  local destination=""
  while IFS='|' read -r source destination; do
    [[ "$source" == /* && "$source" != "/" && "$destination" == /* && "$destination" != "/" ]] || continue
    if [[ "$value" == "$destination" || "$value" == "$destination/"* ]]; then
      printf '%s%s\n' "$source" "${value#"$destination"}"
      return 0
    fi
  done <"$mounts_file"
  return 1
}

prepare_legacy_container_migration() {
  local config_path="$1"
  local env_file="$temporary_dir/legacy-container.env"
  local mounts_file="$temporary_dir/legacy-container.mounts"
  local image=""
  local data_target=""
  local data_source=""
  local source=""
  local destination=""
  local fallback_source=""
  local line=""
  local key=""
  local value=""
  local mapped=""

  docker inspect "$migrate_container" >/dev/null 2>&1 || fail "legacy container does not exist: $migrate_container"
  image="$(docker inspect --format '{{.Config.Image}}' "$migrate_container")"
  docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$migrate_container" >"$env_file"
  docker inspect --format '{{range .Mounts}}{{printf "%s|%s\n" .Source .Destination}}{{end}}' "$migrate_container" >"$mounts_file"
  if ! grep -q '^PALPANEL_' "$env_file" && [[ "${image,,}" != *palpanel* ]]; then
    fail "container $migrate_container does not look like a PalPanel container"
  fi

  data_target="$(awk -F= '$1 == "PALPANEL_DATA_DIR" { print substr($0, index($0, "=") + 1); exit }' "$env_file")"
  [[ -n "$data_target" ]] || data_target="/app/data"
  while IFS='|' read -r source destination; do
    [[ "$source" == /* && "$source" != "/" && "$destination" == /* && "$destination" != "/" ]] || continue
    if [[ "$data_target" == "$destination" || "$data_target" == "$destination/"* ]]; then
      data_source="$source${data_target#"$destination"}"
      break
    fi
    case "$destination" in
      /app/data|/data|/var/lib/palpanel) fallback_source="$source" ;;
      */data) [[ -n "$fallback_source" ]] || fallback_source="$source" ;;
    esac
  done <"$mounts_file"
  [[ -n "$data_source" ]] || data_source="$fallback_source"
  [[ -n "$data_source" && -d "$data_source" ]] || fail "could not find the legacy PalPanel data mount; mount its data directory on the host before migrating"
  data_source="$(cd -- "$data_source" && pwd -P)"
  [[ "$data_source" != "/" ]] || fail "refusing to use the host root as PalPanel data"
  [[ "$data_source" != *[[:cntrl:]]* ]] || fail "legacy PalPanel data path contains a control character"
  case "$data_source" in
    /home|/root|/run/user|/tmp|/var/tmp)
      fail "use a dedicated legacy data directory inside $data_source"
      ;;
  esac

  export PALPANEL_SYSTEM_DATA_DIR="$data_source"
  if [[ ! -f "$config_path" ]]; then
    mkdir -p "$(dirname -- "$config_path")"
    {
      printf '# Migrated from legacy PalPanel container %s (%s).\n' "$migrate_container" "$image"
      printf 'PALPANEL_DATA_DIR=%s\n' "$data_source"
      while IFS= read -r line; do
        [[ "$line" == *=* ]] || continue
        key="${line%%=*}"
        value="${line#*=}"
        case "$key" in
          PALPANEL_DATA_DIR|PALPANEL_RUNTIME_ROOT|PALPANEL_BACKEND_DIR|PALPANEL_FRONTEND_DIST|PALPANEL_RUNNER_DIR|PALPANEL_CONFIG|PALPANEL_INSTALL_ROOT|PALPANEL_ETC_DIR|PALPANEL_SYSTEM_DATA_DIR|PALPANEL_SYSTEMD_DIR|PALPANEL_SERVICE_USER|PALPANEL_TEST_MODE|PALPANEL_SKIP_SYSTEMD|PALPANEL_SKIP_HEALTH_CHECK|PALPANEL_RELEASE_BASE_URL|PALPANEL_REPO|PALPANEL_VERSION)
            continue
            ;;
          PALPANEL_SERVER_DIR|PALPANEL_WINE_PREFIX_DIR|PALPANEL_TOOLS_DIR|PALPANEL_STEAMCMD_DIR|PALPANEL_UE4SS_DIR|PALPANEL_UPLOADS_DIR|PALPANEL_BACKUPS_DIR|PALPANEL_LOGS_DIR|PALPANEL_DB_PATH|PALPANEL_SAVE_INDEX_CACHE_DIR)
            mapped="$(map_legacy_path "$value" "$mounts_file" || true)"
            [[ -n "$mapped" ]] || continue
            printf '%s=%s\n' "$key" "$mapped"
            ;;
          PALPANEL_*|PALWORLD_*|STEAM_*|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|http_proxy|https_proxy|all_proxy|NO_PROXY|no_proxy)
            printf '%s\n' "$line"
            ;;
        esac
      done <"$env_file"
    } >"$config_path"
    chmod 600 "$config_path"
  fi

  legacy_container_was_running=0
  [[ "$(docker inspect --format '{{.State.Running}}' "$migrate_container")" == "true" ]] && legacy_container_was_running=1
  mkdir -p "$data_source/migrations"
  {
    printf 'container=%s\n' "$migrate_container"
    printf 'image=%s\n' "$image"
    printf 'data=%s\n' "$data_source"
    printf 'migrated_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  } >"$data_source/migrations/legacy-container.txt"
  printf 'Legacy container migration prepared: %s -> %s\n' "$migrate_container" "$data_source"
}

write_legacy_data_dropin() {
  local unit="$1"
  local data_dir="$2"
  local systemd_dir="${PALPANEL_SYSTEMD_DIR:-/etc/systemd/system}"
  local dropin_dir="$systemd_dir/$unit.d"
  local dropin="$dropin_dir/20-legacy-data.conf"
  local backup="$temporary_dir/legacy-dropin-${#migration_dropins[@]}"
  local staged_dropin
  local escaped_path
  local bind_path
  local hidden_by_sandbox=0
  local protect_home=0
  local bind_directive=BindReadOnlyPaths
  local -a settings=('[Service]')
  case "$data_dir" in
    /home/*|/root/*|/run/user/*) hidden_by_sandbox=1; protect_home=1 ;;
    /tmp/*|/var/tmp/*) hidden_by_sandbox=1 ;;
  esac
  if [[ "$unit" == palpanel.service ]]; then
    bind_directive=BindPaths
    # ReadWritePaths takes a list of quoted paths and expands systemd specifiers.
    escaped_path="${data_dir//\\/\\\\}"
    escaped_path="${escaped_path//\"/\\\"}"
    escaped_path="${escaped_path//%/%%}"
    settings+=("ReadWritePaths=\"$escaped_path\"")
  elif (( ! hidden_by_sandbox )); then
    return 0
  fi
  if (( protect_home )); then
    settings+=('ProtectHome=tmpfs')
  fi
  if (( hidden_by_sandbox )); then
    # BindPaths parses escaped source[:destination] and supports C-style escapes.
    bind_path="${data_dir//\\/\\\\}"
    bind_path="${bind_path//\"/\\x22}"
    bind_path="${bind_path//:/\\x3a}"
    bind_path="${bind_path//%/%%}"
    settings+=("$bind_directive=\"$bind_path\"")
  fi

  [[ ! -L "$dropin_dir" ]] || fail "refusing a symbolic link for the systemd drop-in directory: $dropin_dir"
  (umask 022; mkdir -p -- "$dropin_dir")
  if [[ -L "$dropin" || -e "$dropin" ]]; then
    [[ -L "$dropin" || -f "$dropin" ]] || fail "systemd drop-in is not a file: $dropin"
    cp -a -- "$dropin" "$backup"
  fi
  staged_dropin="$(mktemp -- "$dropin_dir/.20-legacy-data.XXXXXX")"
  if ! printf '%s\n' "${settings[@]}" >"$staged_dropin" ||
    ! chmod 644 "$staged_dropin" || ! mv -Tf -- "$staged_dropin" "$dropin"; then
    rm -f -- "$staged_dropin"
    fail "could not write the legacy data systemd drop-in"
  fi
  migration_dropins+=("$dropin")
}

curl_proxy=()
if [[ -n "$proxy_url" ]]; then
  # An explicit proxy must win over a broad NO_PROXY inherited from the shell.
  curl_proxy=(--proxy "$proxy_url" --noproxy '')
fi

resolve_latest_version() {
  local resolved=""
  local effective_url=""
  local response=""
  local api_token="$github_token"
  if [[ -z "$api_token" && -z "$proxy_url" ]] && command -v gh >/dev/null 2>&1; then
    api_token="$(gh auth token --hostname github.com 2>/dev/null || true)"
  fi
  if [[ -n "$api_token" ]]; then
    response="$(curl --disable --fail --silent --show-error --retry 3 --proto '=https' "${curl_proxy[@]}" \
      -H 'Accept: application/vnd.github+json' -H "Authorization: Bearer $api_token" \
      --url "https://api.github.com/repos/$repo/releases/latest" || true)"
    resolved="$(printf '%s\n' "$response" | sed -n 's/^[[:space:]]*"tag_name":[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
  fi
  if [[ -z "$resolved" ]]; then
    effective_url="$(curl --disable --fail --silent --show-error --location --retry 3 \
      --proto '=https' --proto-redir '=https' "${curl_proxy[@]}" -o /dev/null -w '%{url_effective}' \
      --url "https://github.com/$repo/releases/latest")"
    resolved="${effective_url##*/}"
  fi
  [[ "$resolved" =~ ^v[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.-]+)?$ ]] || fail "could not resolve the latest release tag"
  printf '%s\n' "$resolved"
}

if [[ "$version" == "latest" ]]; then
  version="$(resolve_latest_version)"
fi
[[ "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.-]+)?$ ]] || fail "invalid release tag: $version"

cleanup() {
  if (( legacy_container_stopped && ! migration_completed && legacy_container_was_running )); then
    printf 'Migration failed; restarting legacy container %s\n' "$migrate_container" >&2
    if command -v systemctl >/dev/null 2>&1; then
      systemctl stop palpanel.service palpanel-sav-cli.service palpanel-palcalc.service >/dev/null 2>&1 || true
    fi
  fi
  if (( ! migration_completed && ${#migration_dropins[@]} )); then
    local index dropin backup
    for index in "${!migration_dropins[@]}"; do
      dropin="${migration_dropins[$index]}"
      backup="$temporary_dir/legacy-dropin-$index"
      if [[ -L "$backup" || -e "$backup" ]]; then
        mv -Tf -- "$backup" "$dropin" || printf 'Could not restore systemd drop-in: %s\n' "$dropin" >&2
      else
        rm -f -- "$dropin" || printf 'Could not remove systemd drop-in: %s\n' "$dropin" >&2
      fi
    done
    if [[ "${PALPANEL_SKIP_SYSTEMD:-0}" != 1 ]] && command -v systemctl >/dev/null 2>&1; then
      systemctl daemon-reload || true
    fi
  fi
  if (( legacy_container_stopped && ! migration_completed && legacy_container_was_running )); then
    docker start "$migrate_container" >/dev/null 2>&1 || true
  fi
  [[ -z "$temporary_dir" ]] || rm -rf "$temporary_dir"
}
trap cleanup EXIT
temporary_dir="$(mktemp -d)"

archive_name="palpanel_${version}_linux_amd64.tar.gz"
checksums_name="SHA256SUMS"
custom_release=0
if [[ -n "${PALPANEL_RELEASE_BASE_URL:-}" ]]; then
  custom_release=1
  release_base_url="${PALPANEL_RELEASE_BASE_URL%/}"
else
  release_base_url="https://github.com/$repo/releases/download/$version"
fi

download_asset() {
  local name="$1"
  local url="$release_base_url/$name"
  local destination="$temporary_dir/$name"
  local redirect_url
  local allowed_protocols='=https'
  local redirect_protocols='=https'
  local -a options=(--fail --silent --show-error --retry 3 --connect-timeout 15 --globoff --disallow-username-in-url "${curl_proxy[@]}")
  printf 'Downloading %s\n' "$name"
  if (( custom_release )); then
    allowed_protocols='=http,https,file'
    redirect_protocols='=http,https'
  elif [[ -n "$github_token" ]]; then
    # The generated github.com URL is the only authenticated asset request.
    # Follow its redirects in a separate invocation with no credentials.
    redirect_url="$(curl --disable "${options[@]}" --proto '=https' \
      -H "Authorization: Bearer $github_token" --write-out '%{redirect_url}' --output "$destination" --url "$url")"
    [[ -n "$redirect_url" ]] || return 0
    url="$redirect_url"
  fi
  curl --disable "${options[@]}" --location --proto "$allowed_protocols" --proto-redir "$redirect_protocols" \
    --output "$destination" --url "$url"
}

download_asset "$archive_name"
download_asset "$checksums_name"

expected_checksum="$(awk -v name="$archive_name" '$2 == name || $2 == "*" name { print $1 }' "$temporary_dir/$checksums_name")"
[[ "$expected_checksum" =~ ^[0-9a-fA-F]{64}$ ]] || fail "release checksum for $archive_name is missing or invalid"
actual_checksum="$(sha256sum "$temporary_dir/$archive_name" | awk '{ print $1 }')"
[[ "$actual_checksum" == "$expected_checksum" ]] || fail "checksum verification failed for $archive_name"

mkdir -p "$temporary_dir/extracted"
tar -xzf "$temporary_dir/$archive_name" -C "$temporary_dir/extracted"
package_dir="$temporary_dir/extracted/palpanel_${version}_linux_amd64"
[[ -x "$package_dir/palpanelctl" ]] || fail "release package does not contain palpanelctl"

docker_access=0
case "$docker_mode" in
  enabled)
    if [[ "${PALPANEL_TEST_MODE:-0}" != 1 ]] && ! command -v docker >/dev/null; then
      fail "Docker is not installed. Use --install-docker to install Docker and configure registry acceleration."
    fi
    docker_access=1
    ;;
  install) docker_access=1 ;;
  disabled) ;;
  auto)
    printf 'Docker socket access was not granted. To grant root-equivalent access, rerun with --docker.\n' >&2
    ;;
esac

etc_dir="${PALPANEL_ETC_DIR:-/etc/palpanel}"
config_path="$etc_dir/palpanel.env"
if [[ -n "$migrate_container" ]]; then
  prepare_legacy_container_migration "$config_path"
  if (( legacy_container_was_running )); then
    printf 'Stopping legacy PalPanel container %s\n' "$migrate_container"
    docker stop "$migrate_container" >/dev/null
    legacy_container_stopped=1
  fi
  if [[ "$PALPANEL_SYSTEM_DATA_DIR" != /var/lib/palpanel ]]; then
    for unit in palpanel.service palpanel-sav-cli.service palpanel-palcalc.service; do
      write_legacy_data_dropin "$unit" "$PALPANEL_SYSTEM_DATA_DIR"
    done
  fi
fi
install_args=(install)
if (( listen_explicit )) || [[ ! -f "$config_path" ]]; then
  install_args+=(--listen "$listen_addr")
fi
if [[ "$docker_mode" == enabled && "${PALPANEL_TEST_MODE:-0}" != 1 ]]; then
  install_args+=(--docker)
fi
printf 'Installing PalPanel %s\n' "$version"
if [[ -n "$migrate_container" || "$docker_mode" == install ]]; then
  PALPANEL_PRESERVE_DOCKER_MOUNTS=1 "$package_dir/palpanelctl" "${install_args[@]}"
else
  "$package_dir/palpanelctl" "${install_args[@]}"
fi

install_root="${PALPANEL_INSTALL_ROOT:-/opt/palpanel}"
installed_ctl="$install_root/current/palpanelctl"
[[ -x "$installed_ctl" ]] || fail "installation did not create $installed_ctl"
if [[ "$docker_mode" == install ]]; then
  printf 'Installing and configuring Docker Engine\n'
  "$installed_ctl" setup-docker
fi

if (( ! listen_explicit )) && [[ -f "$config_path" ]]; then
  configured_listen="$(awk '
    /^[[:space:]]*#/ || /^[[:space:]]*$/ { next }
    {
      equals = index($0, "=")
      if (equals == 0) next
      key = substr($0, 1, equals - 1)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", key)
      if (key != "PALPANEL_LISTEN_ADDR") next
      value = substr($0, equals + 1)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", value)
      if (length(value) >= 2) {
        first = substr(value, 1, 1)
        last = substr(value, length(value), 1)
        if ((first == "\"" && last == "\"") || (first == "\047" && last == "\047")) {
          value = substr(value, 2, length(value) - 2)
        }
      }
      print value
      exit
    }
  ' "$config_path")"
  [[ -n "$configured_listen" ]] && listen_addr="$configured_listen"
fi
[[ "$listen_addr" =~ ^[^[:space:]#=]+:[0-9]+$ ]] || fail "installed listen address is invalid: $listen_addr"
listen_host="${listen_addr%:*}"
listen_port="${listen_addr##*:}"
[[ -n "$listen_host" && "$listen_host" != *'/'* ]] || fail "installed listen host is invalid: $listen_host"
(( ${#listen_port} <= 5 )) || fail "installed listen port is invalid: $listen_port"
listen_port_number=$((10#$listen_port))
(( listen_port_number >= 1 && listen_port_number <= 65535 )) || fail "installed listen port is invalid: $listen_port"

health_host="$listen_host"
case "$health_host" in
  0.0.0.0|'[::]'|'::') health_host="127.0.0.1" ;;
esac
if [[ "$health_host" == *:* && "$health_host" != \[*\] ]]; then
  health_host="[$health_host]"
fi
health_url="http://$health_host:$listen_port/api/health"
if [[ "${PALPANEL_SKIP_HEALTH_CHECK:-0}" != "1" ]]; then
  healthy=0
  for _ in $(seq 1 60); do
    if curl --noproxy '*' --fail --silent --show-error --max-time 2 "$health_url" >/dev/null 2>&1; then
      healthy=1
      break
    fi
    sleep 0.5
  done
  (( healthy )) || fail "services did not become healthy; run $installed_ctl logs"
fi
migration_completed=1

panel_host="$listen_host"
case "$panel_host" in
  0.0.0.0|'[::]'|'::')
    panel_host="$(hostname -I 2>/dev/null | awk '{ print $1 }')"
    [[ -n "$panel_host" ]] || panel_host="$(hostname -f 2>/dev/null || hostname)"
    ;;
esac
if [[ "$panel_host" == *:* && "$panel_host" != \[*\] ]]; then
  panel_host="[$panel_host]"
fi
panel_url="http://$panel_host:$listen_port/"

printf '\nPalPanel installation completed.\n'
printf 'Panel URL: %s\n' "$panel_url"
printf 'Open the panel URL to register the first administrator.\n'
printf 'Status: sudo %s status\n' "$installed_ctl"
printf 'Logs: sudo %s logs -f\n' "$installed_ctl"
if [[ -f "$install_root/current/systemd/palpanel-updater.service" ]]; then
  printf 'Self-update: sudo %s/palpanelctl self-update\n' "$install_root"
fi
if (( docker_access )); then
  printf 'Docker access: enabled (Docker group membership is root-equivalent).\n'
fi
if [[ -n "$migrate_container" ]]; then
  printf 'Legacy container: %s is stopped and retained for rollback.\n' "$migrate_container"
  printf 'Rollback: stop palpanel.service and run docker start %s\n' "$migrate_container"
fi
