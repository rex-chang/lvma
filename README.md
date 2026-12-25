# 驴马（lvma）

macOS 上的 MTP 设备文件管理器：连接 MTP 设备（如 ONYX、boox 等电子书阅读器），以单栏 / TC 双栏方式浏览、复制、移动、重命名、校验文件，并提供传输队列与诊断快照。

## 目录结构

| 路径 | 说明 |
|---|---|
| `crates/lvma-engine` | 引擎：MTP 设备的会话、目录、传输与诊断，不依赖任何界面框架（Rust） |
| `apps/lvma` | macOS 应用（nsh + TSX 界面，原生桥在 `ext/lvma-native`） |
| `crates/lvma-app` | 应用层（nsh 工程，含历史界面实现） |
| `design-demos/` | UI 设计规范（`lvma-ui-spec.md`）与高保真原型 |

## 开发

应用基于 [nsh](https://nsh.dev)（`apps/lvma` 或 `crates/lvma-app` 内）：

```sh
nsh run              # 运行应用（--target macos 等）
nsh check            # 类型检查
nsh test             # 界面测试
nsh package --target macos
```

引擎测试：

```sh
cargo test -p lvma-engine
```

## 许可

代码以 [MIT License](LICENSE) 授权。

> "lvma" 名称、图标、品牌素材不随 MIT 授权（MIT 本身不涉及商标）。

## App Store 分发

App Store 版本使用发布者自己的签名、图标、Bundle ID（`com.lvma.app`）；GitHub 分发的构建产物由发布者自行签名并公证。
