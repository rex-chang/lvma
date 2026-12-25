# 驴马（lvma）Split Graphite 桌面界面实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 基于 Native Shell（v0.11.0）与已有 `crates/lvma-engine`，实现定稿的 **Split Graphite** macOS 桌面应用（表上双层小 Tab、单栏/TC 左右双栏一键切换、图标化原生工具栏、macOS 菜单栏、右键上下文菜单、列表/图标网格视图、快速预览、批量重命名、同名冲突与活体传输队列、异常诊断与 `lvma.icns` 图标打包）。

**Architecture:**
- `apps/lvma/` 为 Native Shell 混合应用（TSX 界面 + Rust `nshm` 桥接模块 `apps/lvma/ext/lvma-native`）。
- `apps/lvma/ext/lvma-native` 封装已有 `crates/lvma-engine`（MTP 会话、目录、传输、跨存储移动、冲突询问、缩略图、诊断）以及 Mac 本地目录浏览/打开/批改名能力，对外通过 `#[native_module("lvma-native")]` 暴露纯数据对象与事件轮询/订阅接口。
- `apps/lvma/src/` 按职责拆分为主题与状态 store、图标化顶栏与菜单、双层小 Tab（存储卷 + 目录）、虚拟化列表/图标网格面板、TC 中缝动作桥与功能条、冲突与传输队列条、快速预览 / `⌘K` 速移 / `⌘⇧R` 批量重命名 / `⌘D` 诊断抽屉。

**Tech Stack:** Rust 2024 (`lvma-engine`, `nsh-core 0.11.0`, `tokio`, `serde_json`), TypeScript / TSX (`nsh` v0.11.0, `nsh/base`, `nsh/desktop`), macOS AppKit target (`nsh check`, `nsh test`, `nsh test --target macos`, `nsh package --target macos`).

## Global Constraints

- **目标平台**：仅 macOS，默认窗口 `1024 × 640`（最小 `880 × 540`），非全屏下全部核心功能完整可用。
- **Rust 工作区 lint 铁律**：严禁 `unwrap()`、`expect()`、`panic!()`、`todo!()`、`unimplemented!()`、`dbg!()`、`println!()`、`eprintln!()`（与根目录 `Cargo.toml` 一致）。
- **Native Shell v0.11.0 实测约束（S4 报告）**：
  - 不使用 macOS 目标不支持的 `pointerEvents` 与 `numberOfLines` prop；长文件名截断由 TS 工具函数或固定宽度容器处理。
  - 所有文件系统读写（含 Mac 本地栏目录、临时预览下载、诊断 JSON 导出）全部放在 Rust `lvma-native` 侧，界面层不直接调用 `fs`。
- **测试隔离（PRD N2）**：自动化端到端测试仅使用虚拟设备（`LVMA_TEST_VIRTUAL=1`）与临时目录，绝不禁用/杀死本机 `ptpcamerad`，绝不写入用户 `~/` 真实文件。
- **命名约束（PRD C3）**：代码、目录、crate 与应用标识统一使用 `lvma`；中文界面名统一为「驴马」。
- **视觉规范源**：严格对齐 `design-demos/lvma-ui-spec.md`、`design-demos/lvma-split-graphite-hifi.html`（v4）及 `design-demos/icons/lvma.icns`。

---

## File Structure

