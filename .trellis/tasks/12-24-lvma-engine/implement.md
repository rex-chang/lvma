# 执行计划：驴马（lvma）引擎 lvma-engine

> 需求在 `prd.md`（E1–E20、AE1–AE15），方案在 `design.md`。

## 顺序

每个阶段先把那个阶段的端到端场景写出来，再写让它们通过的代码；阶段结束时跑一遍全部场景。每个阶段单独可以停下来，代码都能构建、已写的场景都通过。

### 阶段 A：骨架与测试骨架（已完成）

- [x] 根目录建工作区 `Cargo.toml`（成员只有 `crates/lvma-engine`）和 `.gitignore`（`/target`）。
- [x] `crates/lvma-engine` 的 `Cargo.toml`：`mtp-rs = "=0.43.1"`，`virtual-device` 只放进 `[dev-dependencies]`；其余依赖按 `design.md` 第 1 节。`cargo generate-lockfile` 锁定。
- [x] `model.rs`、`event.rs`、`error.rs`：对外的类型和失败种类。
- [x] `lib.rs` 里 `Engine::new` 起线程和运行时，`subscribe()` 能拿到事件。
- [x] `tests/e2e`：`harness.rs` 能登记场景和检查项，把结果写成 `report.md` 和 `report.json` 到 `target/e2e/<运行编号>/`。第一个场景“引擎能启动并释放”跑通。

### 阶段 B：发现与连接（已完成）

- [x] 先写场景：AE1（注册和注销虚拟设备各 2 秒内有事件）、AE2（连接得到两个存储；连不存在的设备得到 `DeviceAbsent`）。
- [x] `engine.rs`：热插拔循环（`watch_devices`）、会话表、`connect`、`disconnect`、`list_devices`。
- [x] `session.rs`：打开设备、读设备信息和存储、关闭。
- [x] 最早要确认的一件事：单线程 tokio 运行时上 nusb 的事件能不能正常驱动（探针里用的是多线程运行时）。不行就改成多线程运行时并保持“设备访问仍走同一把锁”。

### 阶段 C：目录与缩略图（已完成）

- [x] 先写场景：AE3（乱序的 2000 项目录：文件夹在前、自然顺序、隐藏项开关、两次顺序相同）、AE5（4.1 GB 稀疏文件的大小和越过 4 GB 的读取）。
- [x] `sort.rs`：自然排序，不分大小写。
- [x] `list`、`thumbnail`；设备事件循环发出 `StoragesChanged`、`DirectoryChanged`。

### 阶段 D：设备端操作（已完成）

- [x] 先写场景：AE8（新建、重命名、删除非空文件夹；同存储移动；跨存储移动的三条路和中途失败时源文件还在）。
- [x] `create_folder`、`rename`、`delete`、`move_objects`（三级路径见 `design.md` 第 4 节）。
- [x] 查清 mtp-rs 虚拟设备的故障注入钩子怎么用，AE8 靠它。

### 阶段 E：传输（已完成）

- [x] 先写场景：AE4（文件夹树往返，SHA-256、进度单调、修改时间保留）、AE6（两个方向的取消，没有残片）、AE7（三种冲突策略和“先问我”）、AE13（混合结果的报告）。
- [x] `transfer/tree.rs`：展开本机目录树和设备目录树。
- [x] `transfer/upload.rs`、`transfer/download.rs`：带修改时间的上传、大小核对、临时文件、残片清理。
- [x] `transfer/mod.rs`：队列、冲突、进度节流和速度窗口、`cancel`、`resolve_conflict`、`TransferReport`。

### 阶段 F：断开、恢复与并发（已完成）

- [x] 先写场景：AE9（传输中途设备消失后自动重连）、AE12（传输中释放引擎 3 秒内返回）、AE11（20 个并发命令）。
- [x] 断开处理、自动重连、释放时的收尾。

### 阶段 G：诊断（已完成）

- [x] 先写场景：AE10（假探针的四种状态，各自结论正确，没有执行系统命令）。
- [x] `probe.rs`（trait、真实实现、测试用的记录实现）、`diagnostics.rs`、`diagnose()`、`to_json()`。
- [x] 连接失败时用诊断区分 `OccupiedByApp` 和 `DaemonHoldsDevice`（`error.rs`）。

### 阶段 H：收尾（已完成）

- [x] `cargo fmt --all --check`、`cargo clippy --workspace --all-targets -- -D warnings` 通过。（2026-12-24 15:05）
- [x] `examples/real-device-readonly.rs`，在 BOOX 上跑 AE14（只读）。（15:02 通过，日志 `e2e/ae14-boox-readonly.log`。）
- [ ] 和你约时间做 AE15（开着 OpenMTP 取诊断）。（未做：要用户开一下 OpenMTP。）
- [x] 把 `design.md` 里实现时定下的东西（JSON 字段、速度窗口）和实际代码对一遍，改文档。（已同步：锁语义、`read_range`、`InvalidName`、`same_device`、测试钩子、ED18–ED21。）
- [x] 向父任务汇报：哪些 AE 通过、真机结果、没做的和原因。

