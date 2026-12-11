# PalPanel

<p align="center">
  <img src="frontend/public/brand/palpanel-lockup.svg" width="360" alt="PalPanel">
</p>

<p align="center">
  <a href="README.md">简体中文</a> · <b>English</b> · <a href="README.ja.md">日本語</a>
</p>

<p align="center">
  <a href="https://github.com/uitok/palworld-panel/releases"><img alt="GitHub Release" src="https://img.shields.io/github/v/release/uitok/palworld-panel?display_name=tag&sort=semver"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-GPL--3.0--or--later-356a9a"></a>
  <img alt="Windows amd64" src="https://img.shields.io/badge/Windows-amd64-607d9b">
  <img alt="Linux amd64" src="https://img.shields.io/badge/Linux-amd64-b06f52">
</p>

A self-hosted web panel for Palworld dedicated servers, supporting native Windows and Linux (Docker + Wine). It puts server lifecycle, configuration, updates, backups, mods, save migration, live map, and breeding calculation into one interface so you spend less time in the terminal.

## Screenshots

![Dashboard](docs/images/dashboard-new.png)

<p align="center">
  <img src="docs/images/save-sources-new.png" width="49%" alt="Save Sources">
  <img src="docs/images/breeding-lab-new.png" width="49%" alt="Breeding Lab">
</p>

<p align="center">
  <img src="docs/images/live-map-new.png" width="49%" alt="Live Map">
  <img src="docs/images/backups-webdav-new.png" width="49%" alt="Backups and WebDAV">
</p>

## Install, Update, and Uninstall

### Linux (amd64)

```bash
# Install the latest release
curl -fsSL https://raw.githubusercontent.com/uitok/palworld-panel/main/install.sh | sudo bash

# Listen on LAN / server IP (0.0.0.0:8080) and install Docker automatically if missing
curl -fsSL https://raw.githubusercontent.com/uitok/palworld-panel/main/install.sh | sudo bash -s -- --listen 0.0.0.0:8080 --install-docker

# Update in place (keeps config, database, and game saves)
curl -fsSL https://raw.githubusercontent.com/uitok/palworld-panel/main/install.sh | sudo bash -s -- --update

# Uninstall (keeps /etc/palpanel and /var/lib/palpanel by default; add --purge to remove all data)
curl -fsSL https://raw.githubusercontent.com/uitok/palworld-panel/main/install.sh | sudo bash -s -- --uninstall
```

If Docker was not installed yet, you can also run `sudo palpanelctl setup-docker` anytime after installation.

### Windows (amd64)

Run in PowerShell (installs to `D:\PalPanel` if `D:\` exists, otherwise `C:\PalPanel`, with SHA-256 verification):

```powershell
# Install
irm https://raw.githubusercontent.com/uitok/palworld-panel/main/install.ps1 | iex

# Update in place (preserves config, data, and game server/saves)
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/uitok/palworld-panel/main/install.ps1))) -Update

# Uninstall (preserves config and saves by default; add -Purge to remove everything)
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/uitok/palworld-panel/main/install.ps1))) -Uninstall
```

Or download the ZIP directly from [Releases](https://github.com/uitok/palworld-panel/releases), extract it to a writable folder, and run `PalPanel.exe`. Windows releases are currently unsigned, so SmartScreen may show an unknown publisher warning.

## Features

- **Server Management**: Runs natively on Windows and via Docker + Wine on Linux. Start/stop the server, edit room name/password and ports, copy the `IP:Port` join address, view resource usage and logs, schedule backups/restarts, and auto-update when a new game build is out.
- **Steam QR Login & Mods**: Sign in with the Steam Mobile app QR code to download Workshop mods (password login is also supported). Edit mod config files directly in the browser while keeping existing comments, with one-click backup restore.
- **Save Import & Migration**: Import single-player or old server saves straight to your server. Automatically remap player UIDs from `SteamID64` with pre-migration backups and safe rollback.
- **Live Map, Grants & Breeding**: View live player and base locations on the map with teleport and zone editing; manage in-panel item and Pal granting (including batch grants and reusable bundles); plan breeding chains by target Pal and passives.
- **Proxy & Backups**: Unified outbound proxy (HTTP / HTTPS / SOCKS5), local backup/restore, WebDAV uploads, and Simplified Chinese / English UI.

## Access & Useful Commands

By default, PalPanel listens only on `127.0.0.1:8080`. For LAN access, pass `--listen 0.0.0.0:8080` at install time or set `PALPANEL_LISTEN_ADDR=0.0.0.0:8080` in `config\palpanel.env` (Windows) / `/etc/palpanel/palpanel.env` (Linux), then allow port `8080` only on your private subnet. **Do not expose plain HTTP port `8080` directly to the public internet without HTTPS.**

Common Linux commands:

```bash
sudo palpanelctl status          # Check service status
sudo palpanelctl logs -f         # Follow logs
sudo palpanelctl restart         # Restart services
sudo palpanelctl setup-docker    # Install Docker and configure mirrors
sudo palpanelctl self-update     # Update panel (use --rollback to revert)
```

## Build From Source

Requires Go `1.25+`, Node.js `22`, .NET 9 SDK, and Rust/Cargo (plus MinGW-w64 on Windows for `sav-cli`):

```bash
git clone --recurse-submodules https://github.com/uitok/palworld-panel.git
cd palworld-panel
```

```bash
(cd backend && go test -p=1 ./...)
(cd sav-cli && CGO_ENABLED=1 go test -p=1 ./...)
(cd tools/palworld-uid-remap && cargo test --locked)
(cd palcalc-bridge && dotnet build -c Release)
(cd frontend && npm ci && npm run check && npm run test:e2e)
```

API contract: [`docs/openapi.yaml`](docs/openapi.yaml).

## License

Licensed under [GPL-3.0-or-later](LICENSE). Bundled PalCalc v1.17.6 remains MIT-licensed; see [`THIRD_PARTY_LICENSES.txt`](THIRD_PARTY_LICENSES.txt) for other third-party components and assets.
