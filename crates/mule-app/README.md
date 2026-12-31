# 骡子（Mule）旧应用 · `crates/mule-app`

基于 [nsh](https://nsh.dev) 的 macOS 应用：TSX 界面 + `ext/mule-native` 原生桥（Rust nshm，依赖 `crates/mule-engine`）。

> **旧实现 / 参考**：当前开发与 CI 以 [`apps/mule`](../../apps/mule) 为准。本目录保留早期的 nsh 应用实现，供行为对照与历史参考。

## 结构

```text
App.tsx              应用入口（Native Shell 窗口 + Split Graphite 根视图）
src/                 界面与状态模块（ui.tsx、state.ts、menu.ts、i18n.ts、theme.ts、bridge.ts、keys.ts、format.ts、types.ts）
ext/mule-native/     原生桥：暴露引擎的 MTP 会话、目录、传输、诊断与本地文件访问
nsh.json             应用名、id（dev.mule.app）、版本与原生模块依赖
nsh.lock             原生模块锁文件
```

生成文件在 `.nsh/`（runner 源与默认打包产物），构建输出在 `target/`，均已忽略。

## 与当前应用 `apps/mule` 的差异

- **Bundle ID / 名称 / 版本故意不统一**：本目录 `nsh.json` 的 id 为 `dev.mule.app`、name 为「骡子」、version 为 `1.0.0`，与 `apps/mule` 的 `com.mule.app` / `mule` / `0.1.0` 保持区分，避免两个旧/新应用互相覆盖安装或共享单实例锁；保留原值不做强行对齐。
- **旧实现的已知限制**：`host_list` / `save_text` 的原生文件访问在 `nsh_core::blocking` 后台线程执行，避免在异步任务里阻塞引擎线程；事件流通过单个后台 pump + 事件队列分发（`next_event` 每次取一条事件），不再重复订阅引擎事件通道。真机与完整 UI 验证只针对当前 `apps/mule`。

## 开发

```sh
nsh run                      # 运行应用（--target macos 等）
nsh check                    # 类型检查
nsh test                     # 界面测试（App/States/Virtual/DragHover.test.tsx）
nsh package --target macos   # 打包
```

引擎测试：`cargo test -p mule-engine`；原生桥测试：在 `ext/mule-native` 内 `cargo check` / `cargo test`。

界面规范见 `design-demos/mule-ui-spec.md`。较新的应用实现位于 `apps/mule`。

## 许可

MIT，见仓库根目录 `LICENSE`；品牌名称、图标与素材声明见 `NOTICE`。
