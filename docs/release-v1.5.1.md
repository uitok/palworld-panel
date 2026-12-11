# PalPanel v1.5.1

本次为 Windows 发行包目录结构优化补丁版本，无破坏性变更。

## 更新内容

- **Windows 主目录精简为单入口**：将原先平铺在根目录的 4 个内部程序（`palpanel-server.exe`、`sav-cli.exe`、`palcalc-bridge.exe`、`palworld-uid-remap.exe`）统一移入 `bin\` 子目录，解压后的主目录只保留唯一一个主程序 **`PalPanel.exe`**，双击即可自动拉起全部服务并打开面板。
- **旧版原地升级自动整理**：从 `v1.5.0` 及更早版本原地升级时，自动迁移并清理根目录遗留的旧版内部 `.exe`，配置文件、数据库与游戏存档完整保留。
