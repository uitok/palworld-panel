# PalPanel 开发进度与后续开发计划

> 更新时间：2026-12-10  
> 基线预发布：`v1.5.0-dev.1`（`dev` @ `1ca3fb6`，3/3 GitHub Actions CI 全绿）  
> 当前开发分支：`fix/v1.5.0-dev.2`（`HEAD` @ `da34389`，含 2 处待提交的跨路集成修复）

---

## 一、当前开发进度总览

### 1. 已发布基线（`v1.5.0-dev.1` — 100% 完成）
- **M1～M4 全部纯代码里程碑已合入 `dev` 并发布预发布包**（含 Linux/Windows 产物、SPDX SBOM 与 `SHA256SUMS`）：
  - 全站中英文双语 i18n（`zh-CN` / `en-US`）、统一 Leaflet 实时地图系统、GM 批量发放与 SQLite 礼包模板、后端/UI 一键自更新、多实例架构 RFC；
  - 定时智能检测更新（`smart_update`）、Steam 创意工坊凭据静态加密（Windows DPAPI / Linux `0600` AES-256-GCM）、`PalSync` 与 `资源互通` 特化配置发现。

### 2. 当前迭代（`v1.5.0-dev.2` — 编码与集成完成 95%，仅差覆盖率补齐与 CI 收官）
5 路并行 Codex（W1 `max`、W2 `high`、W3 `high`、W4 `medium`、W5 `xhigh`）已**全部完成编码、零冲突合并至 `fix/v1.5.0-dev.2`**，并完成 2 处跨路集成修复：

| 序号 | 修复/优化项 | 负责通道与提交 | 状态 |
| :---: | :--- | :--- | :---: |
| 1 | **折叠侧边栏图标重叠与底部裁切修复** + Playwright 几何边界断言 | W4 (`dec13fc`) | 已合入并通过 E2E |
| 2 | **系统设置“测试代理”就地绿/红反馈** +“保存并测试”+ Windows 跳过 Docker 误测 | W3 (`3f14ab6`) | 已合入并通过单测 |
| 3 | **开服向导移除冗余“兼容范围 1.x / 待运行确认”**（保留实际警告展示） | W3 (`3f14ab6`) | 已合入并通过单测 |
| 4 | **开服向导“启动参数”直设房间名 `ServerName` 与进服密码 `ServerPassword`** | W3 (`3f14ab6`) | 已合入并通过单测 |
| 5 | **存档索引按 `worldDir` 哈希隔离缓存** + 后台重建主动推送 `save.index` SSE + 温和同步态 | W2 (`950cf90`) | 已合入并通过单测 |
| 6 | **总览页 `Dashboard` 进服直连 `IP:端口` 卡片**（优先公网配置、回退面板主机 + HTTP 兜底复制） | W4 (`dec13fc`) | 已合入并通过单测 |
| 7 | **智能存档导入部署与 SteamID 自动重算迁移**（支持 0 映射上服、全新空服初始化、多源 SteamID 汇聚与批量粘贴、跨源假冲突解除、两阶段无损归档腾退置换解决 Lv.1 占坑） | W1 (`cfe9daf` + `da34389`) | 已合入并通过单测 |
| 8 | **Linux 缺失 Docker 一行闭环安装**（`sudo palpanelctl setup-docker` / `install.sh --install-docker`、国内网络默认测速写入精选 Registry 加速源、国产云 `ID_LIKE` + RPM 源 `sed` 修复 + 代理透传、自动重启 `palpanel.service`、首屏自动加载与 HTTP 复制兜底） | W5 (`f9ff64c`) | 已合入并通过单测 |

#### 本地验证门禁现状（`fix/v1.5.0-dev.2`）
- **前端全量门禁**：`check:i18n`（1568 词条零缺漏）、`check:api-types`、`oxlint`（0 警告 0 错误）、`tsc + vite build`、**Vitest 58/58 文件（275/275 测试）**、**Playwright 20/20 E2E** 全部通过。
- **后端单测与覆盖率**：
  - 跨路集成修复已完成（`manager_config.go` 改用 `atomicfile.WriteFile(..., 0o600)` 避免 Windows 递归 ACL 锁死同目录 `GameUserSettings.ini`；`SaveIndexStatusBar.tsx` 改为仅在 `enabled && stale` 时按需挂载 `useEventStream`）；
  - `internal/api` 覆盖率 **`65.2%`**（门禁 ≥60%）、`internal/saveindex` **`80.0%`**；
  - **唯一待补项**：`internal/server` 覆盖率当前 **`55.6%`**（低于 CI `check-go-coverage.sh` 要求的 `60%`，差 `4.4%`），需补齐 `docker_install.go` / `docker_mirrors.go` / `manager_config.go` 纯逻辑单测至 `>=62%`。

---

## 二、后续开发计划

