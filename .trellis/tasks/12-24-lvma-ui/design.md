# 设计：驴马（lvma）Split Graphite 界面（Native Shell）

## 1. 结构

```
crates/lvma-app/
  nsh.json / nsh.lock          NSH 工程（原样，不改）
  App.tsx                      界面入口：窗口 + 壳 + 事件循环
  src/
    state.ts                   全局状态（signal）与动作
    bridge.ts                  nshm 导出函数的类型包装
    views/
      Topbar.tsx               顶栏：胶囊、单栏/双栏、操作、筛选、诊断
      Pane.tsx                 一栏：存储卷 Tab、目录 Tab、表头、虚拟化列表
      Bridge.tsx               中缝动作桥
      FnBar.tsx                TC 功能条（⌘C/⌘⌥V/⌘⇧N/⌘⌫）
      Transfer.tsx             冲突条、传输条、可展开队列
      States.tsx               8 个状态面板
      Diagnostics.tsx          诊断抽屉
      QuickMove.tsx            ⌘K 面板
    theme.ts                   深浅色 + 4 强调色 token（规范第 2 节）
  ext/lvma-native/
    Cargo.toml                 nsh-core 0.11.0 + lvma-engine（path）
    src/lib.rs                 #[native_module("lvma-native")] 导出引擎命令与事件泵
```

一层界面（TSX）只做呈现与输入；所有设备、传输、系统状态经 nshm 的导出函数进入 `lvma-engine`。

## 2. 引擎与界面的桥（nshm 导出）

`ext/lvma-native` 用 `OnceLock<Engine>` 持有 `Engine::new()`（产品）或按环境变量 `LVMA_E2E_VIRTUAL=1` 用 `Engine::with_devices(假探针, 虚拟设备列表)` 启动测试模式（虚拟设备由 mtp-rs `virtual-device` 注册，数据目录为临时目录，不碰真实设备）。

导出（全部 async，返回 JsObject，失败返回错误文本，界面按错误码映射文案）：

| 导出 | 对应引擎 |
|------|----------|
| `devices()`, `rescan()` | `list_devices` / `rescan_devices` |
| `connect(key)`, `disconnect(key)` | `connect` / `disconnect` |
| `storages(key)` | `storages` |
| `list(key, folder, includeHidden)`, `thumbnail`, `readRange` | `list` / `thumbnail` / `read_range` |
| `createFolder`, `rename`, `delete` | 同名命令 |
| `moveObjects`, `copyObjects` | `move_objects` / `copy_objects` |
| `upload`, `download`, `cancel` | 同名命令 |
| `resolveConflict(requestId, choice, applyAll)` | `resolve_conflict` |
| `diagnose()` | `diagnose().to_json()` |
| `hostList(path)` | NSH 侧 `std::fs::read_dir`（Mac 本地栏）；首次访问触发 TCC |
| `homeDirs()` | `~/Downloads`, `~/Desktop` 等路径探测 |

事件：`nextEvents(max)` —— nshm 内 `EventReceiver` 放在 `Mutex<Option<...>>`；async fn 里 `recv().await` 取一条后 `try_recv()` 批量取最多 `max` 条返回。TSX 启动后循环 `while (running) { const batch = await nextEvents(64); batch.forEach(apply); }`。
待验证风险：nshm 的 async 任务能否直接 await tokio 的 mpsc（它是执行器无关的 Future，应当可以）；若不行，兜底改成 `pollEvents()` + 50 ms 轮询。第一步骨架里先做最小验证。

## 3. 状态与数据流

- `signal`：`devices`、每栏 `PaneState { volume, path, entries, selection, sort }`、`transfers`、`conflict`、`diagnostic`、`session`（Ready/Disconnected/…）、`layout`、主题。
- 栏内选择按 `ObjectRef` 记（句柄只在会话内有效）；会话断开时清空两栏并切到断开状态面板。
- `DirectoryChanged { key, storage_id }` → 活动栏在该存储时重列；`StoragesChanged` → 重取 `storages()` 更新容量微条；`TransferProgress` → 只更新 `transfers`；`ConflictRaised` → 置冲突条；`TransferFinished` → 从队列移除 + 刷新两栏。
- 操作结果按 `Failure.kind` 映射到规范里的文案与状态面板（`OccupiedByApp{holder}`、`DaemonHoldsDevice`、`NotFileTransferMode`、`Disconnected`）。