## 先列出的失败方式

写代码之前先写下它可能怎么坏。每个场景对应下面的一条或几条，端到端测试就是冲着它们写的。

| # | 可能怎么坏 | 由哪个场景守住 |
|---|------|------|
| 1 | 连接时接口已被别的程序占着，界面只看到一句“失败” | AE10、AE15 |
| 2 | 设备拔出时传输还在跑，界面一直转圈 | AE9 |
| 3 | 取消之后要等很久，或者留下半个文件 | AE6 |
| 4 | 上传中断，设备上留下看起来完整的文件 | AE6 |
| 5 | 同名文件被悄悄覆盖，或者被设备写坏（mtp-rs 的 #59） | AE7 |
| 6 | 跨存储移动复制到一半出错，源文件没了 | AE8 |
| 7 | 删除非空文件夹中途失败，不说明还剩什么 | AE8 |
| 8 | 目录顺序每次不一样，界面上的条目乱跳 | AE3 |
| 9 | 两个命令同时到设备上，报“设备忙”或把句柄用串 | AE11 |
| 10 | 设备拒绝重命名（只读存储），会话坏掉再也用不了 | AE8 |
| 11 | 超过 4 GB 的文件大小被截断成 32 位，后半截读不到 | AE5 |
| 12 | 上传后修改时间变成上传那一刻 | AE4 |
| 13 | 设备不在文件传输模式，界面说“没有设备” | AE10 |
| 14 | 引擎被释放时线程不退出，应用关不掉 | AE12 |
| 15 | 进度事件发得太密，界面卡；或者倒退 | AE4 |
| 16 | 冲突时选了“本次全部应用”，后面还在问 | AE7 |
| 17 | 传输报告只给一句“完成”，不说明哪些跳过、哪些失败 | AE13 |
| 18 | 设备报告目录变了，界面不知道，还显示旧内容 | AE3（附带 `DirectoryChanged`） |

## 验证命令

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test -p lvma-engine --test e2e -- --nocapture     # 结束时打印工件目录
cargo run -p lvma-engine --example real-device-readonly  # 真机，只读
```

端到端只在虚拟设备上跑：不碰 USB、不碰守护进程、不写用户文件。夹具和工件都在 `target/e2e/` 下。

## 风险点

| 风险 | 在哪一步暴露 | 对策 |
|------|------|------|
| 单线程运行时上 nusb 的事件驱动不正常 | 阶段 B 的第一个场景 | 改用多线程运行时，设备访问仍走同一把锁 |
| 下载的两窗之间锁是否真的空着（列目录能否穿插） | 阶段 E、F | 用 `download.holds_session()` 判断；穿插不成立就退成“传输时列目录排队”，并写进父任务 `design.md` |
| 虚拟设备的故障注入覆盖不了要的场景 | 阶段 D、F | 先读 `mtp_rs::virtual_device` 的钩子；实在不够的场景降级成“真机手动验证”并记录 |
| 4.1 GB 稀疏文件在某些文件系统上不稀疏 | 阶段 C | 夹具建在 `target/` 下（APFS 支持）；建完检查实际占用，不满足就跳过并在工件里写明 |
| 真机行为和虚拟设备不同（跨存储移动走哪条路） | 阶段 H | `MoveReport` 记录走了哪条路；真机上只读验证，写入留给 app 的验收 |

## 回滚点

- 仓库里现在没有产品代码。每个阶段结束时工作区都能构建、场景都通过，可以停在任意一个阶段。
- 所有产物都在 `target/`（已被忽略）和 `crates/lvma-engine/` 里；整个删掉不影响 spike 的结论和文档。
- 不会改动系统状态：引擎不含 `launchctl disable`、`pkill`；测试不接触真实设备。

## `task.py start` 之前的检查

- [x] 你看过本任务最终的规划摘要并明确批准。
- [x] `prd.md`、`design.md`、`implement.md` 齐备（已齐备）。
- [x] `implement.jsonl`、`check.jsonl` 有真实条目：本任务的 `design.md`，父任务的 `design.md` 和 `research/2026-12-24-tech-scan.md`，四份 spike 报告。
- [x] `.trellis/spec/` 目前是空模板（属于任务 00-bootstrap-guidelines）。本任务按内联方式做，编码约定以 `design.md` 第 8 节和全局 `AGENTS.md` 为准，不依赖 spec。
- [x] 会话标识：命令前显式设 `TRELLIS_CONTEXT_ID=01a2a64a-19f6-7283-b5ff-6dffa0226a6a`。
