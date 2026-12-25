# 驴马（lvma）界面验证与工件

环境：macOS 27.0.1（Apple Silicon）；NSH v0.11.0；窗口 1024×640。
工具链在 `../../12-24-lvma-mtp-app/spike/work/nsh/bin/nsh`（不进仓库，见 `12-24-lvma-ui/prd.md` 与 S4 报告的复现节）。

```sh
cd crates/lvma-app
export NSH_HOME=$PWD/../../.trellis/tasks/12-24-lvma-ui/.nsh-home
N=../../.trellis/tasks/12-24-lvma-mtp-app/spike/work/nsh/bin/nsh
```

## 测试分组（每次只跑一个文件，避免多个应用实例争抢同一台真机）

| 命令 | 验证内容 | 接触设备 |
|---|---|---|
| `$N check` | TS 类型 + 桥接 Rust 编译 | 无 |
| `$N test App.test.tsx` | 无头挂载、布局宽度 496/1024、主题切换、筛选（键盘项跳过） | 只读真实设备（未连接时自动跳过） |
| `$N test --target macos App.test.tsx` | 真窗口：挂载、布局、主题、筛选、键盘选择/⏎ 进入/⌘↑ 返回/Esc 清筛选 | 真实 BOOX，只读 |
| `D=$(mktemp -d); H=$(mktemp -d); printf 'A\n' > $H/a.txt; printf 'B\n' > $H/b.txt; LVMA_E2E_VIRTUAL=1 LVMA_E2E_DATA=$D LVMA_E2E_HOST_DIR=$H $N test --target macos Virtual.test.tsx` | 虚拟设备：Finder 拖入上传、新建/重命名/删除、设备内复制、同名冲突“保留两者/覆盖/跳过”、移动、诊断导出、窗口内拖拽、队列抽屉全部取消、⌘K 快速移动、`lvma.showHidden`/`lvma.sort` 持久化与 Storage 种子启动读回、顶栏标题栏融合与刷新当前栏（中文/英文、选区保留、1024×640 不溢出）；跑完 `rm -rf $D $H` 并清理 `~/Downloads/lvma-diagnostics-*.json` | 仅虚拟设备 |
| `D=$(mktemp -d); LVMA_E2E_VIRTUAL=1 LVMA_E2E_DATA=$D LVMA_E2E_CONNECT_FAULT=<f> $N test --target macos States.test.tsx` | 异常状态面板，`<f>` 取 `occupied` / `daemon` / `mode` / `absent` | 仅虚拟设备（故障注入） |
| `cargo test -p lvma-engine --test e2e` | 引擎 14 场景（虚拟设备） | 无真实设备 |

## 工件

| 文件 | 内容 |
|---|---|
| `stage1-window.png` | 阶段 1 骨架窗口 |
| `stage2-macos-dark.png` / `stage2-macos-light.png` | 阶段 2：真实 BOOX，深/浅主题，双栏（Mac 本地 Downloads｜boox 根） |
| `stage2-window.png` | 阶段 2 运行中窗口截图 |
| `stage4-conflict.png` | 虚拟设备：设备内复制触发同名冲突条（保留两者/覆盖/跳过/本次都这样） |
| `stage5-diagnose.png` | 诊断抽屉（结论、摘要、JSON、复制、导出） |
| `stage5-state-occupied.png` | 被别的程序占用（OpenMTP pid 50249） |
| `stage5-state-daemon.png` | ptpcamerad 占用：只给「重试连接」，不碰系统进程 |
| `stage5-state-mode.png` | 设备没在文件传输模式：「我已切换，重新检测」 |
| `stage5-state-absent.png` | 设备不在了：「重新检测」 |
| `stage10-release-app.png` | release 打包（`.nsh/out-release/驴马.app`）启动：真实 BOOX 已连接，带 `LVMA_E2E_VIRTUAL=1` 仍忽略调试开关 |
| `drag-hover-folder-row.png` | 窗口内拖拽：悬停在同栏/对栏的文件夹行（行高亮 + 拖拽芯片） |
| `drag-hover-dir-tab.png` | 悬停在目录 Tab（Tab 高亮 + 拖拽芯片） |
| `drag-hover-pane.png` | 悬停在另一栏空白处（整栏高亮 + 「松手放到 …」提示条） |
| `stage12-queue-panel.png` | 冲突询问挂起时展开队列抽屉：`传输队列 · 1 项`、`全部取消`、`准备中…`，下方是冲突条（保留两者/覆盖/跳过/本次都这样） |
| `stage13-titlebar-light.png` / `stage13-titlebar-en.png` / `stage13-titlebar-dark.png` | 隐藏系统标题栏后的自绘 `TitleBar` 顶栏（含刷新按钮）：浅色中文、浅色英文、深色英文；标题栏与顶栏同底色，无接缝 |

