# 设计：驴马（lvma）引擎 lvma-engine

> 范围以 `prd.md` 为准（E1–E20）。本文定技术方案和契约。实现时发现这里写错了，先改这里再改代码。

## 1. 位置与依赖

```tree
lvma/
  Cargo.toml                  工作区，成员只有 crates/lvma-engine
  .gitignore                  /target
  crates/lvma-engine/
    Cargo.toml
    src/
      lib.rs                  公开 API：Engine 及其命令方法
      error.rs                Failure、FailureKind，从 mtp-rs 错误的转换
      model.rs                对外的数据类型，不含任何 mtp-rs 类型
      event.rs                Event
      engine.rs               运行时线程、命令分发、热插拔循环、会话表
      session.rs              一台设备的会话：打开、关闭、重连、列目录、设备端操作
      transfer/
        mod.rs                传输队列、任务模型、冲突处理、进度
        upload.rs
        download.rs
        tree.rs               展开本机目录树和设备目录树
      probe.rs                SystemProbe：只读地看系统状态
      diagnostics.rs          诊断与结论分类
      sort.rs                 自然排序
    tests/e2e/
      main.rs                 入口
      harness.rs              工件记录：每个场景登记检查项和实际结果
      scenarios.rs            AE1–AE13
    examples/real-device-readonly.rs   AE14、AE15
```

| 依赖 | 用途 | 说明 |
|------|------|------|
| `mtp-rs = "=0.43.1"` | 设备访问 | `virtual-device` 只在 `[dev-dependencies]` 里打开，产品构建不含它 |
| `tokio`（rt、sync、time、fs、io-util） | 引擎自己的运行时；锁、通道、定时 | 版本跟 mtp-rs 已用的保持一致，由 cargo 解析 |
| `futures` | 流式传输的适配 | |
| `sha2` | 可选的读回校验 | 只在打开 `verify` 时用 |
| `serde`、`serde_json`（derive） | 诊断导出、测试工件 | |

不引入日志框架、配置库、状态机库。首版用不上。

## 2. 线程与并发

- `Engine::new(probe)` 起一个线程，线程里跑一个单线程的 tokio 运行时（ED3）。所有设备访问都发生在这个线程上。
- 对外的方法是 `async fn`，内部把工作丢到这个运行时，调用方等到一个一次性的回执（ED2）。界面框架的运行时只要能 `await` 就能接。
- 每台已连接的设备有一个 `SessionHandle`，里面的设备对象被一把异步锁包着。规则（ED4）：
  - 短操作（列目录、读一段、缩略图、新建、重命名、删除、移动）拿着这把锁做完再放。
  - 传输不拿这把锁：上传/下载的流对象自己带 mtp-rs 的分窗机制和调用守卫，两窗之间让出设备，所以大文件传输中间可以列目录、看缩略图（G7）。第一版的设计写的是“传输每窗拿锁”，实现时按 mtp-rs 的实际机制改成这样，效果相同、少一层锁。
- 同一台设备不会有两个会话：会话表以 `DeviceKey` 为键，重复的连接请求返回已有的会话。
- 设备换口重插时位置会变：会话仍挂在界面手里的原键上，内部记着最新的位置，靠序列号认回同一台设备（`DeviceKey::same_device`）。

## 3. 对外契约

### 数据类型（`model.rs`）

| 类型 | 字段 | 说明 |
|------|------|------|
| `DeviceKey` | `location_id: u64`、`serial: Option<String>` | 认设备的依据。位置是系统在插入和拔出时都会报告的唯一字段（mtp-rs 热插拔文档） |
| `DeviceInfo` | `key`、`manufacturer`、`model` | |
| `StorageInfo` | `id: u32`、`description`、`free_bytes`、`total_bytes`、`is_writable` | |
| `ObjectRef` | `storage_id: u32`、`handle: u32`，常量 `ObjectRef::ROOT` | 设备上的一个对象。句柄只在当前会话里有效，会话断开后作废 |
| `Entry` | `object`、`name`、`is_folder`、`size`、`modified` | 目录里的一项 |
| `DeviceTimestamp` | 年月日时分秒、`offset_minutes: Option<i16>` | 设备写什么就给什么。多数设备不带时区（mtp-rs README），引擎不替它猜，显示时怎么处理由界面定（ED15） |
| `ListOptions` | `include_hidden: bool` | |
| `TransferOptions` | `conflict: ConflictPolicy`、`verify: bool` | `verify` 打开时上传后读回算哈希比对，默认关 |
| `ConflictPolicy` | `Overwrite`、`Skip`、`KeepBoth`、`Ask` | |
| `ConflictChoice` | `Overwrite`、`Skip`、`KeepBoth` | 回答询问时用 |