### 阶段 1：`v1.5.0-dev.2` 收官验收与发包（下一步立即执行）
1. **清理与提交集成补丁**：删除残留临时覆盖率文件 `backend/$prof`，提交 `backend/internal/server/manager_config.go` 与 `frontend/src/components/ui/SaveIndexStatusBar.tsx` 两处跨路集成修复；
2. **补齐 `internal/server` 覆盖率（`55.6% → ≥62%`）**：针对 `docker_install.go`（`dockerInstallManualCommand`、`applyOSRelease`、`dockerDetectPermissionDenied`、`HostCapabilities`/`DockerInstallPlan` 离线分支）、`docker_mirrors.go`（`dockerMirrorSupport`、`DockerMirrorPlan`）与 `manager_config.go`（`SetStartupConfig`、`StartupRoom`、`ValidateStartup`）补齐表驱动单测；
3. **CI 全量门禁与发包**：推送 `fix/v1.5.0-dev.2` 触发 GitHub Actions，验证 **Linux（含 `-race`、覆盖率、`shellcheck`、Linux 安装/升级冒烟、Playwright）+ Windows（MSYS2 原生包 + 离线 E2E）+ Vulnerability** 3/3 全绿 → 合并至 `dev` → 按需打标发布 `v1.5.0-dev.2`。

---

### 阶段 2：`v1.5.0-dev.3` 三大核心体验升级（3 路正交并行）

| 并行通道 | 推荐推理等级 | 核心目标与交付范围 |
| :--- | :---: | :--- |
| **D1：全局单入口出站代理简化** | `medium` / `high` | • `NetworkProxyPanel.tsx` 默认收拢为**单卡片“全局出站网络代理”**（1 个总开关 + 1 个支持 `http`/`https`/`socks5` 及账密的地址框 + 1 个“保存并一键全链路体检”按钮），保存时自动同步到所有出站场景；<br>• 底部折叠保留“高级：按用途单独指定代理”，底层 API 100% 向后兼容。 |
| **D2：集成 SteamRE `DepotDownloader` 真·扫码登录与双通道下载** | `xhigh` | • 解除 `backend/internal/api/workshop_auth.go` 对云服务器远程浏览器的 `127.0.0.1` `403` 硬拦截，改为已认证管理员（`security:write`）远程可用；<br>• 固定官方 SteamRE `DepotDownloader` 版本（`linux-x64` / `linux-arm64` / `windows-x64`），首次启用扫码时经面板代理按需下载并做 **SHA256 强校验**（同时支持管理员手动离线放入 `tools/`）；<br>• 复用现有 `networkproxy.StartBridge` 为 `DepotDownloader` 注入本机 HTTP CONNECT 隧道，**原生穿透 HTTP/SOCKS5/带认证代理**（Linux 无需再起 Wine Docker 容器，Windows 无需改系统注册表）；<br>• 前端 `WorkshopAuthModal.tsx` 默认展示本地渲染的 SVG 二维码扫码流（旁侧保留传统 `SteamCMD` 账密登录兜底），扫码授权后优先走 `DepotDownloader` 高速拉取创意工坊 Mod。 |
| **D3：三层渐进式通用 Mod 配置兼容引擎** | `xhigh` | • **第 1 层（全量自动发现）**：扫描所有已装 Mod 目录（Workshop / UE4SS / PalSchema）中的 `.json` / `.jsonc` / `.ini` / `.cfg` / `.toml` / `.yaml` / `config*.lua`，明确区分“可配置 / 模板待初始化 / 纯 `.pak` 无外部配置”；<br>• **第 2 层（无损保注释双模编辑）**：原生支持带 `//`、`/* */` 注释与尾逗号的 **`JSONC`** 与安全键值 `config.lua`，自动抓取紧邻注释作为表单提示；可视化表单保存采用 **Span 定点无损回写**，100% 保留作者原始注释、顺序与新版未识别字段；复杂脚本自动切源码编辑器并带 `Revision` 乐观锁与备份回滚；<br>• **第 3 层（特化 Schema 叠加）**：保留现有 9 个精品特化 Adapter（PalDefender / UE4SS / PalZones / 滑翔帕鲁依赖检查等）作为增强元数据层叠加其上。 |

---

### 阶段 3：`v1.5.0` RC / GA 实机回归与正式版转正
1. **Linux 实机验证**：空白国内云主机实测 `sudo palpanelctl setup-docker`（国内源自动切换 + `daemon.json` 镜像加速 + `palpanel.service` 重启热生效）、SteamRE 扫码下载 Mod 与一键开服；
2. **Windows 原生实机验证**：实测代理一键体检、SteamRE 扫码下载、房间名/密码配置与总览页 `IP:端口` 直连；
3. **存档迁移实机验证**：实测单机/旧服存档一键导入空服、多源 SteamID 自动勾选重算、Lv.1 空壳占坑两阶段无损归档腾退置换；
4. **发布转正**：回归问题清零后，将 `dev` 合并至 `main` 并发布正式版 `v1.5.0`。

---

## 三、本地开发与工程约定
- **D 盘隔离原则**：后续所有新开 Git Worktree（如 `D:\worktrees\palpanel-...`）、Codex 工作目录，以及 `TEMP` / `TMP` / `GOCACHE` 等构建测试临时目录，**全部统一放至 D 盘**，不再占用 C 盘空间；
- **子模块安全红线**：`third_party/palcalc` 保持本地状态不变，严禁误提交或覆盖。