## 测试夹具说明

- 应用里的虚拟设备配置关闭了 `watch_backing_dirs`（`crates/lvma-app/ext/lvma-native/src/lib.rs`）。应用内的写操作都走设备命令，不需要目录监听；开着时 mtp-rs 的监听重扫在“先在 boox 操作、再切内置存储”的顺序下会出现偶发对象树错乱（Books 只剩 1 本书），是测试夹具层面的缺陷，真实设备不受影响。
- 虚拟设备测试每轮用 `mktemp -d` 新建 `LVMA_E2E_DATA`，避免上一轮的数据影响断言；跑完删目录并清理 `~/Downloads/lvma-diagnostics-*.json`。
- 拖拽测试额外设置 `LVMA_E2E_HOST_DIR=<临时目录>`（内含 `a.txt`、`b.txt`）：虚拟模式下 `home_dirs()` 返回该目录，本机栏 Tab 为「测试目录」，拖拽落点可预期；不设置时相关测试打印跳过并返回。
- 显示偏好 Storage 键：`lvma.showHidden`（`"1"`/`"0"`）、`lvma.sort`（`{"key":"name|size|date","asc":bool}`）；测试用 `open(..., { storage: {...} })` 种子验证启动读回，不受上一轮用户偏好影响。
- 悬停高亮：macOS 目标不支持 `dragAndHold`，`Virtual.test.tsx` 里记录并跳过；由无头运行的 `DragHover.test.tsx`（`LVMA_E2E_VIRTUAL=1 LVMA_E2E_DATA=… LVMA_E2E_HOST_DIR=… nsh test DragHover.test.tsx`）断言 `viewStyle` 变化与 `drop-hint-1` 文案。`drag-hover-*.png` 三张是用真实鼠标事件在虚拟设备 dev 宿主上抓的真实窗口截图。

## 已知未验证 / 限制

- TCC 拒绝路径：开发宿主从终端启动已能读 `~/Downloads`，未触发弹窗；代码只给出「完全磁盘访问权限」指引，无可用的目录选择器降级。
- 外部（Finder）拖入的悬停高亮（`onDragEnter/onDragLeave`）未单独验证；`onFileDrop` 上传已验证。
- 窗口内拖拽：`dragAndHold` 在 macOS 目标不支持，悬停高亮靠无头 `DragHover.test.tsx` + 真实鼠标截图验证；拖放语义（上传/下载/同栏与跨栏移动/目录 Tab/文件夹行/当前目录不做事/Finder 提示）由 macOS 目标 `Virtual.test.tsx` 验证。
- 原生菜单：`Menu.setApplicationMenu`（`src/menu.ts`）注册 驴马 / 文件 / 编辑 / 显示 / 窗口。用 System Events 实测：菜单栏为 `Apple, 驴马, 文件, 编辑, 显示, 窗口`，点 显示→切换语言 后立刻变为 `Apple, 驴马, File, Edit, View, Window`，再点 Switch language 恢复中文；菜单快捷键（⌘⇧N、⌘K、⌘D、⌘⇧T、⌘.）由系统菜单承担，键盘回退仍在 `src/keys.ts`。
- 队列抽屉全部取消与冲突挂起的组合：引擎在 `ask_conflict` 等回答时每 25ms 检查传输取消标志，取消即撤询问并按跳过收尾，再把结果标为 Cancelled；`cancelAllTransfers` 同步清掉界面冲突条。实测 toast「拖入 1 项到 boox：已取消，跳过 1 项」，冲突条消失。
- 真机写入：自动化写入测试只在虚拟设备；真机写入由用户单独授权后在 `lvma-engine` 示例 `real-device-write` 中完成（1 MiB，仅 `/lvma-spike/`，见 `12-24-lvma-mtp-app/spike/S3-report.md`），未通过真机窗口 UI 驱动。
- 刷新按钮的验证：macOS 目标 `Virtual.test.tsx` 验证按钮存在、中文「刷新」/英文「Refresh」、聚焦设备栏选中一行后刷新仍保留选区与原目录、按钮右缘不超出 1024；nsh 测试运行环境没有文件系统写入能力，未在测试中从外部改动目录后再刷新比对（实现复用 `loadPane`/`refreshStorages`/`refreshDirTabs` 现有路径）。
- 调试变量 `LVMA_E2E_VIRTUAL` / `LVMA_E2E_CONNECT_FAULT` / `LVMA_E2E_DATA` 仅在调试构建生效（`cfg!(debug_assertions)`）。
