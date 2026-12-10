# PalPanel v1.5.0-dev.1（开发预发布版）

本次 `dev` 预发布版本完整集成了 M1～M4 架构演进、安全加固与核心体验升级，同时提供 Windows amd64、Linux amd64、源码包、`sav-cli` 源码包以及双平台 SPDX SBOM 清单。

## 核心更新内容

- **统一地图系统（LiveMap + PalZones 双向融合）**：重构为共享 Leaflet `CRS.Simple` 精确坐标投影引擎（正反投影误差 <1px），支持鼠标悬停实时双坐标展示与一键复制、在线玩家轨迹、公会高亮、Canvas 高密度点聚合、GM 快捷传送/私聊联动，以及 `LiveMap` 与 `PalZones` 区域多边形双向叠加、Undo/Redo 与冲突高亮。
- **GM 批量发放、物品礼包与安全中心升级**：支持面向多名指定玩家或“全服在线玩家”批量发放物品、帕鲁与经验/科技点（按玩家独立幂等键与逐人回执汇总）；支持 SQLite 物品礼包预设 CRUD 与历史重发；补齐世界坐标召唤、UUID 精准清基地与废弃基地扫描、参数免重启热调、IP 封禁、实时公会治理、结构化 + JSON Diff 双模式安全配置编辑、离线归档上传与 REST Token 吊销。
- **面板一键自更新与游戏服务端按需自动同步**：
  - 新增 `palpanelctl self-update [--version|--mirror|--rollback]` 与面板「系统设置 -> 系统更新」卡片，支持 GitHub / 国内镜像检测、SHA-256 强校验、探活失败自动回滚。
  - 计划任务新增 **`检测到新版自动更新（smart_update）`**，定时比对 Steam 最新 Build ID，仅在发现新版本时自动广播预告、保存存档并停服同步最新游戏服务端。
- **全站中英双语 i18n 与无障碍弹窗**：完成全站 92 个模块、1,522 对中英双语词条覆盖与切换持久化；全站破坏性操作统一采用无障碍 `Dialog` / `ConfirmDialog` / `PromptDialog`。
- **安全与内核性能硬化**：
  - Steam Workshop 凭据静态加密升级为 `v2` 纯密文（Windows 原生用户态 **DPAPI**，Linux `0600` 本机密钥文件 **AES-256-GCM**，旧版 `v1` 明文自动平滑迁移）；
  - Sidecar（`sav-cli` / `palcalc-bridge`）内部鉴权、RBAC 精细化收紧与 AstrBot 防重放；
  - 后端 SSE 实时事件总线（替代高频轮询）、SQLite WAL 读写分离、`sav-cli` 惰性解析与 Rust UID 迁移内存峰值大幅降低（-73%）；
  - 新增 `PalSync` 与 `资源互通` 专用模组配置文件发现适配器，并预埋多实例 `instance_id` 字段与运行服/历史快照视图防误操作守卫。

## 兼容与升级说明

- 本版本为 `dev` 渠道预发布版（GitHub Pre-release），兼容 Palworld `1.x` 服务端体系，单实例数据库与旧版凭据文件均支持平滑自动迁移。
- 安装、升级与回滚步骤见 [README.md](../README.md) 与 [linux-validation.md](linux-validation.md)。
