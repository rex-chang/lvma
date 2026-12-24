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

## 阶段 3：Mac 本地栏（2026-12-24）

- [x] `hostList/homeDirs`（Rust `std::fs`）；左栏「Mac 本地」Downloads/Desktop 列表（读取 ~/Downloads 成功；开发宿主从终端启动不弹 TCC 弹窗）。
- [ ] TCC 拒绝路径实测：未能触发（开发宿主已获授权）；代码里对 `Operation not permitted` 给出「完全磁盘访问权限」指引。`nsh` 的 `Picker.pickFiles` 返回文件字节不是路径，做不了目录浏览，未做选择器降级。

## 阶段 4：操作与传输（2026-12-24 完成，写入仅虚拟设备验证）

- [x] `⌘C` 复制到对面（Mac→设备=上传，设备→Mac=下载，设备↔设备=设备内复制）、`⌘⌥V` 移动（设备↔设备；本机↔设备给出说明）、F5/F6 兼容。
- [x] `⌘⇧N`/F7 新建、F2/⇧⏎ 重命名、`⌘⌫`/F8 删除（内联确认）、`⌘K` 快速移动。
- [x] 传输条 + 队列抽屉（展开/收起、每项取消、全部取消）；`TransferProgress/TransferFinished` 驱动。
- [x] 冲突条（保留两者/覆盖/跳过/本次都这样）→ `resolve_conflict`（虚拟设备实测“保留两者”）。

## 阶段 5：状态与诊断（2026-12-24 完成）

- [x] 状态面板：等待设备、正在连接、被别的程序占用、ptpcamerad 占用、没在文件传输模式、设备不在了、连接中断、传输中/冲突条；四种连接失败用 `LVMA_E2E_CONNECT_FAULT` 逐一实测截图。
- [x] 诊断抽屉：结论、设备/占用者/守护进程摘要、原始 JSON、复制、导出到 `~/Downloads`（实测导出）。
- [x] 事件泵收尾：断开清空设备栏条目并显示原因；`SessionChanged Ready` 后刷新存储与两栏。

## 阶段 6：拖入与收尾（2026-12-24）

- [x] Finder 拖入（`onFileDrop`）→ 活动栏当前目录上传（虚拟设备实测上传成功）；`onDragEnter/Leave` 做高亮遮罩（未单独验证外部拖入的悬停事件）。
- [x] 主题/强调色持久化（`nsh` Storage，跨启动保留）。
- [x] 调试入口收窄：`LVMA_E2E_VIRTUAL` 与 `LVMA_E2E_CONNECT_FAULT` 只在 `cfg!(debug_assertions)` 生效，产品构建忽略。
- [x] 验证与工件：`e2e/README.md` 写复现命令与截图清单。
- [x] 真机 BOOX 只读验收：真实设备上 1024×640 挂载、双栏列目录、主题切换、筛选、键盘选择/进入/返回（`App.test.tsx` macOS 目标 + `stage2-macos-*.png`）；未写设备。

## 验证命令

```sh
export NSH_HOME=$PWD/.trellis/tasks/12-24-lvma-ui/.nsh-home
N=.trellis/tasks/12-24-lvma-mtp-app/spike/work/nsh/bin/nsh
(cd crates/lvma-app && "$N" check && "$N" test)
cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings
cargo test -p lvma-engine --test e2e
```
