# S2 报告：守护进程处理对比

> 骡子（lvma）spike，2026-12-24。

## 结论

**在这台 BOOX 上，`ptpcamerad` 没有认领设备。** 设备以文件传输模式重新枚举后的 28 秒里采样 4 次，守护进程一次都没有启动。所以守护进程的两种处理机制对这台设备没有用武之地；机制对比要换一台标准 MTP 类的安卓手机才能做。

两种机制（A、B）都没有跑：机制 A 没有授权，而且在这台设备上没有需要它解除的占用。

用户 14:06 决定：这一项先不做，先把 app 做出来。引擎首版对守护进程只做检测和说明。下面的“剩余步骤”留作以后想做时的现成方案。

### 第 0 步的正式结果（2026-12-24 13:51:38–13:51:51）

原始输出在 `spike/s2-step0-after-mtp.txt`。条件：SwiftMTP 和 OpenMTP 都已退出；经你授权用 `adb shell svc usb setFunctions mtp` 把设备切到文件传输，13:51:23 前后重新枚举（`idProduct` 回到 `0x4EE2`，`MTP@0` 节点出现，接口类 255/255/0）；采样在任何程序打开 MTP 接口之前；spike 没有执行过 `launchctl` 或 `pkill`。

| 采样 | 距重新枚举 | `MTP@0` 占用者 | `ptpcamerad` 进程 | `state` | `runs` | `last exit code` |
|------|------|------|------|------|------|------|
| 13:51:38 | 约 15 秒 | 空 | 无 | not running | 1 | 0 |
| 13:51:42 | 约 19 秒 | 空 | 无 | not running | 1 | 0 |
| 13:51:47 | 约 24 秒 | 空 | 无 | not running | 1 | 0 |
| 13:51:51 | 约 28 秒 | 空 | 无 | not running | 1 | 0 |

`runs` 始终是 1，和 12:56 的基线一样：从基线到现在，launchd 没有启动过它。

### 适用范围

- 只对这台设备成立：BOOX Leaf3，MTP 接口是厂商自定义类，mtp-rs 靠接口字符串识别。
- 只说明“插入后 28 秒内没有认领”。PRD 的 F6 来自标准 MTP 类设备上的经验，那类设备上 `ptpcamerad` 的行为要用一台安卓手机重新观察。
- 今天 08:31 到 10:03 `ptpcamerad` 在这台 Mac 上运行过，客户端是“预览”，所以它本身是能工作的。

### 第一次观察（2026-12-24 13:47:02–13:47:12，不构成结论）

原始输出在 `spike/s2-step0-after-replug.txt`。条件：SwiftMTP 和 OpenMTP 都已退出，用户重新插拔了 BOOX，采样在任何程序打开设备之前，spike 没有执行过 `launchctl` 或 `pkill`。结果同样是 `state = not running`、`runs = 1`、`last exit code = 0`，但设备当时不在文件传输模式，所以不能据此下结论：

| 采样 | `ptpcamerad` 进程 | `state` | `runs` | `last exit code` |
|------|------|------|------|------|
| 13:47:02 | 无 | not running | 1 | 0 |
| 13:47:07 | 无 | not running | 1 | 0 |
| 13:47:12 | 无 | not running | 1 | 0 |

与 12:56 的基线完全一致：守护进程没有被启动过。

**但这次观察不能回答“守护进程会不会认领 BOOX”**，因为设备这时不在文件传输模式：

- 重新插拔后，BOOX 以 **accessory + ADB** 模式枚举：`idProduct` 是 11521（`0x2D01`），不再是之前的 20194（`0x4EE2`，MTP + ADB）。接口名是 `Android Accessory Interface@0` 和 `@1`，IORegistry 里没有 `MTP@0` 这个节点。
- 只读读取设备属性（`adb shell getprop`）：`sys.usb.config` 和 `sys.usb.state` 都是 `accessory,adb`，`persist.sys.usb.config` 是 `adb`，`dumpsys usb` 里 `current_functions=ACCESSORY`、`screen_unlocked_functions=MTP`。
- Mac 上有一个 adb 服务（pid 88996，13:45:47 启动）持有这台设备的用户客户端；`adb devices -l` 显示设备已授权，型号是 BOOX Leaf3（`BENGAL-IDP` 是它的代号），Android 11（SDK 30）。
- Android 进入 accessory 模式通常要由主机一方的程序发起。是哪个程序把它切过去的，没有确认。

