# 实施计划：骡子（lvma）Split Graphite 界面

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

## 阶段 7：窗口内拖拽（2026-12-24 完成）

- [x] 文件行：`dragValue`（当前选区或单行 `{ paneIndex, names }`）+ `dragPreview`（主题化 `DragChip`）。
- [x] 落点：另一栏空白处（`DropTarget { paneIndex }` → 当前目录）、文件夹行（`handle` 或本机 `path`）、设备/本机目录 Tab；`onDragOver` 记 `dropTarget` 信号，`onDragLeave` 清除，`onDrop` 取 `{ value }`。整栏高亮用 `accentSoft` 背景 + 顶部「松手放到 …」提示条（`drop-hint-<n>`），文件夹行/目录 Tab 高亮用 `rowSel` + `accent`。
- [x] 语义（`state.ts dropItems`）：Mac→设备上传、设备→Mac 下载、设备→设备（跨栏与同栏）移动到目标目录；拖到当前所在目录本身不做事；同机栏之间提示用 Finder；冲突策略沿用 `"ask"`；复用现有 `api.upload/download/move`，不新增引擎接口。
- [x] 根视图 `onDragEnter/Leave` 只对 `value == null`（外部文件拖入）显示上传遮罩，窗口内拖拽不再误触发。
- [x] 目录 Tab 随根目录刷新（新建/删除/移动/上传后重建 `dirTabs`，`refreshDirTabs`）。
- [x] 传输完成竞态：小文件可能在返回 `id` 前就传完，`orphanReports` 暂存先到的完成报告，`registerTransfer` 时补提示；`showToast` 用序号避免同文案旧定时器提前清掉新 toast。
- [x] 传输完成后刷新所有栏（设备→Mac 下载立刻出现在本机栏）。
- [x] 测试钩子：虚拟模式下 `LVMA_E2E_HOST_DIR` 覆盖 `home_dirs()`，本机栏指向受控目录（仅调试构建）。
- [x] `Virtual.test.tsx`（macOS 目标，虚拟设备，独立 `LVMA_E2E_DATA` + `LVMA_E2E_HOST_DIR`）：行到另一栏（上传/下载）、同栏到文件夹行（移动）、到另一栏目录 Tab（移动）、同栏到当前目录不做事、本机栏内拖拽提示 Finder；`dragAndHold` 在 macOS 目标不支持，记录并继续。
- [x] `DragHover.test.tsx`（无头运行，`dragAndHold`）：文件夹行、目录 Tab、整栏悬停高亮与「松手放到 …」提示（`viewStyle` / `drop-hint-1` 断言）。
- [x] 真机 macOS 悬停截图（虚拟设备 dev 宿主 + 真实鼠标事件 `CGEvent`）：`e2e/drag-hover-folder-row.png`、`drag-hover-dir-tab.png`、`drag-hover-pane.png`。

### 阶段 7 验证命令

```sh
HOST=$(mktemp -d); printf 'a\n' > "$HOST/a.txt"; printf 'b\n' > "$HOST/b.txt"; DATA=$(mktemp -d)
LVMA_E2E_VIRTUAL=1 LVMA_E2E_DATA=$DATA LVMA_E2E_HOST_DIR=$HOST "$N" test --target macos Virtual.test.tsx
LVMA_E2E_VIRTUAL=1 LVMA_E2E_DATA=$DATA LVMA_E2E_HOST_DIR=$HOST "$N" test DragHover.test.tsx
rm -rf "$HOST" "$DATA"
```

## 阶段 8：应用图标与 release 打包（2026-12-24）

