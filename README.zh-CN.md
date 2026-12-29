<p align="center">
  <img src="docs/images/icon.png" width="96" height="96" alt="驴马 Mule 图标" />
</p>

<h1 align="center">驴马（Mule）</h1>

<p align="center">
  专注 macOS 的原生 MTP 文件管理器 · 专做文件搬运
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

<p align="center">
  <a href="https://github.com/rex-chang/mule/actions/workflows/ci.yml"><img src="https://github.com/rex-chang/mule/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/rex-chang/mule/releases"><img src="https://img.shields.io/github/v/release/rex-chang/mule?style=flat-square&color=0284c7" alt="Release" /></a>
  <img src="https://img.shields.io/badge/platform-macOS-18181b?style=flat-square" alt="macOS" />
  <img src="https://img.shields.io/badge/engine-Rust-c2410c?style=flat-square" alt="Rust" />
  <img src="https://img.shields.io/badge/license-MIT-0284c7?style=flat-square" alt="MIT License" />
</p>

<p align="center">
  <img src="docs/images/screenshot-dual-dark.png" width="880" alt="驴马 Mule TC 左右双栏深色主界面" />
</p>

---

## 为什么做驴马（Mule）？

在 macOS 上通过 USB（MTP）给 **BOOX 电纸书** 或 **Android 手机** 导书、传大文件一直很别扭：有的工具界面臃肿必须全屏、有的不支持设备内把文件移进文件夹、遇到 `ptpcamerad` 或其他程序抢占接口还要自己排查。

**驴马（Mule）** 是一套引擎与界面彻底分离的 macOS 原生 MTP 文件传输工具：

