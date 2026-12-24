# S1 报告：真机连通（BOOX，只读）

> 驴马（lvma）spike，2026-12-24。只读设备，没有写入任何文件，没有碰守护进程。

## 结论

**核心部分成立。** mtp-rs 0.43.1 能在真实的 BOOX Leaf3 上连接、读出两个存储和容量、列目录。两件事这台设备上做不了，挪到 S3：下载比对哈希，以及“上千条目的目录”（它上面最大的目录只有 149 项）。

首次连接时接口的占用者是空的，`ptpcamerad` 没有运行。

## 过程

| 时间 | 事件 |
|------|------|
| 13:35 之前 | SwiftMTP（pid 50249）一直占着 `MTP@0`，探针脚本检测到占用就退出 |
| 13:46 | 你退出 SwiftMTP 并重新插拔。设备以 accessory + ADB 模式枚举（`idProduct` `0x2D01`），没有 MTP 接口 |
| 13:51:23 | 经你授权，`adb shell svc usb setFunctions mtp` 把设备切到文件传输，`sys.usb.state` 变成 `mtp,adb`，重新枚举为 `idProduct` `0x4EE2` |
| 13:51:38–13:51:51 | 打开设备之前采样 4 次守护进程状态（S2 第 0 步，结果见 S2 报告） |
| 13:52 | 运行 `spike/s1-readonly.sh`（修了两处脚本错误后完整跑通） |

## 结果

原始输出在 `spike/s1-out/s1-raw.txt`；目录清单在同目录的 `s1-ls-*.txt` 里，含文件名，只留在本地。

| 项 | 结果 |
|----|------|
| 枚举 | `devices --json`：ONYX `BENGAL-IDP _SN:<DEVICE_SN>`，`vendor_id` 6353，`product_id` 20194，`speed` `High`，`match_reason` `interface_string` |
| 打开 | `doctor -v`：`open: ok (ONYX Leaf3)` |
| 设备自报 | `info`：`ONYX Leaf3`，`supports rename: true`。`adb getprop`：型号 Leaf3，Android 11（SDK 30） |
| 能力位 | upload、delete、rename、move、copy、mkdir、partial_download、thumbnails、events、windowed_upload 全部为 true |
| 存储数 | 2 |
| 存储 0 | 内部共享存储空间（`00010001`）：可用 6,584,213,504，总容量 24,607,813,632 字节，可读写。折合 6.6 GB / 24.6 GB |
| 存储 1 | boox（`00020001`）：可用 104,674,623,488，总容量 126,372,282,368 字节，可读写。折合 104.7 GB / 126.4 GB |
| 存储 2 | 不存在（退出码 5），符合预期 |
| 可写目录提示 | 两个存储都是 Download、Documents、Music、Pictures、Audiobooks、Podcasts |
| 根目录条目数 | 存储 0：38；存储 1：20 |
| `/Books` | 存储 1：149 项（144 个文件、5 个文件夹），用时 0.162 秒；存储 0 上的同名目录只有 4 项，0.090 秒 |
| 守护进程 | 步骤前后都是 `state = not running`、`runs = 1`、`last exit code = 0` |
| 接口占用者 | 步骤前后 `UsbExclusiveOwner` 都为空 |

容量与你之前那张 SwiftMTP 截图里显示的数字一致（可用 6.6 GB / 104.7 GB，总计 24.6 GB / 126.4 GB）。两个程序读的是同一台设备，这不是来自设备系统设置的独立核对。

## 目录规模的实测

为了找“上千条目的目录”，只读地列了两个存储根目录下的全部 54 个文件夹（共 6 秒），以及 `/Books` 下的 5 个子文件夹（1 秒）。明细在 `spike/s1-out/s1-root-dir-counts.txt` 和 `s1-books-subdir-counts.txt`。

| 规模 | 文件夹数 |
|------|------|
| 1000 项以上 | 0 |
| 300–999 项 | 0 |
| 50–299 项 | 3（最大的是 `/Books`，149 项） |
| 50 项以下 | 51 |

单次列举的用时：149 项 151 毫秒，85 项 130 毫秒，14 项 97 毫秒，空目录 152 毫秒。

`[INFERENCE]` 用时和条目数基本无关，说明开销主要在每次 CLI 调用都要新开会话，而不是列目录本身。引擎持有一个长会话就不会有这部分开销。这一点没有单独验证。

## 对照通过标准

| 标准（design.md 第 4 节） | 结果 |
|------|------|
| 两个存储都出现且容量与设备一致 | 成立 |
| 上千条目可列 | **这台设备上没有这样的目录**，无法在现有内容上验证。虚拟设备上列过 2000 项（258 毫秒，内存文件系统），界面探针上跑过 5000 行 |
| 下载文件哈希一致 | **没做**。CLI 没有算远端哈希的命令，要用“上传再下载”的方式，属于写入，挪到 S3 |
| 记录首次连接时接口的占用者 | 已记录：没有占用者，`ptpcamerad` 没有运行 |

## 新事实

- **设备的 USB 模式会变。** 退出 SwiftMTP 后重新插拔，BOOX 以 accessory + ADB 枚举，而不是 MTP + ADB；`persist.sys.usb.config` 是 `adb`，`screen_unlocked_functions` 是 `MTP`。是哪个程序把它切到 accessory 的没有确认。对 lvma 的含义：连不上设备时要能告诉用户“设备现在不在文件传输模式”，这是诊断（N3）要分辨的一种状态。
- **Mac 上有 adb 服务在运行**（pid 88996，13:45:47 启动），它持有设备的用户客户端，但只占 ADB 接口，不占 MTP 接口，两者不冲突。
- 这台 BOOX 的 MTP 接口是厂商自定义类（255/255/0），靠接口字符串 `MTP` 识别。

## 下一步

- S3 里加一步：在 `lvma-spike/` 里生成 1200 个小文件后列目录计时，补上“上千条目”的实测。S3 的真机写入仍需你授权。
- S2 的机制对比在这台设备上没有对象：守护进程不认领它。要对比得用一台标准 MTP 类的安卓手机。