```text
apps/lvma/
├── nsh.json                              # Native Shell 应用清单（含 lvma-native 依赖与 macOS 图标配置）
├── tsconfig.json                         # TypeScript 编译配置
├── App.tsx                               # 根窗口入口（1024×640 Window、快捷键分发、根布局）
├── App.test.tsx                          # 端到端测试（虚拟设备：浏览、双栏、传输、冲突、批改名、诊断）
├── assets/
│   └── lvma.icns                         # 从 design-demos/icons/lvma.icns 复制的正式 macOS 图标
├── src/
│   ├── theme.ts                          # Dark/Light Graphite + 4 种强调色 Design Tokens
│   ├── format.ts                         # 字节大小、时间、文件类型分类、安全截断与纯 SVG 图标 URI
│   ├── rename.ts                         # 批量重命名纯函数（查找替换、前后缀、序列化编号、冲突检测）
│   ├── store.ts                          # 全局 signal 状态（设备、存储、左右栏状态、传输、冲突、主题）
│   ├── components/
│   │   ├── Topbar.tsx                    # 42px 图标化原生工具栏（设备胶囊、单/双栏、列表/网格、操作图标、搜索、诊断）
│   │   ├── PaneHeader.tsx                # 表上双层小 Tab（存储卷 Tab 含容量微条 + 目录 Tab 含固定/计数）
│   │   ├── FilePane.tsx                  # 单栏文件区（虚拟化 List 视图 + 图标 Grid 视图 + 右键菜单触发）
│   │   ├── TcBridge.tsx                  # TC 双栏 32px 中缝动作桥（→ ← ⇄）与 28px 功能键条（F5–F8）
│   │   ├── TransferDock.tsx              # 贴底同名冲突内联条 + 可展开活体传输队列条
│   │   ├── StateOverlay.tsx              # 5 种异常/空状态面板（ptpcamerad/占用/未开传输/断开/无设备）
│   │   ├── QuickLookModal.tsx            # 空格快速预览（缩略图/元数据/系统默认应用打开）
│   │   ├── QuickMoveModal.tsx            # ⌘K 快速移动命令面板
│   │   ├── BatchRenameModal.tsx          # ⌘⇧R 批量重命名（三模式 + 实时对照预览 + 冲突拦截）
│   │   ├── ContextMenu.tsx               # 原生风格右键上下文菜单与「更多 ⋯」下拉菜单
│   │   └── DiagnosticsModal.tsx          # ⌘D 诊断快照抽屉（复制/导出 JSON）
│   └── menus.ts                          # macOS 系统菜单栏定义（驴马/文件/编辑/显示/传输/设备）
└── ext/lvma-native/
    ├── Cargo.toml                        # 依赖 lvma-engine（path = "../../../../crates/lvma-engine"）与 nsh-core 0.11.0
    └── src/
        ├── lib.rs                        # #[native_module("lvma-native")] 入口与状态管理
        ├── bridge.rs                     # MTP 命令映射（设备、存储、列表、增删改名移动、传输、冲突、缩略图、诊断）
        ├── local_fs.rs                   # Mac 本地栏目录列举、新建、改名、删除、调用系统打开/Finder 定位
        └── virtual_fixture.rs            # 仅在 LVMA_TEST_VIRTUAL=1 时启用的虚拟设备夹具（供 nsh test）
```

---

### Task 1: 搭建 `apps/lvma` Native Shell 工程骨架与 `lvma-native` 桥接模块

**Files:**
- Create: `apps/lvma/nsh.json`
- Create: `apps/lvma/tsconfig.json`
- Create: `apps/lvma/assets/lvma.icns` (copy from `design-demos/icons/lvma.icns`)
- Create: `apps/lvma/ext/lvma-native/Cargo.toml`
- Create: `apps/lvma/ext/lvma-native/src/lib.rs`
- Create: `apps/lvma/ext/lvma-native/src/local_fs.rs`
- Create: `apps/lvma/ext/lvma-native/src/bridge.rs`
- Create: `apps/lvma/ext/lvma-native/src/virtual_fixture.rs`

**Interfaces:**
- Consumes: `crates/lvma-engine` (`Engine`, `DeviceInfo`, `StorageInfo`, `Entry`, `Event`, `TransferOptions`, `ConflictChoice`, `Diagnostics`)
- Produces: `lvma-native` JS 模块导出 `LvmaBridge`（`boot`, `listDevices`, `connect`, `listDeviceDir`, `listLocalDir`, `createFolder`, `renameObject`, `batchRename`, `deleteObjects`, `moveObjects`, `copyObjects`, `uploadPaths`, `downloadObjects`, `cancelTransfer`, `resolveConflict`, `pollEvents`, `thumbnail`, `openWithSystem`, `revealInFinder`, `diagnose`, `exportDiagnostics`）

