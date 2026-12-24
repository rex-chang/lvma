# 方向选定记录

- 日期：2026-12-24
- 展示过的三个低保真方向：`design-demos/A-ledger.html`（台账）、`design-demos/B-night-desk.html`（夜班台）、`design-demos/C-bays.html`（架位）；截图在 `design-demos/shots/`。
- 用户原话（ask 表单回复）：**“参考 finder 进行设计吧, 色彩可以切换就行了”**
- 含义：
  1. 不采用 A/B/C 三个方向中的任何一个作为骨架；按 Finder 的结构与交互习惯来做（侧栏列出设备与存储、列表视图、工具栏、底部路径栏和状态行）。
  2. 配色要能切换（浅色/深色，以及强调色）。
  3. 与 PRD F2 的关系：F2 禁止照搬 OpenMTP 和 SwiftMTP；参考 Finder 是用户本次的明确选择。借 Finder 的结构与交互惯例，视觉细节、存储容量条、传输条、同名询问等仍为驴马自己的设计，不做 Finder 的像素复刻。
- 选定后的产物：`design-demos/lvma-hifi.html`（高保真，可切换主题、强调色和连接状态）。

## 2026-12-24 15:55 最终方向（取代上面的 Finder 方向）

- 用户要求查看 `design-demos/lvma-split-graphite-hifi.html`（Split Graphite：表上小 Tab + 单栏/TC 双栏），随后在 ask 表单中确认如下决定：
  - 以哪份稿为准：**Split Graphite 为准，Finder 稿归档**（`lvma-hifi.html` 与本文件前半部分归档，不再实现）。
  - 设备内复制（F5/⌘C）：**给引擎加 `copy_objects`**（已加，E22，端到端 AE16 通过）。
  - 左栏「Mac 本地」：**NSH 里直接列本机目录**（先实测 TCC 授权）。
  - 守护进程占用的按钮：**只提示 + “重试连接”，不碰系统进程**（父任务 R9/AC7 已按此改写）。
- 快捷键按建议定：**⌘C 复制到对面、⌘⌥V 移动到对面、⌘⌫ 删除、⌘⇧N 新建**为主；F5–F8 保留为 TC 兼容备选（Mac 键盘 F5/F6 是听写/专注键）。
- 已修改：`design-demos/lvma-split-graphite-hifi.html`（功能条/状态行/占位面板文案、⌘ 快捷键）、`design-demos/lvma-ui-spec.md`（标题、去掉“左树右表/--tree-bg”、快捷键、接口映射、守护进程行）。
- 实施计划见本任务 `prd.md`、`design.md`、`implement.md`。