### 命令（`Engine` 的方法）

| 方法 | 返回 | 需求 |
|------|------|------|
| `subscribe()` | 事件接收端 | |
| `list_devices()` | `Vec<DeviceInfo>` | E1 |
| `connect(key)` | `SessionInfo`，含存储列表 | E2 |
| `disconnect(key)` | `()` | |
| `storages(key)` | `Vec<StorageInfo>`（刷新可用空间） | E4 |
| `list(key, folder, options)` | `Vec<Entry>`，已排序 | E5 |
| `thumbnail(key, object)` | `Option<Thumbnail>`：设备缩略图，或没有缩略图时文件开头 64 KiB | E6 |
| `read_range(key, object, offset, len)` | `Vec<u8>` | E21 |
| `create_folder(key, parent, name)` | `ObjectRef` | E14 |
| `rename(key, object, new_name)` | `()` | E14 |
| `delete(key, objects)` | `DeleteReport`：删了什么、还剩什么、为什么 | E14 |
| `move_objects(key, objects, destination, options)` | `MoveReport`，逐项说明走的是哪条路 | E15 |
| `copy_objects(key, objects, destination, options)` | `CopyReport`：设备复制或经本机中转；冲突策略同传输 | E22 |
| `upload(key, local_paths, destination_folder, options)` | `TransferId` | E7 |
| `download(key, objects, local_dir, options)` | `TransferId` | E7 |
| `cancel(transfer_id)` | `()` | E9 |
| `resolve_conflict(transfer_id, choice, apply_to_all)` | `()` | E16 |
| `diagnose()` | `Diagnostics`，可 `to_json()` | E17 |
| `rescan_devices()` | 重新枚举一次并返回列表 | E1 |

另外两个给测试用的入口：`Engine::with_probe(probe)` 换系统探针；`Engine::with_devices(probe, devices)` 把设备列表固定住、不再枚举真实 USB（离线演示也能用）。还有两个测试钩子：`set_test_chunk_delay_ms`（给每个数据块加延时，测取消和断开）和 `set_test_place_faults`（让移动跳过设备端移动或复制、或在复制后不删源，测跨存储移动的三级路径）。产品里它们默认不起作用。

所有会失败的命令返回 `Result<T, Failure>`。

`copy_objects` 的路径：目标无冲突时交设备 `copy_object`；设备不支持复制时经本机中转（`relay_copy`，源不动）；“保留两者”因设备复制不能改名，副本经本机中转按新名字写入。

### 事件（`event.rs`）

| 事件 | 何时 |
|------|------|
| `DevicesChanged { devices }` | 设备列表变化（热插拔监听触发） |
| `SessionChanged { key, state }`，`state` 为 `Connecting`、`Ready`、`Disconnected { reason }` | 会话状态变化 |
| `StoragesChanged { key }` | 设备报告存储增减或容量变化 |
| `DirectoryChanged { key, storage_id }` | 设备报告对象增删改。引擎不猜是哪个文件夹，界面对当前文件夹重新列一次 |
| `TransferProgress(TransferProgress)` | 节流后发出 |
| `ConflictRaised { transfer_id, item, existing_name }` | 策略是“先问我”时 |
| `TransferFinished(TransferReport)` | 传输结束（完成、取消或失败） |

事件走无界通道：状态类事件不能丢，进度类事件靠节流控制数量。

### 失败（`error.rs`）

`Failure { kind: FailureKind, detail: String }`。`detail` 是给排查看的英文技术细节，面向用户的文案由界面按 `kind` 写。

