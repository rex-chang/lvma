# 骡子（lvma）：Split Graphite 界面实现（Native Shell）

## Goal

按 `design-demos/lvma-split-graphite-hifi.html` 与 `design-demos/lvma-ui-spec.md`，用 Native Shell（NSH v0.11.0）实现 macOS 应用，界面全部通过 `crates/lvma-engine` 的公开命令和事件访问设备；在 1024×640 窗口内完成浏览、传输、设备端操作、冲突处理和诊断。

## Background

- 设计已定（父任务 F16）：Split Graphite —— 表上双层小 Tab + 单栏/TC 双栏；⌘ 组合为主快捷键（F5–F8 作兼容备选）；默认深色，浅色与 4 种强调色可切换；8 种连接/传输状态；⌘K 快速移动；诊断抽屉。
- 引擎已实现：`crates/lvma-engine`（含 `copy_objects`，E22）。`read_range`/`thumbnail`/`diagnose`/`rescan_devices` 可用。
- NSH 形态（S4）：TSX 界面 + Rust nshm 模块；nshm 依赖 `nsh-core 0.11.0`，可依赖 `lvma-engine`。限制：拖不到应用外、JS 不能直接读写文件（Rust 不受限）、`pointerEvents`/`numberOfLines` 不支持（长名要用测量或灰度截断）、`nsh test` 的 macOS 宿主不支持拖拽与无头按键。
- 工具链：NSH v0.11.0 装在 `.trellis/tasks/12-24-lvma-mtp-app/spike/work/nsh/`（被 gitignore；新机器按 S4 报告的复现步骤重新下载并核对 sha256）。

## Requirements

- **U1 窗口骨架**：1024×640（最小 880×540）；顶栏（交通灯、设备胶囊、单栏/TC 双栏切换 ⌘\、快速移动 ⌘K、新建、删除、筛选 ⌘F、诊断 ⌘D）；每栏双层小 Tab（存储卷带容量微条 + 常用目录 Tab）；中缝动作桥；状态行。单栏时满宽。
- **U2 Mac 本地栏**：NSH 侧用标准库 `std::fs` 列 Downloads/Desktop 等；首次访问触发 macOS TCC 授权；未授权或拒绝时该栏说明原因并回退系统文件选择面板（`nsh` 文件对话框）。
- **U3 浏览与选择**：↑↓ 选择、⌘ 点击多选、⇧ 点击连选、⏎/双击进入、⌘↑ 上级、Tab 切栏、⌘. 隐藏项、⌘F 筛选当前栏、列头排序。
- **U4 跨栏操作**：⌘C 复制到对面栏（Mac→设备=上传；设备→Mac=下载；设备↔设备=`copy_objects`；同设备同名按冲突条处理）；⌘⌥V 移动到对面栏（`move_objects`）；F5/F6 兼容；单栏时禁用到对面命令。
- **U5 设备端操作**：⌘⇧N/F7 新建文件夹；F2/⇧⏎ 行内重命名；⌘⌫/F8 删除（内联确认）；⌘K 快速移动面板（存储+目录列表，回车执行 `move_objects`）。
- **U6 传输与冲突**：底部活体传输条（文件名、进度、速度、取消）+ 可展开队列；冲突条就地展开（保留两者/覆盖/跳过 + 本次都这样），连接到 `ConflictRaised`/`resolve_conflict`；传输结束弹轻提示并刷新列表。
- **U7 状态**：正常、传输中、冲突、ptpcamerad 占用、别的程序占用、未开文件传输、传输中断开、空状态；守护进程占用面板只提供「重试连接」+ 查看诊断（不执行任何系统进程操作）。
- **U8 外观**：默认深色（Dark Graphite），浅色与 4 种强调色（冰蓝/翡翠/琥珀/石墨）；色值取规范第 2 节，切换即时生效并记住。
- **U9 诊断抽屉**：Verdict、设备、存储、占用进程、守护进程状态、原始 JSON、复制 JSON、导出文件。
- **U10 Finder 拖入**：拖文件/文件夹进窗口 → 上传到活动栏当前目录（`onFileDrop`）；整个窗口高亮落点提示。
- **U11 边界**：只调 `lvma-engine` 的公开 API；界面层不直接操作设备或系统进程；不新增引擎接口（本任务内）。

## Acceptance Criteria

- [ ] UI-AC1（U1、U8）应用启动出现 1024×640 窗口；深/浅色与 4 强调色切换即时生效；最小 880×540 下核心控件不重叠。
- [ ] UI-AC2（U2）列本机 Downloads（记录首次 TCC 弹窗与授权结果）；未授权时的降级路径可见。
- [ ] UI-AC3（U3、U4、U5）纯键盘完成：Tab 切栏、↑↓ 选择、⏎ 进入、⌘↑ 上级、⌘C 复制到对面（含设备内复制）、⌘⌥V 移动、⌘⇧N 新建、F2 重命名、⌘⌫ 删除、⌘K 快速移动。
- [ ] UI-AC4（U6）虚拟设备上发起上传/下载/设备内复制，传输条显示进度与速度，⌘C 取消后 2 秒内回到可操作；三种冲突选择各自产生对应结果。
- [ ] UI-AC5（U7）8 个状态逐一可见，文案与按钮与规范一致；守护进程占用时按钮仅为重试连接。
- [ ] UI-AC6（U9）诊断抽屉显示并可导出 JSON，内容与 `engine.diagnose()` 一致。
- [ ] UI-AC7（U10）从 Finder 拖入一个文件和一个文件夹，开始传输到当前目录。
- [x] UI-AC8 真机 BOOX：连接、看两个存储容量、浏览 `/Books`（截图工件 `e2e/stage7-real-connected.png`）；真机写入经用户授权后由 `lvma-engine` 示例 `real-device-write` 验证（`/lvma-spike` 内 1 MiB：上传校验、下载比对、移入、重命名、删除并清理，日志 `spike/s3-engine-real.log`）；未通过真机窗口 UI 驱动写入。
- [ ] UI-AC9 自动化/半自动化工件：启动脚本、截图（深/浅、双栏/单栏、传输、冲突、至少 3 个异常状态）、复现命令写在 `e2e/`。

## Out of Scope

- 从应用拖出到 Finder、Quick Look、缩略图（按父任务待定项）。
- 自动停用/恢复系统守护进程。
- 菜单栏项目、多窗口、国际化、上架公证（父任务 Q2）。
- 引擎新命令（如发现需要，单开引擎任务）。

## Constraints

- C1 界面按 Split Graphite 稿与规范实现；不照搬 OpenMTP / SwiftMTP。
- C2 项目名统一“骡子 / lvma”；crate 用 `lvma-app`。
- C3 自动化不碰真实设备与用户文件；真机验收单独授权。
- C4 NSH 限制绕开：不用 `pointerEvents`/`numberOfLines`；不依赖拖出应用；JS 不做文件读写。
