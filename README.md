# PalPanel

<p align="center">
  <img src="frontend/public/brand/palpanel-lockup.svg" width="360" alt="PalPanel">
</p>

<p align="center">
  <b>简体中文</b> · <a href="README.en.md">English</a> · <a href="README.ja.md">日本語</a>
</p>

<p align="center">
  <a href="https://github.com/uitok/palworld-panel/releases"><img alt="GitHub Release" src="https://img.shields.io/github/v/release/uitok/palworld-panel?display_name=tag&sort=semver"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-GPL--3.0--or--later-356a9a"></a>
  <img alt="Windows amd64" src="https://img.shields.io/badge/Windows-amd64-607d9b">
  <img alt="Linux amd64" src="https://img.shields.io/badge/Linux-amd64-b06f52">
</p>

一个自托管的《幻兽帕鲁》专用服务器管理面板，支持 Windows 原生与 Linux（Docker + Wine）部署。把开服、配置、更新、备份、Mod、存档迁移、实时地图和配种计算收进同一个网页里，尽量少折腾命令行。

## 界面预览

![服务器总览](docs/images/dashboard-new.png)

<p align="center">
  <img src="docs/images/save-sources-new.png" width="49%" alt="存档中心">
  <img src="docs/images/breeding-lab-new.png" width="49%" alt="配种实验室">
</p>

<p align="center">
  <img src="docs/images/live-map-new.png" width="49%" alt="实时地图">
  <img src="docs/images/backups-webdav-new.png" width="49%" alt="备份与 WebDAV">
</p>

## 快速安装、更新与卸载

### Linux（amd64）

一键安装最新正式版（国内网络优先用加速地址，如遇不通直接换下面的 GitHub 直链）：

```bash
# 安装面板（如需同时自动装 Docker 并配置国内镜像加速，末尾加上 -s -- --install-docker）
curl -fsSL https://ghfast.top/https://raw.githubusercontent.com/uitok/palworld-panel/main/install.sh | sudo bash

# 局域网 / 云服务器外网访问（监听 0.0.0.0:8080）+ 自动装 Docker：
curl -fsSL https://ghfast.top/https://raw.githubusercontent.com/uitok/palworld-panel/main/install.sh | sudo bash -s -- --listen 0.0.0.0:8080 --install-docker

# GitHub 官方直链：
curl -fsSL https://raw.githubusercontent.com/uitok/palworld-panel/main/install.sh | sudo bash
```

一键更新与卸载：

```bash
# 原地更新到最新版（保留配置、数据库和游戏存档）
curl -fsSL https://ghfast.top/https://raw.githubusercontent.com/uitok/palworld-panel/main/install.sh | sudo bash -s -- --update

# 卸载面板（默认保留 /etc/palpanel 和 /var/lib/palpanel 中的存档与配置；彻底清除加 --purge）
curl -fsSL https://ghfast.top/https://raw.githubusercontent.com/uitok/palworld-panel/main/install.sh | sudo bash -s -- --uninstall
```

装完后如果宿主机还没装 Docker，也可以随时单独补装：

```bash
sudo palpanelctl setup-docker
```

### Windows（amd64）

在 PowerShell 中运行一键脚本（默认安装到 `D:\PalPanel`，没有 D 盘时落到 `C:\PalPanel`，支持 SHA-256 校验）：

```powershell
# 一键安装（国内网络失败会自动尝试镜像回退）
irm https://raw.githubusercontent.com/uitok/palworld-panel/main/install.ps1 | iex

# 一键原地更新（保留 config、data 与游戏服务端/存档）
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/uitok/palworld-panel/main/install.ps1))) -Update

# 一键卸载（默认保留配置与存档，彻底删除加 -Purge）
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/uitok/palworld-panel/main/install.ps1))) -Uninstall
```

也可以直接去 [Releases](https://github.com/uitok/palworld-panel/releases) 手动下载 ZIP 解压到固定目录运行 `PalPanel.exe`。由于暂未购买代码签名证书，Windows SmartScreen 可能会提示未知发布者。

## 主要功能

- **开服与日常维护**：支持 Windows 原生和 Linux（Docker + Wine），网页里直接开关服、改房间名/密码和端口、复制进服 `IP:端口`、看负载与日志；支持定时备份、定时安全重启，以及检测到游戏有新版时自动更新。
- **Steam 扫码与 Mod 管理**：支持手机 Steam 扫码登录下载创意工坊 Mod（也保留账密方式）；常见 Mod 配置文件可直接在网页里改，保存时保留原有注释，改错了能一键恢复备份。
- **存档导入与迁移**：支持把单机或旧服存档直接导入部署到服务器；自动根据 `SteamID64` 计算并迁移玩家 UID，换服、空服导入或新号占坑都能直接处理，操作前会自动备份。
- **实时地图、发放与配种**：地图实时看玩家和基地位置，支持传送和区域编辑；支持在面板里管理物品和帕鲁发放（兼容批量发放与常用礼包）；内置配种计算，按目标帕鲁和词条规划配种路线。
- **代理与备份**：统一配置全局网络代理（HTTP / HTTPS / SOCKS5），支持本地备份恢复与 WebDAV 自动备份；界面支持中英文切换。

## 访问与常用命令

面板默认仅监听 `127.0.0.1:8080`。如需局域网访问，安装时传 `--listen 0.0.0.0:8080`，或修改配置文件（Windows 为安装目录下的 `config\palpanel.env`，Linux 为 `/etc/palpanel/palpanel.env`）中的 `PALPANEL_LISTEN_ADDR=0.0.0.0:8080` 后重启，并在防火墙仅对内网放行 `8080` 端口。**请勿将未配置 HTTPS 的端口直接暴露到公网。**

Linux 常用维护命令：

```bash
sudo palpanelctl status          # 查看服务状态
sudo palpanelctl logs -f         # 实时查看日志
sudo palpanelctl restart         # 重启面板
sudo palpanelctl setup-docker    # 补装 Docker 并配置国内镜像加速
sudo palpanelctl self-update     # 更新面板（失败可用 --rollback 回滚）
```

## 从源码构建

需要 Go `1.25+`、Node.js `22`、.NET 9 SDK 与 Rust/Cargo（Windows 构建 `sav-cli` 另需 MinGW-w64）：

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

接口契约见 [`docs/openapi.yaml`](docs/openapi.yaml)。

## 交流与反馈

<p align="center">
  <img src="docs/images/2.jpg" width="320" style="max-width: 100%; height: auto;" alt="PalPanel 交流群二维码">
</p>

提 Issue 时请附上 PalPanel 版本、操作系统、运行方式与复现步骤，贴日志前先删掉密码、Token 与公网地址。

## 许可证

本项目基于 [GPL-3.0-or-later](LICENSE) 开源；内置 PalCalc v1.17.6 遵循 MIT 许可证，其余第三方依赖与素材许可见 [`THIRD_PARTY_LICENSES.txt`](THIRD_PARTY_LICENSES.txt)。