所以 `mtp-rs devices` 这时返回空列表是正常的：没有 MTP 接口可认。切换模式后的正式观察见上文。

## 剩余步骤（换一台标准 MTP 类的安卓手机）

第 0 步在 BOOX 上已经有了答案。剩下的步骤按原计划执行，设备换成一台标准 MTP 类（接口类 6/1/1）的安卓手机，PRD 的验收本来就要求另加一台手机。手机插入后先重复第 0 步的只读观察：守护进程会不会运行并占住接口。会的话再往下做；不会的话 S2 整体可以关闭，守护进程处理降为“检测到占用时提示”。

### 第 1 步：基线

`launchctl print gui/$UID/com.apple.ptpcamerad` 存入 `spike/s2-baseline.txt`。当前基线（12:56）是 `state = not running`、`runs = 1`、`last exit code = 0`。

### 第 2 步：机制 B（优先，不改守护进程；需要你同意对手机做 USB 重新枚举）

连接失败时让设备重新枚举，然后立即重连。不执行 `launchctl`，不结束任何进程。20 次插拔，每次记录：是否成功、从插入到连上的耗时。

重新枚举的做法已经从源码里查清（nusb 0.2.9、mtp-rs 0.43.1，都在本机的 cargo 缓存里）：

- **机制 B 的调用是 `nusb::Device::reset()`**。它在 macOS 上执行的是 IOKit 的 `USBDeviceReEnumerate(0)`，也就是让设备重新枚举（相当于一次软拔插）。nusb 没有公开 `detach_and_reattach`，implement.md 里写的那个名字不存在，已更正。
- **调用前提**：nusb 要求先独占打开这台 USB 设备。`ptpcamerad` 占着 MTP 接口时还能不能打开设备本身，是 S2 要回答的第一个问题。
- **CLI 的 `reset` 不是重新枚举**。它先认领 MTP 接口，再发 PTP 的传输层复位；接口被占时这一步就会失败。它的帮助里警告在安卓上可能让 MTP 功能失效到重新插拔为止，这个风险属于传输层复位，不能直接套到重新枚举上，但也不能排除。

### 第 3 步：机制 A（需要你明确授权，会临时改系统状态）

每次：`launchctl disable gui/$UID/com.apple.ptpcamerad` → `pkill -9 -x ptpcamerad` → 连接 → `launchctl enable gui/$UID/com.apple.ptpcamerad`。20 次插拔，同样记录成功与否和耗时。结束后比对基线。

另做 5 次“处理完不恢复就直接结束进程”，再启动一次探针，确认启动时的兜底恢复能把状态改回启用。

**授权范围**：临时停用并结束当前用户（`gui/501`）的 `com.apple.ptpcamerad`，不需要管理员权限；每次结束立即恢复；全部结束后与基线比对。期间“照片”和“图像捕捉”连不上设备。

### 第 4 步：收尾

恢复守护进程，重新执行基线命令并比对。任何一步异常，手工执行 `launchctl enable gui/$UID/com.apple.ptpcamerad`。

## 本机的旁证（2026-12-24，只读查看系统日志）

- `ptpcamerad` 今天 08:31 到 10:03 运行过，客户端是“预览”（`com.apple.Preview`），10:03:24 随客户端断开而退出。说明它在这台 Mac 上确实会随 PTP 设备启动。
- 11:43:41 有一个路径为 `/private/tmp/ptpcamerad` 的进程被启动，0.5 秒后被系统以 `SIGKILL (Code Signature Invalid)` 结束；11:43:52 另有进程在审计会话 100146（不是图形登录会话的 100021）里执行了 `launchctl list` 和 `launchctl print`。当时 SwiftMTP 正在前台使用（11:43:31 到 11:43:51 有它的活动）。
- 这发生在本次 spike 开始（12:20）之前，不是 spike 做的。现在 `/tmp/ptpcamerad` 和用户级的 LaunchAgent 里都没有留下东西，来源没有确认，已向用户询问。
- 对 lvma 的含义：除了 A、B，本机还出现过第三种做法（用一个签不了名的替身挡住守护进程）。它依赖系统的签名检查去结束进程，行为不可控，不采用。

## 通过标准（不变）

至少一种机制 20 次全部成功；机制 A 恢复后状态回到启用，启动兜底能修复未恢复的情况。