- [ ] **Step 1: 创建应用清单、图标资源与 Rust crate 配置**

在 `apps/lvma/nsh.json` 写入：
```json
{
  "name": "lvma",
  "id": "com.lvma.app",
  "version": "0.1.0",
  "build": 1,
  "icon": "assets/lvma.icns",
  "dependencies": {
    "lvma-native": {
      "path": "ext/lvma-native"
    }
  }
}
```
在 `apps/lvma/tsconfig.json` 写入：
```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "nsh",
    "strict": true
  }
}
```
复制图标：`mkdir -p apps/lvma/assets && cp design-demos/icons/lvma.icns apps/lvma/assets/lvma.icns`。

在 `apps/lvma/ext/lvma-native/Cargo.toml` 写入：
```toml
[package]
name = "lvma-native"
version = "0.1.0"
edition = "2024"
publish = false

[dependencies]
lvma-engine = { path = "../../../../crates/lvma-engine" }
nsh-core = "=0.11.0"
serde = { version = "1", features = ["derive"] }
serde_json = "1"
base64 = "0.22"
```

- [ ] **Step 2: 编写 `local_fs.rs`（Mac 本地栏只读/读写与系统打开，全部返回 `Result<T, String>`，零 `unwrap`）**

实现：
- `list_local_dir(path: &str, include_hidden: bool) -> Result<Vec<FileEntryView>, String>`（支持 `~` 展开为 `HOME`，文件夹优先按名称排序）
- `create_local_folder(parent: &str, name: &str) -> Result<(), String>`
- `rename_local(path: &str, new_name: &str) -> Result<(), String>`
- `delete_local(paths: &[String]) -> Result<usize, String>`
- `open_path_in_system(path: &str) -> Result<(), String>`（调用 macOS `/usr/bin/open`）
- `reveal_in_finder(path: &str) -> Result<(), String>`（调用 macOS `/usr/bin/open -R`）

- [ ] **Step 3: 编写 `bridge.rs` 与 `lib.rs` 封装 `lvma-engine` 单例与事件队列**

- 在 `lib.rs` 用 `OnceLock<Arc<BridgeRuntime>>` 持有一个 `lvma_engine::Engine` 与一个有界事件队列（后台任务从 `engine.subscribe()` 接收 `Event`，转为 `#[derive(JsObject)] EventView` 存入 `Mutex<VecDeque<EventView>>`，TS 侧定时或按操作 `pollEvents()` 批量拉取）。
- `virtual_fixture.rs`：检测环境变量 `LVMA_TEST_VIRTUAL=1` 时使用测试虚拟设备，确保 `nsh test` 零硬件依赖且不碰本机 `ptpcamerad`。
- `batch_rename`：接收 `(is_local, storage_id, pairs: Vec<RenamePair>)`，先校验全量无重名冲突再顺序执行，返回成功/失败计数与错误摘要。

- [ ] **Step 4: 用 `nsh check` 验证 Rust `nshm` 与 TS 声明生成**

Run:
```sh
NSH=.trellis/tasks/12-24-lvma-mtp-app/spike/work/nsh/bin/nsh
NSH_HOME=.trellis/tasks/12-24-lvma-mtp-app/spike/work/nsh-home
(cd apps/lvma && NSH_HOME="$PWD/../../$NSH_HOME" "../../$NSH" check)
```
Expected: `✓ Built the Rust crate lvma-native` 且无 TypeScript 报错。

- [ ] **Step 5: Commit**

```bash
git add apps/lvma/nsh.json apps/lvma/tsconfig.json apps/lvma/assets/lvma.icns apps/lvma/ext/lvma-native
git commit -m "feat(ui): scaffold Native Shell app and lvma-native bridge"
```

---

### Task 2: 主题 Design Tokens、格式化工具与批量重命名纯逻辑

**Files:**
- Create: `apps/lvma/src/theme.ts`
- Create: `apps/lvma/src/format.ts`
- Create: `apps/lvma/src/rename.ts`
- Create: `apps/lvma/src/store.ts`