| `FailureKind` | 触发 |
|------|------|
| `DeviceAbsent` | 要连的设备不在列表里，或连接过程中消失 |
| `OccupiedByApp { holder }` | `is_exclusive_access()` 为真，且诊断没看到守护进程占着 |
| `DaemonHoldsDevice` | `is_exclusive_access()` 为真，且诊断看到 `ptpcamerad` 在运行 |
| `NotFileTransferMode` | 没有任何 MTP 设备，但系统里有一台带 ADB 接口、没有 MTP 接口的 USB 设备 |
| `DeviceRefused` | 设备对请求回了错误（拒绝访问、不支持、重名、句柄失效等），细节在 `detail` |
| `StorageFull` | 设备报空间不够 |
| `Cancelled` | 被取消 |
| `Disconnected` | 会话断了（拔线、休眠、设备重启） |
| `TimedOut` | 超过超时没有回应 |
| `LocalIo` | Mac 上读写失败 |
| `NameConflict` | 移动或新建时目标已有同名条目且策略不允许继续 |
| `InvalidName` | 名字不合法：空的、超过 254 个字符、含 `/` 或空字符、`.` 或 `..` |

mtp-rs 的错误按它的变体映射（`ExclusiveAccess`、`AlreadyExists`、`StorageFull`、`Disconnected`、`Timeout`、`Cancelled`、`Unsupported`、`AccessDenied`、`NoDevice`、`StaleHandle` 等），其余归 `DeviceRefused`。

## 4. 关键流程

### 会话（`session.rs`、`engine.rs`）

1. `connect(key)`：确认设备在列表里 → 打开 → 读设备信息和存储 → 建会话 → 发 `Ready`。
2. 热插拔循环：离开的设备如果正连着，把它标记为断开、取消它的传输、发 `Disconnected`；进行中的设备调用会自己以断开失败。
3. 同一个 `DeviceKey` 再次到达：自动重连并发 `Ready`（E3）。重连最多隔 500 毫秒试一次，不设上限，直到界面主动断开。
4. 设备事件循环：每台连着的设备持续读 `next_event()`，翻译成 `StoragesChanged`、`DirectoryChanged`；读到断开就按第 2 步处理。

### 列目录（E5）

`list_objects` 取回后：过滤隐藏项（按选项）→ 排序（文件夹在前，名称按自然顺序、不分大小写，`sort.rs`）→ 转成 `Entry`。不做缓存。自然排序按 Unicode 码点比较数字段，不依赖系统区域设置，保证同样的目录每次顺序相同。

### 传输（`transfer/`）

一个传输的步骤：

1. **展开**（`tree.rs`）：把界面给的路径展开成有序的任务清单。上传：本机遍历，文件夹对应“建文件夹”任务，文件对应“上传”任务；下载：设备遍历，同理。一次展开完，后面不再边走边发现，进度才有确定的总数。
2. **逐个执行**：一次只跑一个任务（设备本来就只能一次做一件事）。文件夹任务直接做；文件任务进入上传或下载流程。
3. **冲突**（E16）：做每个任务之前查目标文件夹有没有同名条目（不分大小写）。按策略处理；策略是 `Ask` 时发 `ConflictRaised`，然后等 `resolve_conflict`。`apply_to_all` 把这次传输的策略改成回答的那一个。保留两者时的新名字和 Finder 一致：`名字 (2).扩展名`，从 2 起取第一个没用过的序号；没有扩展名的加在末尾；文件夹同样处理。
   移动的保留两者在**源处先改名再挪**：直接挪过去会让设备的移动把目标里已有的同名条目盖掉（mtp-rs 的教训，G7）。
4. **进度**（E8）：每完成一窗更新计数；距上次发出不足 100 毫秒就不发。速度取最近 2 秒的滚动窗口（ED16）。任务清单展开完时总字节已知。
5. **结束**：发 `TransferReport`，逐项列出完成、跳过、失败（E13）。

| 环节 | 做法 | 需求 |
|------|------|------|
| 上传 | `NewObjectInfo` 带上本机修改时间；上传后 `get_object_info` 核对大小；`verify` 打开时再读回算 SHA-256 | E11、E12 |
| 上传中断 | 拿到 `UploadError::partial` 的句柄就删除；删不掉写进结果 | E10 |
| 下载 | 写到 `<目标>/<文件名>.lvma-part`，成功后改成正式名字；中断或失败就删掉临时文件 | E10 |
| 取消 | 传输有一个取消标志；下载调 `cancel()`，上传在进度回调里返回中断；队列在下个任务开始前检查标志 | E9 |
| 断开 | 任何一步收到 `Disconnected`：整个传输以断开结束，不等重试 | E3 |

