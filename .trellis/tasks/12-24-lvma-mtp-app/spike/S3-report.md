# S3 报告：真机写入（最小验证）

> 骡子（lvma）spike，2026-12-24。

## 结论

**全部成立，设备已恢复原样。** 2026-12-24 14:03:02–14:03:05，在 `boox` 存储的 `/lvma-spike/` 里写入一个 1 MiB 的随机文件，依次验证了上传、下载后逐字节一致、移入文件夹、重命名、删除；结束时目录已删除，存储根目录与之前的快照完全一致。原始输出在 `spike/s3-out/s3-raw.txt`。

| 步骤 | 结果 | 用时 |
|------|------|------|
| 新建文件夹 `/lvma-spike` | 通过 | 404 毫秒 |
| 上传 1 MiB，库回读校验（`put --verify`） | 通过：`verified lvma-one.bin` | 190 毫秒 |
| 下载回本机，与原文件 `cmp` | 逐字节一致 | 118 毫秒 |
| 新建文件夹 `/lvma-spike/inside` | 通过 | 147 毫秒 |
| 移入文件夹（`mv`） | 通过：原位置没有，目标位置有 | 180 毫秒 |
| 重命名（`rename`） | 通过：新名字生效 | 154 毫秒 |
| 删除文件和两个文件夹 | 通过：`/lvma-spike` 不存在，根目录 20 项与快照一致 | 每步 108–140 毫秒 |

- 用时包含每次 CLI 调用新开会话的开销，只说明“快不快”的量级，不代表传输速度。
- **SwiftMTP 做不到的“移入文件夹”，在这台设备上通过 mtp-rs 可以做到。** 对应 PRD 的 R7 和 AC5 的同存储部分。
- 设备给上传文件的修改时间是上传那一刻（14:03:02）。CLI 没有设置日期；mtp-rs 的 `NewObjectInfo` 有 `modified` 字段，上传时带上原文件的日期是引擎要做的事。这台设备认不认这个日期没有测。
- 守护进程前后都是 `not running`、`runs = 1`；接口占用者前后都为空。

## 范围是你定的

你把范围缩到最小（14:00 前后）：“能写一个就行，不追求速度”。所以不做 4 GB 的文件，不造 1200 个小文件，也不做传输中拔线。

脚本：`spike/s3-one-file.sh`。它只在 `boox` 存储的 `/lvma-spike/` 里写，先确认这个目录不存在，结束时删掉并比对存储根目录前后的快照；中途任何一步失败也会走清理。跑完之后步号显示修过一次（列目录的三步原来走了管道），设备上没有再跑。运行：

```sh
.trellis/tasks/12-24-lvma-mtp-app/spike/s3-one-file.sh
```

退出码：0 全部通过；2 接口被占或设备不在文件传输模式；3 某一步失败；4 清理后有残留。

## 顺带记下的一个状态

14:02 时 OpenMTP 在运行，它的渲染进程（pid 2996）占着 `MTP@0`，mtp-rs 报的是：

```
error: open device: device is already in use
Close other applications that may own the USB device, such as Photos, Android File Transfer, Garmin Express, or another file manager.
```

这是 `is_exclusive_access()` 对应的情形，也是骡子诊断里要分辨的一种状态：“设备被别的程序占着”和“系统守护进程占着”要给出不同的提示。你退出 OpenMTP 之后，14:03 才运行脚本。

## 步骤（脚本里的顺序）

| 步骤 | 操作 | 看什么 |
|------|------|------|
| 1 | 存储根目录的 `ls -l` 存为快照；确认 `/lvma-spike` 不存在 | 不动别人的目录 |
| 2 | `mkdir /lvma-spike` | 能建文件夹 |
| 3 | `put --verify` 上传 1 MiB 的随机文件 | 上传成功；库回读比对通过 |
| 4 | `ls -l /lvma-spike` | 设备上看到的名称、大小、日期 |
| 5 | `get` 下载回本机，`cmp` 和原文件比 | 逐字节一致 |
| 6 | `mkdir /lvma-spike/inside`；`mv` 把文件移进去；列两个目录 | 原位置没有、目标位置有。这是 SwiftMTP 做不到的那件事 |
| 7 | `rename` 改名；再列 | 新名字生效 |
| 8 | 删掉文件和两个文件夹；再列根目录并和快照 `diff` | 根目录完全一致 |

## 对照通过标准

原标准是“AC3–AC6、AC8 的行为在真机上成立”。缩到最小之后：

| 验收项 | 这次是否覆盖 |
|------|------|
| AC3 超过 4 GB 的文件、文件夹结构一致 | 不覆盖。按你的决定不做。mtp-rs 自己在 Pixel 上做过 8 GB 的端到端测试，这台设备也报告了需要的两个能力位（`partial_download`、`windowed_upload`），但 BOOX 上的大文件没有亲手验证过 |
| AC4 取消 | 不覆盖。文件太小，没有取消的窗口 |
| AC5 移入文件夹 | 覆盖（步骤 6）。跨存储移动不覆盖：CLI 一次只能寻址一个存储 |
| AC6 三种冲突处理 | 不覆盖，本来就是引擎的事 |
| AC8 传输中拔线 | 不覆盖，按你的决定不做 |
| “上千条目的目录” | 不覆盖。这台设备上最大的目录只有 149 项 |

## 补充：lvma-engine 真机写入验收（2026-12-24 18:42，用户授权）

用户「授权真机写入」后，用引擎公开 API（与 app 相同代码路径，不是 mtp-rs CLI）再跑了一遍最小范围：`boox` 存储根目录下新建 `/lvma-spike/`，写入一个 1 MiB 文件，依次上传（`verify: true` 读回校验）、列目录确认、下载回本机逐字节比对、建子文件夹 `/lvma-spike/inside` 并移入（`MoveRoute::SameStorage`）、重命名、删除文件和目录；一开始要求根目录不存在 `lvma-spike`，期间失败也会清理，最后比对根目录快照。

| 步骤 | 结果 | 用时 |
|------|------|------|
| 新建 `/lvma-spike` | 通过 | 328 ms |
| 上传 1 MiB，`verified` 读回校验通过 | 通过 | 185 ms |
| 列目录确认 `lvma-one.bin`（1048576 字节） | 通过 | 9 ms |
| 下载回本机，逐字节一致 | 通过 | 37 ms |
| 建子文件夹并移入（`SameStorage`） | 通过，原位置没有该文件 | 92 ms |
| 重命名 `lvma-renamed.bin` | 通过，旧名字不在 | 13 ms |
| 清理并比对快照 | 文件、`inside`、`lvma-spike` 均删除；根目录 20 项与快照逐一一致 | — |

- 输出：`RESULT: PASS`、`exit=0`；完整日志在 `spike/s3-engine-real.log`。
- 运行：`LVMA_DEVICE_SERIAL=<DEVICE_SERIAL> cargo run -p lvma-engine --example real-device-write`（示例必须显式给序列号，`/lvma-spike` 已存在时拒绝运行）。
- 前后 `ptpcamerad` 都是 `state = not running`、`runs = 1`，没有动守护进程；验收后已重启 `/Applications/骡子.app` 并重新独占 `MTP@0`。
- 范围仍是最小：不做超过 4 GB、不做 1200 个小文件、不做拔线、不做冲突三选一（这些仍只有虚拟设备覆盖）；这一轮也没有通过真机窗口 UI 驱动写入，走的是引擎公开 API。