**Interfaces:**
- Produces:
  - `getTheme(mode: "dark" | "light", accent: AccentKey): ThemeTokens`
  - `formatBytes(bytes: number): string`, `formatDate(ts?: DeviceTimestampView): string`, `iconUriFor(kind: FileKind, color: string): string`, `truncateMiddle(text: string, maxChars: number): string`
  - `computeBatchRename(items: FileEntryView[], rule: RenameRule): RenamePreviewRow[]`
  - `store`（全部响应式 signals 与动作函数）

- [ ] **Step 1: 编写 `theme.ts` 与 `format.ts`**

- `theme.ts` 完整实现 `lvma-ui-spec.md` 第 2 节全部 Dark/Light Graphite 与 4 种强调色（`sky` / `emerald` / `amber` / `graphite`）Token。
- `format.ts` 实现 `1.5px` 统一线宽 SVG 图标 Data URI 工厂（folder / epub / pdf / mobi / image / doc / 工具栏全部图标）以及 `truncateMiddle`（规避 NSH macOS 不支持 `numberOfLines` 的问题）。

- [ ] **Step 2: 编写 `rename.ts`（批量重命名纯逻辑）**

支持 3 种模式：
1. `replace`：在扩展名之前查找并替换文本；
2. `affix`：在扩展名之前添加前缀/后缀；
3. `sequence`：`template + pad(start + index, padWidth) + ext`。
同时计算重复新名冲突（`isConflict: boolean`）与变更计数。

- [ ] **Step 3: 编写 `store.ts`（单栏/TC双栏状态与事件循环）**

管理：
- `layoutMode`（`"single" | "dual"`）、`viewMode`（`"list" | "grid"`）、`activeSide`（`"left" | "right"`）
- `leftPane` / `rightPane` 各自独立的 `{ source: "mac" | number, path, pinnedTabs, entries, selectedNames, sortKey, sortAsc }`
- `sessionState`（`ready | daemon | occupied | mode | gone | empty`）、`activeTransfer`、`transferQueue`、`pendingConflict`
- 定时 `pollEvents()` 同步 `lvma-engine` 发来的进度、冲突、热插拔与目录变更事件。

- [ ] **Step 4: 验证类型检查通过**

Run: `(cd apps/lvma && ../../.trellis/tasks/12-24-lvma-mtp-app/spike/work/nsh/bin/nsh check)`
Expected: 0 TypeScript errors。

- [ ] **Step 5: Commit**

```bash
git add apps/lvma/src/theme.ts apps/lvma/src/format.ts apps/lvma/src/rename.ts apps/lvma/src/store.ts
git commit -m "feat(ui): add Split Graphite tokens, rename engine, and reactive store"
```

---

### Task 3: 核心主工作区（图标化顶栏 + 表上双层小 Tab + 列表/图标双视图 + TC 双栏）

**Files:**
- Create: `apps/lvma/src/components/Topbar.tsx`
- Create: `apps/lvma/src/components/PaneHeader.tsx`
- Create: `apps/lvma/src/components/FilePane.tsx`
- Create: `apps/lvma/src/components/TcBridge.tsx`
- Create: `apps/lvma/App.tsx`

**Interfaces:**
- Consumes: `store.ts`, `theme.ts`, `format.ts`, `LvmaBridge`
- Produces: 可在 `1024×640` 下完整运行的单栏/TC双栏、列表/图标网格主界面

- [ ] **Step 1: 实现 `Topbar.tsx`（42px 图标化原生工具栏）**

严格避免文字铺陈：设备状态胶囊 `[● ONYX Leaf3 ▾]` + 分隔线 + `单栏/双栏` 图标分段 + `列表/图标` 图标分段 + `预览 / 新建 / 速移 / 删除 / 更多 ⋯` 图标按钮组 + 紧凑搜索框 + `诊断` 波形图标。

- [ ] **Step 2: 实现 `PaneHeader.tsx`（表上两层紧凑小 Tab）**

- 第一层（32px）：`Mac` + 设备全部存储（如 `内置 余 6.6G`、`boox 余 104.7G`），每个设备存储 Tab 底部渲染 `2px` 容量微条（>70% 切琥珀警示色）。
- 第二层（29px）：当前存储的常用/固定目录小 Tab（含条目计数）+ 返回上级按钮。