- **紧凑克制，非全屏即好用**：默认 `1024 × 640` 窗口，无多余侧栏浪费，超长中文书名一目了然。
- **单栏 / TC 左右双栏一键切换（`⌘\`）**：支持 **Mac 本地**、**外置硬盘/读卡器（`/Volumes/*`）** 与 **MTP 设备多存储** 任意组合对照，像 Total Commander 一样 `Tab` 切栏、`F5` 复制、`F6` 移动。
- **多存储直览 + 独立地址栏**：设备全部存储（内置存储、TF 卡等）直接显示可用容量与进度条；本地地址栏支持点击或 `⌘L` 直接输入任意路径（如 `/Volumes/MySSD`）跳转。
- **拖拽整理闭环**：支持把文件直接拖进当前目录子文件夹、拖到顶部存储/快捷目录小 Tab、左右双栏互拖，以及从 Finder 拖入文件/文件夹直接流式上传。
- **>4 GB 大文件双向传输与就地冲突处理**：流式读写支持单文件超过 4 GB、随时取消无残缺残留；同名文件不弹模态窗，底部原地给出 **保留两者 / 覆盖 / 跳过 + 本次都这样**。
- **批量重命名（`⌘⇧R`）**：内置查找替换、添加前后缀、序列化编号三种规则，实时对照预览并自动拦截重名冲突，整理电子书/漫画极省事。
- **单实例保护 & 接口诊断**：防止多开抢占 USB 接口；内置 `设备 → 查看诊断快照` 与 JSON 导出，快速排查接口占用与 USB 模式问题。

---

## 更多界面预览

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/screenshot-batch-rename.png" alt="批量重命名实时预览" />
      <p align="center"><sub>批量重命名（⌘⇧R）：查找替换 / 前后缀 / 序列化编号，实时预览与冲突拦截</sub></p>
    </td>
    <td width="50%">
      <img src="docs/images/screenshot-light-grid.png" alt="浅色主题与图标网格视图" />
      <p align="center"><sub>图标网格视图（⌘2）与就地同名冲突决策条（支持浅/深色主题）</sub></p>
    </td>
  </tr>
</table>

---

## 使用方法

### 1. 安装与启动
- **系统要求**：macOS 14.0 及以上（Apple Silicon 或 Intel）。
- **下载**：从 [GitHub Releases](https://github.com/rex-chang/mule/releases)（或 [GitHub Actions](https://github.com/rex-chang/mule/actions/workflows/ci.yml) 最新 `package-macos` 工件）下载 `.dmg` 或 `.zip`，将 **`Mule.app`** 拖入 **`/Applications`**；也可按 [docs/development.md](docs/development.md) 从源码打包。
- **安装未公证（Ad-Hoc 签名）构建**：CI 自动构建的发行包采用 ad-hoc 签名（`--sign -`）、未经 Apple 公证，首次打开时 macOS Gatekeeper 可能会拦截并提示「已损坏，无法打开」或「无法验证开发者」。把 `Mule.app` 拷进 `/Applications` 后，在终端执行一次清除隔离属性命令即可：
  ```sh
  xattr -cr /Applications/Mule.app
  ```
  之后直接双击打开 **Mule** 即可（仅安装或更新后执行一次）。若系统仍提示拦截，前往 **系统设置 → 隐私与安全性 → 仍要打开** 放行。
- **连接设备**：用支持数据传输的 USB 线连接电纸书或 Android 手机，在设备下拉通知栏选择 **「文件传输（MTP）」**，驴马会自动识别并列出全部存储与可用容量。
- **排查占用**：MTP 接口同一时间只能由一个程序独占。若提示被占用，请先退出 OpenMTP / Android File Transfer / 图像捕捉等程序，或在菜单栏选择 **设备 → 查看诊断快照（`⌘D`）** 查看具体占用进程。

### 2. 日常高频操作
- **切换位置**：在每栏顶部的存储小 Tab 栏一键切换 `Mac`、外置盘（如 `/Volumes/MySSD`）和设备存储；点击顶部路径栏或按 `⌘L` 可直接输入/粘贴任意本地路径跳转。
- **文件搬运**：
  - **拖拽**：直接把文件行/图标卡拖入子文件夹、拖到顶部存储/快捷目录 Tab，或拖到对面栏；也可直接从 Finder 拖入文件或整个文件夹上传。
  - **TC 键盘流**：`Tab` 在左右两栏间切换焦点，按 `F5` 复制到对面栏、`F6` 移动到对面栏。
- **整理文件**：选中后按 `Enter` 单个重命名，按 `⌘⇧R` 批量重命名，按 `⌘K` 快速移动到任意目录，按 `Space` 快速预览，右键可唤出完整上下文菜单（含本地文件「在 Finder 中显示」）。

### 3. 快捷键速查

| 快捷键 | 功能 |
|---|---|
| `⌘\` | 切换 单栏满宽 / TC 左右双栏 |
| `⌘1` / `⌘2` | 切换 列表视图 / 图标网格视图 |
| `Tab` | TC 双栏模式下切换左右焦点栏 |
| `F5` / `F6` | 复制 / 移动选中项到对面栏 |
| `F7` / `⌘⇧N` | 新建文件夹 |
| `F8` / `⌘⌫` | 删除选中项 |
| `Enter` | 重命名选中项 |
| `⌘⇧R` | 批量重命名（Multi-Rename） |
| `⌘K` | 快速移动到任意存储/目录 |
| `⌘L` | 编辑当前栏本地地址栏路径 |
| `Space` | 快速预览（Quick Look） |
| `⌘↑` | 返回上级目录 |
| `⌘.` | 切换显示/隐藏以 `.` 开头的隐藏文件 |
| `⌘F` | 筛选当前活动栏目录 |
| `⌘U` | 互换左右栏路径 |
| `⌘D` | 打开设备与接口诊断快照 |
| `Esc` | 关闭当前浮层 / 退出地址栏编辑 |

---

## 目录结构

| 路径 | 说明 |
|---|---|
| [`crates/mule-engine`](crates/mule-engine) | 纯 Rust 核心引擎：MTP 会话、目录、流式双向传输、跨存储移动、缩略图与诊断，不依赖任何界面框架 |
| [`apps/mule`](apps/mule) | macOS 桌面应用（[Native Shell](https://nsh.dev) + TSX 界面，原生 Rust 桥在 `ext/mule-native`）；当前开发与 CI 以它为准 |
| [`crates/mule-app`](crates/mule-app) | 旧实现 / 参考代码（Bundle ID 故意保留为 `dev.mule.app`，与当前构建和 App Store 使用的 `com.mule.app` 区分） |
| [`scripts/release-macos.sh`](scripts/release-macos.sh) | macOS 本地签名、Apple 公证与 `.zip`/`.dmg` 发布脚本 |
| [`design-demos`](design-demos) | Split Graphite UI 设计规范（`mule-ui-spec.md`）、高保真交互原型与图标资产 |
| [`docs/development.md`](docs/development.md) | 开发者指南：源码构建、虚拟设备端到端测试、macOS 打包与签名公证 |

---

## 从源码构建

需要 **macOS 14.0+（Apple Silicon / Intel）**、**Rust 1.90+** 与 **[nsh](https://nsh.dev) v0.11.1**：

```sh
# 1. 运行纯 Rust 引擎测试（基于虚拟设备，不触碰真实 USB 与系统服务）
cargo test -p mule-engine

# 2. 检查与运行虚拟设备端到端界面测试
cd apps/mule
nsh check
MULE_TEST_VIRTUAL=1 nsh test

# 3. 运行开发版或打包 macOS .app（按 nsh.json 的 icon 自动嵌入图标，并 ad-hoc 签名）
nsh run --target macos
nsh package --target macos --sign -
```

`nsh package --target macos --sign -` 会按 `apps/mule/nsh.json` 的 `"icon"` 把 `design-demos/icons/mule-icon-1024.png` 转成 `AppIcon.icns` 嵌入应用包并做 ad-hoc 签名（未公证），这也是 CI `package-macos` 工件 `mule-macos-<sha>.zip` 的构建方式；正式公开发行的 Developer ID 签名与 Apple 公证步骤见 [docs/development.md](docs/development.md)。

---

## 许可

代码以 [MIT License](LICENSE) 授权。

> “驴马” 与 “Mule” 名称、图标、品牌素材不随 MIT 授权，完整声明见 [NOTICE](NOTICE)（MIT 本身不涉及商标）。

## App Store 与发行分发

App Store 版本使用发布者自己的签名、图标、Bundle ID（`com.mule.app`）。GitHub Actions 的 `package-macos` 工件是 ad-hoc 签名（`--sign -`）且未公证的测试构建；正式 GitHub Releases 由维护者本地使用 Developer ID 签名并完成 Apple 公证后上传（流程见 [docs/development.md](docs/development.md)）。
