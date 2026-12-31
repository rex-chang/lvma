# 开发、测试与打包指南

本文档面向参与开发或自行构建 **骡子（Mule）** 的开发者。

## 架构概览

```text
apps/mule (Native Shell v0.11.1 · TSX 界面)
  └── ext/mule-native (Rust nsh-core 桥接层：单例锁、Mac 本地/外置卷 FS、事件队列)
        └── crates/mule-engine (纯 Rust MTP 引擎：会话、目录、流式传输、跨卷移动、诊断)
              └── mtp-rs 0.43.1
```

- **引擎与界面解耦**：`crates/mule-engine` 不依赖任何界面框架，对外暴露异步命令与事件通道；所有 `mtp-rs` 类型在引擎边界内消化。
- **64 位 `location_id` 边界安全**：macOS USB `location_id` 可能超过 JavaScript `Number.MAX_SAFE_INTEGER`（$2^{53}-1$），`mule-native` 与前端之间统一使用十进制字符串传输。
- **代码质量约束**：工作区启用严格 Clippy lint（禁止 `unwrap`、`expect`、`panic!`、`todo!`、`println!` 等）。

## 环境准备

- macOS **14.0 及以上**（Apple Silicon 或 Intel）
- Rust `1.90+`（edition 2024）
- [Native Shell (`nsh`)](https://nsh.dev) `v0.11.1`

## 运行测试

所有自动化测试均使用虚拟设备夹具（`mtp-rs` 的 `virtual-device` 特性），**不会触碰真实 USB 设备、不会修改系统 `ptpcamerad` 状态、不会写入用户真实目录**：

```sh
# 引擎测试
cargo test -p mule-engine

# 应用类型检查与虚拟设备端到端测试
cd apps/mule
nsh check
MULE_TEST_VIRTUAL=1 nsh test
```

如需验证真机只读流程（连接、读取存储与 `/Books` 列表、输出诊断，不写设备）：

```sh
cargo run -p mule-engine --example real-device-readonly
```

## 打包与安装（本机自用）

```sh
cd apps/mule
# 打包并做 ad-hoc 签名；图标按 nsh.json 的 "icon" 自动嵌入
nsh package --target macos --sign -

# 安装到 /Applications
rm -rf /Applications/Mule.app && cp -R .nsh/out/Mule.app /Applications/Mule.app
```

`nsh package --target macos --sign -` 会按 `apps/mule/nsh.json` 的 `"icon"` 字段把 `design-demos/icons/mule-icon-1024.png` 转成应用图标嵌入 `Contents/Resources/AppIcon.icns` 并写入 `Info.plist` 的 `CFBundleIconFile`，同时以 `--sign -` 完成 ad-hoc 签名，无需手工复制图标或修改 `Info.plist`；`apps/mule/assets/mule.icns` 仅保留给外部工具需要 `.icns` 时使用。若省略 `--sign -` 生成未签名产物，可在安装前手动执行 `codesign --force --deep --sign - .nsh/out/Mule.app`。这类 ad-hoc 签名产物仅适合本机自用或测试，其他用户下载后仍可能被 Gatekeeper 拦截。

## CI 产物与 GitHub Releases

- **持续集成（`.github/workflows/ci.yml`）**：在 PR 与 `main` 推送（忽略纯文档改动）时运行引擎测试、`nsh check`、`nsh test`；`main` 推送及手动 `workflow_dispatch` 还会打包 ad-hoc 签名的 `Mule-macos-<arch>-<sha>.zip` 与 `.dmg`（连同 `.sha256`）并上传为 14 天工件。
- **自动发布（`.github/workflows/release.yml`）**：推送 `v*` 标签（例如 `git tag v0.1.0 && git push origin v0.1.0`）或手动触发 `workflow_dispatch` 时，CI 会自动执行全套检查、打包 `.zip` 与 `.dmg` 并创建 GitHub Release（附带未公证版本的 `xattr -cr /Applications/Mule.app` 安装说明）。
- 若要发布经 Apple 公证、双击零拦截的正式包，请使用下一节的 `scripts/release-macos.sh` 在本机使用 Developer ID 签名公证后替换或上传到对应 Release。

## 签名与 Apple 公证（公开发布）

公开发布给其他 macOS 用户双击免拦截运行时，需要付费 Apple Developer 账号与 `Developer ID Application` 证书。仓库已提供一键脚本 `scripts/release-macos.sh` 与 Hardened Runtime 权限文件 `scripts/entitlements.plist`（Native Shell 内置 QuickJS JIT，需开启 `com.apple.security.cs.allow-jit`）：

1. 首次在钥匙串保存 `notarytool` 凭证（不写入仓库）：
   ```sh
   xcrun notarytool store-credentials "mule-notary" \
     --apple-id "you@example.com" \
     --team-id "YOUR_TEAM_ID" \
     --password "xxxx-xxxx-xxxx-xxxx"
   ```
2. 执行签名、公证、装订票据并生成 Release 产物（输出到 `dist/`）：
   ```sh
   scripts/release-macos.sh \
     --sign "Developer ID Application: YOUR NAME (YOUR_TEAM_ID)" \
     --notary-profile "mule-notary" \
     --dmg
   ```
   也支持环境变量 `MULE_SIGN_IDENTITY` / `MULE_NOTARY_PROFILE`，以及 `--arch universal`、`--skip-notarize`、`--adhoc` 等参数（执行 `scripts/release-macos.sh --help` 查看完整用法）。
3. 将 `dist/` 下已公证并装订票据的 `.zip` / `.dmg` 及 `.sha256` 上传到 GitHub Releases。