- [ ] **Step 3: 实现 `FilePane.tsx`（虚拟化列表 + 图标网格 + 拖放接入）**

- 列表视图使用 Native Shell `<List>` 虚拟化渲染（26px 行高，支持 5000+ 条目流畅滚动，AC2），支持点列头排序、点击/⌘多选/⇧连选、双击进入文件夹或打开预览、右键唤起上下文菜单。
- 图标网格视图按每行自适应列数渲染带格式色标（EPUB/PDF/MOBI）或缩略图的文件卡片。
- 绑定 `onFileDrop` 承接 Finder 拖入文件/文件夹直接上传到当前栏目录（AC11）。

- [ ] **Step 4: 实现 `TcBridge.tsx` 与 `App.tsx` 根装配**

- 双栏模式下在左右两栏之间渲染 32px 中缝动作桥（`→`、`←`、`⇄`）与贴底 28px TC 功能键条（`F5 复制`、`F6 移动`、`F7 新建`、`F8 删除`）。
- 顶部 `2px` 强调色聚焦线标示活动栏；全局键盘分发支持 `⌘\`、`⌘1`/`⌘2`、`Tab`、`F5`–`F8`、`Space`、`⌘K`、`⌘⇧R`、`⌘⇧N`、`⌘⌫`、`⌘D`、`⌘.`、`⌘F`、`Esc`。

- [ ] **Step 5: 验证编译与启动检查**

Run: `(cd apps/lvma && ../../.trellis/tasks/12-24-lvma-mtp-app/spike/work/nsh/bin/nsh check)`
Expected: `✓` 全部通过。

- [ ] **Step 6: Commit**

```bash
git add apps/lvma/src/components/Topbar.tsx apps/lvma/src/components/PaneHeader.tsx apps/lvma/src/components/FilePane.tsx apps/lvma/src/components/TcBridge.tsx apps/lvma/App.tsx
git commit -m "feat(ui): implement icon toolbar, dual-tier tabs, list/grid views, and TC dual-pane"
```

---

### Task 4: 传输与冲突底栏、异常恢复面板、菜单栏与全部交互浮层

**Files:**
- Create: `apps/lvma/src/components/TransferDock.tsx`
- Create: `apps/lvma/src/components/StateOverlay.tsx`
- Create: `apps/lvma/src/components/ContextMenu.tsx`
- Create: `apps/lvma/src/components/QuickLookModal.tsx`
- Create: `apps/lvma/src/components/QuickMoveModal.tsx`
- Create: `apps/lvma/src/components/BatchRenameModal.tsx`
- Create: `apps/lvma/src/components/DiagnosticsModal.tsx`
- Create: `apps/lvma/src/menus.ts`
- Modify: `apps/lvma/App.tsx`

**Interfaces:**
- Consumes: `store.ts`, `rename.ts`, `LvmaBridge`
- Produces: 完整的交互闭环（传输队列、冲突就地决策、异常恢复、Quick Look、⌘K 速移、⌘⇧R 批改名、⌘D 诊断、macOS 菜单栏与右键菜单）

- [ ] **Step 1: 实现 `TransferDock.tsx` 与 `StateOverlay.tsx`**

- `TransferDock.tsx`：传输时贴底展示 36px 活体进度条（当前文件名、进度、速度、取消、可展开队列抽屉）；收到 `Event::ConflictRaised` 时在上方原地展开琥珀色冲突条（保留两者 / 覆盖 / 跳过 + 「本次都这样」）。
- `StateOverlay.tsx`：覆盖 `NoDevice`、`DaemonHoldsDevice`、`OccupiedByApp`、`NotFileTransferMode`、`Disconnected` 五种状态与对应一步恢复动作。

- [ ] **Step 2: 实现 `QuickLookModal.tsx`、`QuickMoveModal.tsx`、`BatchRenameModal.tsx`、`DiagnosticsModal.tsx`**

- `QuickLookModal.tsx`：图片调 `LvmaBridge.thumbnail()` 渲染缩略图；文档展示元数据并支持「用系统应用打开」或「F5 复制到对面」。
- `QuickMoveModal.tsx`：`⌘K` 呼出，输入过滤存储与目录列表，回车执行同卷/跨卷移动。
- `BatchRenameModal.tsx`：`⌘⇧R` 呼出，三标签页（查找替换 / 添加前后缀 / 序列化编号）+ 实时 `原名 → 新名` 预览与冲突拦截 + 调用 `LvmaBridge.batchRename()`。
- `DiagnosticsModal.tsx`：`⌘D` 呼出，显示 `LvmaBridge.diagnose()` 格式化 JSON，支持一键复制与导出文件。

- [ ] **Step 3: 实现 `ContextMenu.tsx` 与 `menus.ts` 并接入 `App.tsx`**

- `menus.ts` 注册原生 macOS 顶栏菜单（`驴马` / `文件` / `编辑` / `显示` / `传输` / `设备`），与 `lvma-ui-spec.md` 第 7 节完全一致。
- `ContextMenu.tsx` 实现右键菜单（区分 Mac 本地侧与设备侧、文件项与空白处）以及顶栏 `更多 ⋯` 下拉菜单。

- [ ] **Step 4: 验证构建通过**

Run: `(cd apps/lvma && ../../.trellis/tasks/12-24-lvma-mtp-app/spike/work/nsh/bin/nsh check)`
Expected: 0 errors。

- [ ] **Step 5: Commit**

```bash
git add apps/lvma/src/components apps/lvma/src/menus.ts apps/lvma/App.tsx
git commit -m "feat(ui): add transfer dock, conflict bar, modals, menus, and batch rename"
```

---

### Task 5: 端到端自动化验证（虚拟设备）与 macOS `.app` 打包验证

**Files:**
- Create: `apps/lvma/App.test.tsx`

**Interfaces:**
- Consumes: `apps/lvma/App.tsx` + `LVMA_TEST_VIRTUAL=1`

- [ ] **Step 1: 编写 `apps/lvma/App.test.tsx` 端到端测试**

覆盖关键验收路径（全部基于虚拟设备与临时目录，不碰真实系统服务）：
1. 窗口 `1024×640` 启动后自动发现虚拟设备及 2 个存储并显示容量；
2. 切换单栏 / TC 双栏、列表 / 图标视图无报错；
3. 打开含 1000+ 条目目录首屏快速渲染且滚动正常；
4. TC 双栏 `F5` 复制与同名冲突处理（保留两者 / 覆盖 / 跳过）各自产生正确结果；
5. `⌘⇧R` 批量重命名实时预览并成功改名；
6. Finder `dropFiles` 拖入文件触发上传；
7. `⌘D` 诊断快照包含设备型号、存储容量与守护进程状态。

- [ ] **Step 2: 运行无头测试与真实 macOS 窗口测试**

Run:
```sh
NSH="$PWD/.trellis/tasks/12-24-lvma-mtp-app/spike/work/nsh/bin/nsh"
NSH_HOME="$PWD/.trellis/tasks/12-24-lvma-mtp-app/spike/work/nsh-home"
(cd apps/lvma && LVMA_TEST_VIRTUAL=1 NSH_HOME="$NSH_HOME" "$NSH" test)
(cd apps/lvma && LVMA_TEST_VIRTUAL=1 NSH_HOME="$NSH_HOME" "$NSH" test --target macos)
```
Expected: 全部测试 PASS，且本机 `ptpcamerad` 状态未被修改。

- [ ] **Step 3: 打包 macOS `.app` 并核验 `lvma.icns` 生效**

Run:
```sh
(cd apps/lvma && NSH_HOME="$NSH_HOME" "$NSH" package --target macos)
```
Expected: 生成 `lvma.app`，包内包含 `lvma.icns` 且可正常启动。

- [ ] **Step 4: Commit**

```bash
git add apps/lvma/App.test.tsx
git commit -m "test(ui): add virtual-device e2e tests and verify macOS package"
```
