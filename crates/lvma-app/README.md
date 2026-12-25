# 驴马（lvma）应用 · `crates/lvma-app`

基于 [nsh](https://nsh.dev) 的 macOS 应用：TSX 界面 + `ext/lvma-native` 原生桥（Rust nshm，依赖 `crates/lvma-engine`）。

## 结构

```text
App.tsx              应用入口（Native Shell 窗口 + Split Graphite 根视图）
src/                 界面与状态模块（ui.tsx、state.ts、menu.ts、i18n.ts、theme.ts、bridge.ts、keys.ts、format.ts、types.ts）
ext/lvma-native/     原生桥：暴露引擎的 MTP 会话、目录、传输、诊断与本地文件访问
nsh.json             应用名、id（dev.lvma.app）、版本与原生模块依赖
nsh.lock             原生模块锁文件
```

生成文件在 `.nsh/`（runner 源与默认打包产物），构建输出在 `target/`，均已忽略。

## 开发

```sh
nsh run                      # 运行应用（--target macos 等）
nsh check                    # 类型检查
nsh test                     # 界面测试（App/States/Virtual/DragHover.test.tsx）
nsh package --target macos   # 打包
```

引擎测试：`cargo test -p lvma-engine`；原生桥测试：在 `ext/lvma-native` 内 `cargo test`。

界面规范见 `design-demos/lvma-ui-spec.md`。较新的应用实现位于 `apps/lvma`。

## 许可

MIT，见仓库根目录 `LICENSE`。
