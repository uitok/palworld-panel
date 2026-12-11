# PalPanel

<p align="center">
  <img src="frontend/public/brand/palpanel-lockup.svg" width="360" alt="PalPanel">
</p>

<p align="center">
  <a href="README.md">简体中文</a> · <a href="README.en.md">English</a> · <b>日本語</b>
</p>

<p align="center">
  <a href="https://github.com/uitok/palworld-panel/releases"><img alt="GitHub Release" src="https://img.shields.io/github/v/release/uitok/palworld-panel?display_name=tag&sort=semver"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-GPL--3.0--or--later-356a9a"></a>
  <img alt="Windows amd64" src="https://img.shields.io/badge/Windows-amd64-607d9b">
  <img alt="Linux amd64" src="https://img.shields.io/badge/Linux-amd64-b06f52">
</p>

パルワールド（Palworld）専用サーバー向けのセルフホスト管理パネルです。Windows ネイティブと Linux（Docker + Wine）の両方に対応し、起動・設定・アップデート・バックアップ・Mod 管理・セーブ移行・リアルタイムマップ・配合計算をブラウザだけでまとめて扱えます。

## スクリーンショット

![ダッシュボード](docs/images/dashboard-new.png)

<p align="center">
  <img src="docs/images/save-sources-new.png" width="49%" alt="セーブデータ管理">
  <img src="docs/images/breeding-lab-new.png" width="49%" alt="配合ラボ">
</p>

<p align="center">
  <img src="docs/images/live-map-new.png" width="49%" alt="リアルタイムマップ">
  <img src="docs/images/backups-webdav-new.png" width="49%" alt="バックアップと WebDAV">
</p>

## インストール・更新・アンインストール

### Linux（amd64）

```bash
# 最新リリースをインストール
curl -fsSL https://raw.githubusercontent.com/uitok/palworld-panel/main/install.sh | sudo bash

# LAN / サーバーIPで待ち受け（0.0.0.0:8080）＋ Docker 未導入なら自動インストール
curl -fsSL https://raw.githubusercontent.com/uitok/palworld-panel/main/install.sh | sudo bash -s -- --listen 0.0.0.0:8080 --install-docker

# 上書きアップデート（設定・DB・セーブデータはそのまま保持）
curl -fsSL https://raw.githubusercontent.com/uitok/palworld-panel/main/install.sh | sudo bash -s -- --update

# アンインストール（/etc/palpanel と /var/lib/palpanel はデフォルトで保持。完全削除は --purge を追加）
curl -fsSL https://raw.githubusercontent.com/uitok/palworld-panel/main/install.sh | sudo bash -s -- --uninstall
```

パネル導入後に Docker を追加セットアップしたい場合は、いつでも `sudo palpanelctl setup-docker` を実行できます。

### Windows（amd64）

PowerShell で実行します（`D:\` があれば `D:\PalPanel`、なければ `C:\PalPanel` に配置し、SHA-256 検証を行います）：

```powershell
# インストール
irm https://raw.githubusercontent.com/uitok/palworld-panel/main/install.ps1 | iex

# 上書きアップデート（config・data・ゲームサーバー/セーブを保持）
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/uitok/palworld-panel/main/install.ps1))) -Update

# アンインストール（設定とセーブはデフォルトで保持。完全削除は -Purge を追加）
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/uitok/palworld-panel/main/install.ps1))) -Uninstall
```

[Releases](https://github.com/uitok/palworld-panel/releases) から ZIP を手動ダウンロードし、書き込み可能なフォルダへ展開して `PalPanel.exe` を直接起動することもできます。現在 Windows バイナリは未署名のため、SmartScreen の警告が表示される場合があります。

## 主な機能

- **サーバー管理**：Windows ネイティブと Linux（Docker + Wine）に対応。起動・停止、ルーム名/パスワードやポート設定、`IP:ポート` のコピー、負荷・ログ確認に加え、定期バックアップや新ビルド検出時の自動更新ができます。
- **Steam QR ログインと Mod 管理**：Steam モバイルアプリの QR スキャンで Workshop Mod を導入可能（従来のパスワードログインも利用可）。Mod の設定ファイルも元のコメントを保ったままブラウザで編集・バックアップ復元できます。
- **セーブ導入と移行**：ローカルや旧サーバーのセーブをそのまま配備可能。`SteamID64` からプレイヤー UID を自動で付け替え、事前バックアップ付きで安全に移行できます。
- **マップ・配布・配合計算**：マップ上でプレイヤーと拠点を確認・テレポート・エリア編集できるほか、パネルからのアイテム・パル配布（一括配布・ギフトセット対応）や目標パル別の配合ルート計算に対応。
- **プロキシとバックアップ**：HTTP / HTTPS / SOCKS5 の共通プロキシ設定、ローカルバックアップと WebDAV 連携、中国語・英語 UI 切り替えに対応。

## アクセスとよく使うコマンド

初期状態では `127.0.0.1:8080` のみで待ち受けます。LAN 内から接続する場合はインストール時に `--listen 0.0.0.0:8080` を指定するか、`config\palpanel.env`（Windows）/ `/etc/palpanel/palpanel.env`（Linux）の `PALPANEL_LISTEN_ADDR=0.0.0.0:8080` を変更して再起動し、ファイアウォールでプライベートネットワークのみ `8080` 番を許可してください。**HTTPS なしの 8080 番ポートを直接インターネットへ公開しないでください。**

Linux での主な管理コマンド：

```bash
sudo palpanelctl status          # サービス状態を確認
sudo palpanelctl logs -f         # ログをリアルタイム表示
sudo palpanelctl restart         # パネルを再起動
sudo palpanelctl setup-docker    # Docker 導入とミラー設定
sudo palpanelctl self-update     # パネルを更新（--rollback でロールバック）
```

## ソースからビルド

Go `1.25+`、Node.js `22`、.NET 9 SDK、Rust/Cargo が必要です（Windows で `sav-cli` をビルドする場合は MinGW-w64 も必要）：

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

API 仕様は [`docs/openapi.yaml`](docs/openapi.yaml) を参照してください。

## ライセンス

[GPL-3.0-or-later](LICENSE) ライセンスで公開されています。同梱の PalCalc v1.17.6 は MIT ライセンス、その他のサードパーティ製コンポーネントと素材については [`THIRD_PARTY_LICENSES.txt`](THIRD_PARTY_LICENSES.txt) を参照してください。