### 移动（`session.rs`、`transfer/relay.rs`，E15）

1. 目标和源在同一个存储：`move_object`。
2. 不同存储，先试 `move_object` 带目标存储。
3. 设备不支持移动：`copy_object` 到目标存储（mtp-rs 自己会拒绝同名）→ `get_object_info` 核对大小 → 删除源。
4. 设备连复制也不支持：经本机中转（`relay_move`）：下载到系统临时目录下的 `lvma-relay-<pid>-<纳秒>/` → 上传到目标 → 核对大小 → 删除源 → 删临时目录。文件夹递归处理。
5. 任何一步失败：源文件不动。只有“复制成功但删除源失败”这一种情况会两边都有，报告里写明。

`MoveOutcome::Moved { route, name }` 里写明走了哪条路（同存储、设备端移动、设备端复制、经本机中转）。虚拟设备上四条路都测过（AE8）；真机 BOOX 上跨存储移动没有测（G8）。

### 删除文件夹（E14）

用显式栈做后序删除（不递归）：先列内容、逐个删，最后删文件夹自己。中途失败就停，`DeleteReport` 写明已删的和剩下的。

### 断开与重连（E3）

- 设备事件循环每 500 毫秒看一次要不要停；USB 后端的 `Timeout` 表示“这一轮没事件”，不是断开；只有 `Disconnected`/`DeviceReset` 才把会话标成断开。
- 设备从列表里消失（热插拔监听，或界面调 `rescan_devices`）：会话标成断开、发出 `SessionChanged::Disconnected`、取消它的传输；被这样停下的传输，报告的结果改成 `Disconnected`（即使它是因为取消标志停的）。
- 同一台设备（位置或序列号对上）再次出现：每 500 毫秒试一次重连，连上后发 `Ready`，界面手里的会话键不变。
- 设备报告的对象、存储变化翻成 `DirectoryChanged`、`StoragesChanged` 事件；事件循环遇到设备不支持事件之类的错误就安静退出，不断开会话。

### 缩略图（E6）

`thumbnail(handle)`；设备说没有缩略图时读文件开头 64 KiB 作为兜底（S4 的探针走过这条路）；还失败就返回 `None`。

## 5. 诊断（`diagnostics.rs`、`probe.rs`）

`SystemProbe` 是个trait，两个实现：

- `RealSystemProbe`：跑 `ioreg` 和 `launchctl print gui/<uid>/com.apple.ptpcamerad`，都是只读命令。不跑 `launchctl disable/enable`、不跑 `pkill`（E18、C2）。
- 测试里的 `RecordingProbe`：返回预设状态，并记下被调用的次数和命令，用来断言“没有执行过系统命令”。

| 方法 | 读什么 |
|------|------|
| `mtp_interface_owner()` | `MTP@0` 的 `UsbExclusiveOwner` |
| `daemon_state()` | `ptpcamerad` 是否在运行、`runs`、`last exit code` |
| `usb_devices()` | 每台 USB 设备的厂商名、产品名、接口类，用来识别“有 ADB 接口、没有 MTP 接口”的安卓设备 |

| 结论 | 条件 |
|------|------|
| `NoDevice` | 没有 MTP 设备，也没有疑似安卓设备 |
| `NotFileTransferMode` | 没有 MTP 设备，有疑似安卓设备 |
| `Ready` | 有 MTP 设备，接口没有被占 |
| `OccupiedByApp` | 接口被占，占用者不是守护进程，守护进程也没在运行 |
| `DaemonHoldsDevice` | 守护进程在运行，或占用者是守护进程 |

诊断 JSON 的字段（待定项之一，在此定下）：`generated_at`、`devices`（每个含 key、厂商、型号）、`mtp_interface_owner`、`daemon`（`is_running`、`runs`、`last_exit_code`）、`usb_devices`、`verdict`。

## 6. 测试方式

- `tests/e2e` 是一个普通的集成测试目标，不引第三方测试框架。`harness.rs` 提供：登记场景、登记检查项（描述、期望、实际、是否通过）、把结果写成 `report.json` 和 `report.md`。
- 每个场景自己建虚拟设备：夹具放在 `target/e2e/<运行编号>/data/`，场景结束就删。
- 故障注入用 mtp-rs 虚拟设备自带的钩子（`mtp_rs::virtual_device` 的 fault-injection），用来做“设备拒绝跨存储移动”“复制到一半出错”“传输中途设备消失”。
- 不在设备上留下任何东西：每个场景结束前检查虚拟设备根目录回到初始状态。

