# 开发、测试与打包指南

本文档面向参与开发或自行构建 **驴马（lvma）** 的开发者。

## 架构概览

```text
apps/lvma (Native Shell v0.11.1 · TSX 界面)
  └── ext/lvma-native (Rust nsh-core 桥接层：单例锁、Mac 本地/外置卷 FS、事件队列)
        └── crates/lvma-engine (纯 Rust MTP 引擎：会话、目录、流式传输、跨卷移动、诊断)
              └── mtp-rs 0.43.1
```

- **引擎与界面解耦**：`crates/lvma-engine` 不依赖任何界面框架，对外暴露异步命令与事件通道；所有 `mtp-rs` 类型在引擎边界内消化。
- **64 位 `location_id` 边界安全**：macOS USB `location_id` 可能超过 JavaScript `Number.MAX_SAFE_INTEGER`（$2^{53}-1$），`lvma-native` 与前端之间统一使用十进制字符串传输。
- **代码质量约束**：工作区启用严格 Clippy lint（禁止 `unwrap`、`expect`、`panic!`、`todo!`、`println!` 等）。

## 环境准备

- macOS **14.0 及以上**（Apple Silicon 或 Intel）
- Rust `1.90+`（edition 2024）
- [Native Shell (`nsh`)](https://nsh.dev) `v0.11.1`

## 运行测试

所有自动化测试均使用虚拟设备夹具（`mtp-rs` 的 `virtual-device` 特性），**不会触碰真实 USB 设备、不会修改系统 `ptpcamerad` 状态、不会写入用户真实目录**：

```sh
# 引擎测试
cargo test -p lvma-engine

# 应用类型检查与虚拟设备端到端测试
cd apps/lvma
nsh check
LVMA_TEST_VIRTUAL=1 nsh test
```

如需验证真机只读流程（连接、读取存储与 `/Books` 列表、输出诊断，不写设备）：

```sh
cargo run -p lvma-engine --example real-device-readonly
```

## 打包与安装（本机自用）

```sh
cd apps/lvma
# 打包并做 ad-hoc 签名；图标按 nsh.json 的 "icon" 自动嵌入
nsh package --target macos --sign -

# 安装到 /Applications
rm -rf /Applications/lvma.app && cp -R .nsh/out/lvma.app /Applications/lvma.app
```

`nsh package --target macos --sign -` 会按 `apps/lvma/nsh.json` 的 `"icon"` 字段把 `design-demos/icons/lvma-icon-1024.png` 转成应用图标嵌入 `Contents/Resources/AppIcon.icns` 并写入 `Info.plist` 的 `CFBundleIconFile`，同时以 `--sign -` 完成 ad-hoc 签名，无需手工复制图标或修改 `Info.plist`；`apps/lvma/assets/lvma.icns` 仅保留给外部工具需要 `.icns` 时使用。若省略 `--sign -` 生成未签名产物，可在安装前手动执行 `codesign --force --deep --sign - .nsh/out/lvma.app`。这类 ad-hoc 签名产物仅适合本机自用或测试，其他用户下载后仍可能被 Gatekeeper 拦截。

## CI 产物与正式 Release

GitHub Actions 在 `main` 分支推送后运行 `package-macos`（在 `checks` 通过之后），生成 `lvma-macos-<sha>.zip` 与 `lvma-macos-<sha>.zip.sha256` 工件（保留 14 天）。该工件使用 `nsh package --target macos --sign -` 的 ad-hoc 签名，**未经过 Apple 公证**，只适合自测，不应作为正式发行包。

正式 GitHub Releases 由维护者在本机使用 Developer ID 证书签名并完成 Apple 公证后上传（流程见下一节）。两者签名与公证状态不同，请勿混用。

## 签名与 Apple 公证（公开发布）

公开发布给其他 macOS 用户双击免拦截运行时，需要付费 Apple Developer 账号与 `Developer ID Application` 证书：

1. 准备 `entitlements.plist`（Native Shell 内置 QuickJS JIT，Hardened Runtime 下需开启 `allow-jit`）：
   ```xml
   <?xml version="1.0" encoding="UTF-8"?>
   <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
   <plist version="1.0"><dict>
     <key>com.apple.security.cs.allow-jit</key><true/>
   </dict></plist>
   ```
2. 签名、提交公证并装订票据：
   ```sh
   codesign --force --deep --options runtime --timestamp \
     --entitlements entitlements.plist \
     --sign "Developer ID Application: YOUR NAME (TEAMID)" \
     .nsh/out/lvma.app

   ditto -c -k --keepParent .nsh/out/lvma.app lvma.zip
   xcrun notarytool submit lvma.zip --keychain-profile "lvma-notary" --wait
   xcrun stapler staple .nsh/out/lvma.app
   ```
3. 将公证并装订后的 `.nsh/out/lvma.app` 打包为 zip，上传到 GitHub Releases 作为正式发行版本。
