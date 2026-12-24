# S4 报告：Native Shell 界面能力探针

> 驴马（lvma）spike，2026-12-24。一次性探针，不是产品代码，也不是界面设计。

## 结论

6 条必须项在真实的 macOS 目标上全部成立，按 design.md 第 4 节的决策门，界面框架定为 Native Shell（下称 NSH）。

需要带进界面设计的限制见“发现的问题”。

## 环境

| 项 | 值 |
|----|----|
| NSH | v0.11.0（2026-12-23 发布），`nsh-macos-arm64.tar.gz`，下载后核对官方 `.sha256` 一致 |
| 系统 / 芯片 | macOS 27.0.1，Apple Silicon |
| 探针应用 | `nsh init --template mixed`：TSX 界面 + Rust nshm `lvma-probe-native` |
| nshm 依赖 | `nsh-core 0.11.0`、`mtp-rs 0.43.1`（启用 `virtual-device`） |
| 数据 | 虚拟设备：两个存储，`Books` 目录 5000 个条目（每 100 个一张图片，每 500 个一个文件夹，其余是 pdf/epub/mobi） |
| 窗口 | 1024×640 |

## 必须项的证据

全部来自 `nsh test --target macos`（真实 AppKit 窗口、平台自己的输入），日志 `work/logs/nsh-test-21-macos-final.log`，两个测试通过。

| # | 必须项 | 结果 | 证据 |
|---|--------|------|------|
| 1 | 构建链能编译并运行依赖 mtp-rs 的 nshm | 成立 | `✓ Built the Rust crate lvma-probe-native`；`async fn` 生成 TS 声明 `open(): Promise<StorageView[]>`；应用运行时虚拟设备的两个存储容量显示在工具栏 |
| 2 | 1024×640 里用小尺寸无样式控件排出紧凑布局 | 成立 | 截图 `s4-probe-macos-1024x640.png`：工具栏高 31 点（3 个 `nsh/base` 的 `Button`、拖动源、两个存储的容量）；列表 784×609，拖放目标 224×593，行高 22 |
| 3 | 5000 行的虚拟化列表滚动流畅，数据来自设备目录 | 成立 | 节点数空闲时 630、滚动到另一区段后 637，始终只渲染视口附近的行；滚动 4800 点期间丢帧 0%。原始帧率见测量表，带保留 |
| 4 | 在两个区域之间完成内部拖拽 | 成立 | 工具栏的拖动源和列表里的一行都能拖到右侧目标：`{"chipDropped":"成功","rowDropped":"成功"}` |
| 5 | 拖入文件后开始上传 | 成立 | `app.dropFiles` 把本机文件的 `file:` URL 拖到目标上，走 `onFileDrop`，mtp-rs 把 23 字节上传到虚拟设备的第二个存储：`已上传 drop-sample.txt（23 B）` |
| 6 | Rust 返回的图片字节显示成缩略图；按类型显示文件图标 | 成立 | Rust 返回 12,466 字符的 `data:image/png;base64` URI，界面报告解码尺寸 `缩略图 48×48`，截图里能看到；每一行按类型显示内联 SVG 图标 |

第 4、5 条在无头运行里也通过（`work/logs/nsh-test-12-headless.log` 及更早的运行）。

## 测量项

| 项 | 数字 | 说明 |
|----|------|------|
| 首次编译 nshm（依赖已在 cargo 缓存里） | 16.8 秒 | `nsh check`；测试配置另建 34.3 秒 |
| 首次构建无头测试运行器 | 1 分 14 秒 | |
| 首次构建 macOS 开发宿主 | 1 分 0 秒 | `nsh test --target macos` |
| 首次构建发布运行器（打包） | 2 分 3 秒 | `nsh package --target macos` |
| Rust 改动后的增量构建 | nshm 0.5–1.0 秒，运行器约 0.9 秒，TSX 打包 2–4 毫秒 | 来自 8 次运行的日志 |
| 一次完整回归（macOS 目标，2 个测试） | 18–23 秒 | 含 crate 的 `cargo test`、增量重建和测试本身 |
| 包体积 | 20 MB | 未签名的 `.app`；JS 6.4 KB，字节码 8.6 KB |
| 空闲内存 | 40 MB | 开发宿主（调试构建），开着性能监视器，5000 行列表 |
| 滚动时内存 | 62 MB | 同上 |
| 滚动时帧率 | 平均 35 FPS，最高 54 Hz，丢帧 0% | 同上；主线程每帧 3.18 毫秒（p95 6.73），JS 每次提交 0.14 毫秒 |
| 键盘 | 成立 | 可聚焦的视图取得焦点后，方向键事件到达：`e.key` 为 `"ArrowDown"`，选择移到第 0 行 |
| `nsh test` 无头运行 | 成立，有缺口 | 布局、拖放、文件拖入都能测；视图的按键事件在无头运行里收不到 |