- [x] 图标资产（用户提供）：`design-demos/icons/lvma.icns`、`lvma-icon-1024.png`、`lvma.iconset/`（16–512@2x）。来源 `design-demos/icons/icon-dir-*.jpg` 三方向。
- [x] `crates/lvma-app/nsh.json` 增加 `"icon": "../../design-demos/icons/lvma-icon-1024.png"`；`nsh check` 通过。
- [x] `nsh package --target macos --out .nsh/out-release` 重建（含拖拽与语言切换代码），产出未签名 `.nsh/out-release/骡子.app`；`Contents/Resources/AppIcon.icns`（1,707,325 B，`CFBundleIconFile=AppIcon`）。
- [x] 启动打包后的 `.app`（`Contents/MacOS/App`）并带 `LVMA_E2E_VIRTUAL=1` 运行：release 构建忽略调试变量（未注册虚拟设备），连上真实 BOOX（`UsbExclusiveOwner = pid …, App`），1024×640 界面与最新功能一致；截图 `e2e/stage10-release-app.png`，退出后已恢复受监督 dev 宿主。
- [x] 安装位置：已用 `ditto` 装到 `/Applications/骡子.app`（23 MB，含 `AppIcon.icns`），`open` 启动验证并登记监督服务 `lvma-installed`。
- [ ] 正式分发前签名（ad hoc `--sign -` 或 Developer ID）待定；当前包未签名。

## 阶段 9：交互收尾——菜单、持久化、冲突/队列/快捷移动自动化（2026-12-24）

- [x] 原生应用菜单：`src/menu.ts` `installMenu()`（`Menu.setApplicationMenu`），`App.tsx` 用 `effect` 随语言重建。菜单：应用（about/hide/hideOthers/showAll/quit）、文件（新建文件夹 ⌘⇧N、快速移动 ⌘K、诊断 ⌘D、关闭）、编辑（undo/redo/cut/copy/paste/selectAll）、显示（切换深浅色 ⌘⇧T、显示隐藏项 ⌘.、切换语言、单双栏、全屏）、窗口（minimize/zoom/全屏）。
- [x] 菜单实测（System Events）：菜单栏 `Apple, 骡子, 文件, 编辑, 显示, 窗口`；点 显示→切换语言 后变 `Apple, 骡子, File, Edit, View, Window`；再点 Switch language 恢复中文。
- [x] 显示偏好持久化：Storage `lvma.showHidden`、`lvma.sort`（`{key,asc}`）；`loadViewPrefs()` 在 `init()` 最先读回（两栏初始排序列），`toggleHidden`/`toggleSort` 写入。
- [x] 引擎修正：传输卡在冲突询问时也能取消——`Core::ask_conflict` 接收所属传输的 cancel 标志（`ConflictGate::with_cancel`），每 25ms 轮询，发现取消即移除询问、发 `ConflictResolved(Skip)` 并按跳过收尾；`UploadRun/DownloadRun::finish` 先 `should_stop()`，结果标为 `Cancelled`。`lvma-app` 的 `cancelAllTransfers` 与 `applyFinished(Cancelled)` 清掉挂起冲突条。修复「全部取消后传输永远准备中、冲突条不消失」。
- [x] 新增测试夹具 `e2e-conflict.txt`；`Virtual.test.tsx`（macOS 目标、虚拟设备、独立 `LVMA_E2E_DATA` + `LVMA_E2E_HOST_DIR`）：冲突覆盖（仍只 1 行、无 `(2)`）、冲突跳过（toast「跳过 1 项」）、冲突挂起时展开队列抽屉（`传输队列 · 1 项` / `全部取消`）→ 全部取消（toast「已取消，跳过 1 项」、冲突条消失）、⌘K 快速移动到 `boox / Download`、隐藏项与按大小排序写入 Storage、Storage 种子启动读回。
- [x] 工件：`e2e/stage12-queue-panel.png`（队列抽屉 + 冲突条）。
- 验证命令（全部在最后一次改动后跑过）：
  ```sh
  cd crates/lvma-app
  export NSH_HOME=$PWD/../../.trellis/tasks/12-24-lvma-ui/.nsh-home
  N=../../.trellis/tasks/12-24-lvma-mtp-app/spike/work/nsh/bin/nsh
  "$N" check                                   # ✓
  "$N" test App.test.tsx                       # 4/4
  D=$(mktemp -d); H=$(mktemp -d)
  printf 'A\n' > "$H/a.txt"; printf 'B\n' > "$H/b.txt"
  LVMA_E2E_VIRTUAL=1 LVMA_E2E_DATA=$D LVMA_E2E_HOST_DIR=$H "$N" test --target macos Virtual.test.tsx   # 5/5
  LVMA_E2E_VIRTUAL=1 LVMA_E2E_DATA=$D LVMA_E2E_HOST_DIR=$H "$N" test DragHover.test.tsx                # 1/1
  rm -rf "$D" "$H"
  cd ../.. && cargo fmt --check && cargo clippy -p lvma-engine --all-targets && cargo test -p lvma-engine --test e2e   # ✓
  ```
