# 实施计划：驴马（lvma）Split Graphite 界面

## 前置

- NSH 工具链：`.trellis/tasks/12-24-lvma-mtp-app/spike/work/nsh/bin/nsh`（v0.11.0，S4 已核对 sha256）；`export NSH_HOME=$PWD/.trellis/tasks/12-24-lvma-ui/.nsh-home`（加进任务的 .gitignore，不写 `~/.nsh`）。
- 代理：下载不通时 `https_proxy=http://127.0.0.1:7890`。

## 阶段 1：工程骨架（风险最高先验证）

- [ ] `nsh init` 建 `crates/lvma-app`（TSX + nshm 混合模板），改名为 lvma-app；nshm 依赖 `lvma-engine`（path）与 `nsh-core 0.11.0`。
- [ ] nshm 持有 `Engine`，导出 `devices/rescan/connect/storages/list/diagnose` 与 `nextEvents`；验证 nshm async 任务能否 await 引擎事件通道（不行改轮询）。
- [ ] 1024×640 空窗口 + 顶栏 + 状态行出来。

## 阶段 2：浏览（2026-12-24 完成）

- [x] `theme.ts` 令牌与根样式；深/浅 + 4 强调色切换（`nsh test --target macos` 验证 bg #1c1d21ff → #f5f6f8ff）。
- [x] 存储卷 Tab（容量微条）、目录 Tab（根目录文件夹，带后台计数）、表头、虚拟化列表、排序、隐藏项、筛选（⌘F；Esc 清空并归还焦点）。
- [x] 单栏/TC 双栏（`⌘\`，实测宽 1024 / 496）、中缝动作桥、Tab 切栏、活动栏焦点线。
- [x] 选择（单击/⌘/⇧）、↑↓、⏎ 进入、⌘↑ 上级（macOS 目标实测：选择、进入、返回、Esc 正常）。
- [x] 本机栏（Mac 本地 Downloads/Desktop/Documents）在阶段 2 已随 `hostList/homeDirs` 落地；TCC 拒绝路径未实测，留阶段 3。
- [x] 传输条/冲突条/基本操作（复制移动、新建、重命名、删除、快速移动、诊断抽屉）已接引擎命令与事件；写入类操作只在虚拟设备上验证，真机未写。

## 阶段 3：Mac 本地栏

- [x] `hostList/homeDirs`（Rust `std::fs`）；左栏「Mac 本地」Downloads/Desktop 列表（已实现，读取 ~/Downloads 成功）。
- [ ] 首次访问的 TCC 弹窗实测并记录；拒绝时降级到 `nsh` 文件选择面板。

## 阶段 4：操作与传输

- [ ] ⌘C 复制到对面（四种来源/目标组合）、⌘⌥V 移动到对面（两步路径的确认文案）、F5/F6 兼容。
- [ ] ⌘⇧N/F7 新建、F2/⇧⏎ 重命名、⌘⌫/F8 删除（内联确认）、⌘K 快速移动。
- [ ] 传输条 + 队列抽屉 + 取消；`TransferProgress/TransferFinished` 驱动。
- [ ] 冲突条（保留两者/覆盖/跳过/本次都这样）→ `resolve_conflict`。

## 阶段 5：状态与诊断

- [ ] 8 个状态面板（文案按规范第 4 节；守护进程只给重试连接）。
- [ ] 诊断抽屉（JSON、复制、导出文件到 `~/Downloads`）。
- [ ] 事件泵收尾：断开清空两栏、重连恢复。

## 阶段 6：拖入与收尾

- [ ] Finder 拖入（`onFileDrop`）→ 活动栏当前目录上传；全区高亮提示。
- [ ] 主题/强调色持久化（Rust 侧应用数据目录）。
- [ ] 去掉调试入口（`LVMA_E2E_VIRTUAL` 仅在测试构建或隐藏开关下生效；交付说明写清）。
- [ ] 验证与工件：构建日志、`nsh test`、真窗口截图（深/浅、单栏/双栏、传输、冲突、至少 3 个异常状态）、复现命令写 `e2e/README.md`。
- [ ] 真机 BOOX 只读验收（需用户插线），截图与日志写 `e2e/`。

## 验证命令

```sh
export NSH_HOME=$PWD/.trellis/tasks/12-24-lvma-ui/.nsh-home
N=.trellis/tasks/12-24-lvma-mtp-app/spike/work/nsh/bin/nsh
(cd crates/lvma-app && "$N" check && "$N" test)
cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings
cargo test -p lvma-engine --test e2e
```