## 7. 决策索引与权衡

### 决策索引

| 编号 | 决策 | 在哪一节 |
|------|------|------|
| ED1 | 工作区只有 `crates/lvma-engine` 一个成员，依赖表见第 1 节 | 1 |
| ED2 | 对外是 `async fn` 命令，内部丢到引擎的运行时，调用方等一次性回执 | 2、3 |
| ED3 | 一个线程、一个单线程 tokio 运行时，所有设备访问都在它上面 | 2 |
| ED4 | 设备对象由一把异步锁包着；短操作全程持锁，传输只在读写设备的瞬间持锁 | 2 |
| ED15 | 设备时间原样透传，不换算时区 | 3 |
| ED16 | 速度取最近 2 秒的滚动窗口 | 4 |
| ED17 | 测试是普通集成测试目标加自己的工件记录，不引第三方测试框架 | 6 |
| ED18 | 热插拔靠 `watch_devices` 监听真实 USB；虚拟设备和错过的热插拔事件靠 `rescan_devices()` 显式触发，不轮询 | 4、6 |
| ED19 | 测试用 `with_probe`、`with_devices`（固定设备列表）和两个测试钩子把系统状态和环境隔开 | 3、6 |
| ED20 | 传输的冲突、进度、取消、结果在 `transfer/` 里统一处理，移动复用同一套冲突处理 | 4 |
| ED21 | 设备时间到本机文件时间的转换用 jiff 的本地时区；上传时把本机时区的墙上时间带给设备 | 4 |

### 权衡

| 决定 | 放弃了什么 | 为什么这样选 |
|------|------|------|
| ED3、ED4：自己起线程和运行时，不做成立即可用的异步库 | 调用方多一层 `await` | 三种界面都能接；可以脱离界面测试（父任务 D2） |
| 传输清单一次展开 | 列很大的目录树前要等一下 | 进度总数确定；任务顺序可控。用户不追求速度（G1） |
| ED15：设备时间原样透传，不换算 | 界面要多做一步格式化 | 设备不带时区，引擎猜错比不猜更糟 |
| 冲突时每次列目标文件夹 | 多一次设备往返 | mtp-rs 的教训：让设备决定同名覆盖会把文件写坏（G7） |
| ED17：测试不引第三方框架 | 少一些现成的断言和报告 | 工件格式是自己定的，几十行就够；少一个依赖 |
| ED21：加 jiff 依赖 | 多一个依赖 | 本机时区要正确换算；mtp-rs 的命令行工具也用它 |
| 不做守护进程自动处理 | R9 的“至多一次操作”在这类占用上还做不到 | 用户决定先做 app（G1）；BOOX 上不存在这个问题（G3） |
| 不引日志框架 | 排查时只有诊断和测试工件 | 首版够用；需要时再加 |

## 8. 约定（写代码时遵守）

- 公开类型都在 `model.rs`、`event.rs`、`error.rs`。枚举和带字段的结构体一律标 `#[non_exhaustive]`：以后加变体、加字段不会破坏界面层。
- 模块内部不出现 `pub`，只从 `lib.rs` 导出。
- 时间和大小带单位后缀：`_ms`、`_bytes`、`_bps`；布尔值 `is_`、`has_`、`should_`。
- 工作区开了这些 clippy 拒绝项：`unwrap_used`、`expect_used`、`panic`、`todo`、`unimplemented`、`dbg_macro`、`print_stdout`、`print_stderr`；测试和示例文件开头用 `#![allow(...)]` 放开需要的那几项。
- 有业务含义的数字和字符串是常量：节流间隔、速度窗口、临时文件后缀、重连间隔、缩略图兜底读取的字节数。
- 函数超过 40 行要拆，缩进不超过 4 层，前置条件先返回。
- 不写 `unsafe`，不 `unwrap()` 外部输入：设备和文件系统的结果都走 `Failure`。
- 测试只在 `tests/e2e` 和 `examples/` 里，不为单个函数写单元测试（C5）。