帧率数字的保留：35 FPS 是调试构建加性能监视器 overlay 时的读数，`TICK` 23 毫秒里 `HOP` 占 22 毫秒，说明瓶颈在开发宿主的循环而不是界面代码。是否稳定 60 FPS，要在发布构建、不开监视器时再量一次，这不影响本次决策。

## 发现的问题

这些都是 v0.11.0 在 macOS 上的实测，界面设计要绕开或接受：

1. **拖不到应用外面。** 文档明确写“拖到另一个窗口或应用外不在这个 API 里”。PRD 已把“拖出到 Finder”列为首版之外，一致。
2. **应用里的文件读写受 capabilities 限制。** 测试里用 `fs/promises` 写文件被拒：`not granted by capabilities.fs.write`。Rust 侧不受限。引擎放在 Rust 里，界面层不直接读写文件，就不受影响。
3. **`pointerEvents` 和 `numberOfLines` 在 macOS 目标上不支持。** 运行时警告 `unsupported prop`。行内文字要截断、要让子元素不响应点击，得另找办法（设计阶段确认）。
4. **macOS 目标的测试宿主有缺口。** `dragAndHold` 和 `drop()` 不支持（只支持无头、Linux、Windows、iOS）；拖动源不在视口里时不会自动滚动到它，也不报错，只是什么都不发生；视图的按键事件在无头运行里收不到。
5. **长文件名会换行。** 截图里文件夹行末尾的“—”占了两行。和第 3 条是同一个问题。
6. **设备返回的目录顺序是文件系统遍历顺序。** 5000 个条目在虚拟设备上不是按名称排的。排序必须在引擎里做。
7. **Rust 侧的阻塞调用要自己兜住任务失败。** `blocking(..)` 返回的是 `Result<T, JoinError>`，要转成界面能显示的字符串。
8. **列表里拖动的起点必须在视口内。** 这条主要是测试要领，但也说明界面不能依赖“拖一个看不见的行”。
9. **安装会写任务目录之外的位置。** 见下一节。

## 隔离与清理

- `nsh` 装在 `work/nsh/`，运行时设 `NSH_HOME=work/nsh-home`。`~/.nsh` 和 `~/.local/bin/nsh` 没有被创建。
- **有全局写入**：`nsh check` 下载 TypeScript 7.0.2 时写到了 `~/Library/Caches/nsh/`（27 MB，没有理会 `NSH_HOME`）。这个目录是本次 spike 在 13:11 创建的，已在 13:33 删除。以后每台开发机都会留下这个缓存。
- **cargo 的全局缓存**：`~/.cargo/registry` 里新增了 `mtp-rs-0.43.1`、`mtp-rs-cli-0.13.3` 和全部 `nsh-*-0.11.0` 的源码与压缩包。这是 cargo 的常规缓存，没有删。
- 构建产物曾占到 11 GB（`nsh-probe/target` 8.7 GB，`ext/*/target` 1.5 GB），测量完成后已删除。现在 `work/` 是 279 MB，其中 `nsh/` 工具链 272 MB。

## 复现

```sh
S=.trellis/tasks/12-24-lvma-mtp-app/spike/work
export NSH_HOME="$S/nsh-home" LVMA_PROBE_DATA="$S/nsh-probe-data"
export https_proxy=http://127.0.0.1:7890 http_proxy=http://127.0.0.1:7890
printf 'lvma spike drop sample\n' > "$S/nsh-probe/drop-sample.txt"
cd "$S/nsh-probe"
"$S/nsh/bin/nsh" check
"$S/nsh/bin/nsh" test                      # 无头
"$S/nsh/bin/nsh" test --target macos --fps  # 真实窗口，会弹窗约 20 秒
"$S/nsh/bin/nsh" package --target macos
```

首次运行要重新下载依赖并重建，约 4–5 分钟；访问不通时保留代理变量。

## 工件

| 路径 | 内容 |
|------|------|
| `s4-probe-macos-1024x640.png` | 窗口全景：紧凑工具栏、图标、选中行、解码后的缩略图、上传计数 |
| `s4-probe-macos-scroll.png` | 滚动 4800 点之后：列表停在 epub 区段，右上角是性能监视器的读数 |
| `work/nsh-probe/App.tsx`、`App.test.tsx` | 探针界面和两个测试 |
| `work/nsh-probe/ext/lvma-probe-native/src/lib.rs` | 探针的 Rust 模块：虚拟设备、列举、上传、缩略图 |
| `work/logs/nsh-test-21-macos-final.log` | macOS 目标的最终运行 |
| `work/logs/nsh-test-12-headless.log` | 无头运行（含按键收不到的证据） |
| `work/logs/nsh-package-1.log` | 打包 |
| `work/logs/nsh-check-5-probe.log` | 第一次编译通过 |
