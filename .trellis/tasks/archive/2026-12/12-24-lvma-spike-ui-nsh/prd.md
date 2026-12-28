# 骡子（lvma）：spike Native Shell 界面能力探针

## Goal

用一次性探针回答一个问题：Native Shell 能否支撑骡子首版界面需要的 6 条必须能力。同时量出开发体验的数字，供父任务决定界面框架（NSH 或 Tauri）。

## Background

- 父任务：`.trellis/tasks/12-24-lvma-mtp-app`。必须项、测量项和决策门在父任务 `design.md` 第 4 节的 S4。
- 调研结论：父任务 `research/2026-12-24-tech-scan.md`。
- Native Shell 当前版本 v0.11.0（2026-12-23）。

## Requirements

- **隔离安装**：`nsh` 只装到父任务的 `spike/` 目录，不写 `~/.nsh`、`~/.local/bin`；安装前先读 `install.sh` 确认 `NSH_INSTALL_DIR` 和 `NSH_HOME` 的作用。
- **探针应用**：`nsh init --template mixed`，nshm 依赖 mtp-rs 并启用 virtual-device，目录数据来自“设备”。
- **6 条必须项**：
  1. NSH 的构建链能编译并运行一个依赖引擎的 nshm。
  2. 1024×640 窗口里用小尺寸无样式控件排出紧凑布局。
  3. 5000 行的虚拟化列表滚动流畅，数据来自设备目录。
  4. 用 pan 手势在两个区域之间完成内部拖拽。
  5. Finder 拖入文件后开始上传。
  6. Rust 返回的图片字节能显示成缩略图；按类型显示文件图标。
- **测量项**：键盘导航、`nsh test` 无头运行、首次编译时间、Rust 改动后的重启时间、包体积、空闲内存。

## Acceptance Criteria

- [x] 6 条必须项逐条有截图或日志证据，标明成立、不成立或有绕行办法。（真实 macOS 目标上全部成立。）
- [x] 测量项都有数字。
- [x] `spike/S4-report.md` 给出“NSH 或 Tauri”的结论和理由。（结论：NSH。）
- [x] 安装前后对比：`~/.nsh`、`~/.local/bin/nsh` 没有被创建或修改。（`nsh` 自己写了 `~/Library/Caches/nsh`，已删除；见报告“隔离与清理”。）

报告和证据在父任务的 `spike/` 目录：`S4-report.md`、两张截图、`work/logs/`。

## Constraints

- 探针界面只验证能力，不是界面设计；布局、交互、视觉不照搬 OpenMTP 或 SwiftMTP，也不作为骡子界面的依据。
- 不改全局环境；下载慢或不通时用 `http://127.0.0.1:7890` 代理，只对当前命令生效。
- 探针是可丢弃代码，不进产品仓库的源码目录。

## Out of Scope

- 骡子的界面设计。
- 产品代码、引擎实现。