- release 重打包并覆盖 `/Applications/骡子.app`，启动后 `UsbExclusiveOwner = pid …, App`，真实 BOOX 已连接；菜单可用。
- 仍未做：外部 Finder 拖入悬停、分发签名、旧阶段复选框与 PRD 验收归档（真机写入在阶段 10 完成）。

## 阶段 10：真机写入验收（2026-12-24，用户授权）

- 用户授权后暂停 `/Applications/骡子.app`（释放 `MTP@0`），仅通过 `lvma-engine` 公开 API 在 BOOX `boox` 存储根目录新建 `/lvma-spike/` 并写一个 1 MiB 文件；不动守护进程；结束删掉整个 `/lvma-spike/` 并比对根目录快照。
- 工具：`crates/lvma-engine/examples/real-device-write.rs`（必须显式 `LVMA_DEVICE_SERIAL`；`lvma-spike` 已存在则拒绝；失败也清理；结束时快照比对）。运行：
  ```sh
  LVMA_DEVICE_SERIAL=<DEVICE_SERIAL> cargo run -p lvma-engine --example real-device-write
  ```
- 结果：`RESULT: PASS`、`exit=0`。新建 328 ms；上传 1 MiB 含 `verify` 读回校验 185 ms；列目录 9 ms；下载逐字节一致 37 ms；建 `inside` 并移入（`MoveRoute::SameStorage`）92 ms；重命名 13 ms；清理后根目录 20 项与快照一致、`/lvma-spike` 不存在。日志 `spike/s3-engine-real.log`，S3 报告已补该节。
- 备注：验证的是 app 共用的引擎路径，不是真机窗口 UI 驱动；`ptpcamerad` 前后 `not running` / `runs = 1`。验收后重启 `/Applications/骡子.app`（服务 `lvma-installed`），`UsbExclusiveOwner = pid …, App`。

## 阶段 11：标题栏融合与顶栏刷新按钮（2026-12-25）

- 原因：浅色模式下系统标题栏由 AppKit 按系统外观绘制，应用内容按主题令牌绘制，两者底色不同，接缝明显；这是原生标题栏与内容分层，不是 Web 渲染的问题。
- 修复：`Window` 使用 `titleBar={{ style: "hidden", height: 40 }}`，顶栏改由 `nsh/base` 的 `TitleBar` 绘制（同一行放窗口标题、系统红黄绿按钮安全区、应用控件），背景与顶栏同为 `chrome` 令牌，深/浅两套主题都与内容连成一体；保留 `title="骡子"`，拖动标题栏与双击行为由 `TitleBar` 提供。
- 刷新按钮：顶栏「刷新 / Refresh」（`id:refresh`）调用 `state.ts` 的 `refreshActivePane()`；复用现有 `loadPane` 重新列当前聚焦栏目录，设备栏同时 `refreshStorages()`，设备根目录时再 `refreshDirTabs()`；不改引擎接口、不新增快捷键。
- 验证：`nsh check`；`nsh test --target macos Virtual.test.tsx` 6/6（新增「顶栏：标题栏融合、刷新当前栏与中英文布局」：顶栏 1024×40、中文/英文文案、诊断按钮右边缘不超出 1024、聚焦设备栏选中一行后刷新仍保留选区与原目录、浅/深色与英文截图 `e2e/stage13-titlebar-{light,dark,en}.png`）；`nsh test App.test.tsx` 布局宽度仍为双栏 496 / 单栏 1024；release 重打包并覆盖 `/Applications/骡子.app`，真实 BOOX 重新连接。