## 4. 布局与主题

- 尺寸按规范第 1、3 节：顶栏 40、卷 Tab 32、目录 Tab 29、行 26–27、功能条 28、传输条 36、状态行 24；双栏 496 + 32 + 496。
- 颜色实现为 TS 常量表（`theme.ts`），`dark`/`light` 两套 + `accent` 四色，通过根 View 的 style 变量式对象下发；主题与强调色存 NSH 应用数据目录（Rust 侧读写，因 JS 无文件权限）。
- 长文件名截断：不依赖 `numberOfLines`。按列宽用字符宽度估算（中文 1em、ASCII 0.55em）截断加 `…`；表头列宽与规范一致。
- 列表用 `List` 虚拟化（S4 验证 5000 行流畅）。

## 5. 关键流程

- **复制到对面**（⌘C/F5）：来源栏有选区 → 目标 = 对面栏当前目录。来源 Mac：`upload(localPaths, target)`；来源设备：目标 Mac → `download(objects, targetPath)`；目标设备 → `copy_objects(key, objects, target, policy)`（策略取当前冲突策略；默认 Ask，由 `ConflictRaised` 的 `resolve_conflict` 回答）。
- **移动到对面**（⌘⌥V/F6）：来源设备 → 目标设备 `move_objects`；来源设备 → 目标 Mac：先 `download` 到临时目录，`TransferFinished` 完成后再 `delete` 源（分两步并在报告里说明）；来源 Mac → 目标设备：`upload` 后删除本机源需用户确认（默认不删，只复制，消息提示）。
- **冲突条**：`ConflictRaised{request_id, item, existing_name}` → 条内三按钮 + “本次都这样” → `resolve_conflict(request_id, choice, apply_all)`。
- **⌘K 快速移动**：列出设备各存储根与当前栏已知目录层级（按需 `list` 展开），回车对选区 `move_objects`。
- **筛选**（⌘F）：对当前栏已列出的条目本地过滤（子串、忽略大小写）。
- **诊断抽屉**：`diagnose()` 的 JSON 与五类 Verdict 渲染；导出 = Rust 侧写文件到 `~/Downloads/lvma-diagnose-<时间>.json` 并提示路径。
- **Finder 拖入**：窗口根 `onFileDrop` → 活动栏目标目录 → `upload`。

## 6. 验证方式

- 构建：`nsh check`（NSH 工具链在 spike/work/nsh，环境变量 `NSH_HOME` 指到任务内目录，不碰 `~/.nsh`）。
- 单元/组件测试：`nsh test`（无头）覆盖主题切换、筛选、快捷键映射、状态面板渲染（用 `nsh test` 的模块替身或 `LVMA_E2E_VIRTUAL=1`）。
- 真窗口验证：`nsh run`（或打包后的 `.app`）+ `screencapture -l <windowid>` 截图；键盘操作通过 `osascript`（System Events，需辅助功能授权）或人工；记录无法自动化的部分。
- 8 个状态：`LVMA_E2E_VIRTUAL=1` 下由调试菜单/环境变量指定假探针与假会话状态生成，逐一截图。
- 真机 BOOX：`LVMA_E2E_VIRTUAL=0` 正常运行，只读浏览记录截图；写入需用户授权。

## 7. 风险

| 风险 | 应对 |
|------|------|
| nshm async 任务与引擎事件通道不兼容 | 骨架先验证；兜底 50 ms 轮询 `poll_events` |
| macOS TCC 拒绝访问 Downloads/Desktop | 捕获错误，栏内说明 + 回退 `nsh` 文件选择面板，记录授权结果 |
| NSH 无 `pointerEvents`/`numberOfLines` | 截断用字符宽度估算；行内点击用行选择 + 整行事件，不做嵌套点击区 |
| NSH macOS 测试宿主不支持拖拽/按键 | 拖拽和键盘用真窗口人工或 osascript 验证，工件写清方式 |
| nsh 工具链被 gitignore（spike/work/nsh） | 交付说明里给下载与 sha256 核对步骤 |
| 本机栏“移动到 Mac 再删源”的两步语义 | 明确在 UI 文案写“已下载，删除源文件需再确认”；不静默删 |
