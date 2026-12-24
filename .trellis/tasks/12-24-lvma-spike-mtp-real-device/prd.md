# 驴马（lvma）：spike 真机 MTP 连通与守护进程处理

## Goal

用一次性探针在用户的 BOOX 上拿到三类证据：mtp-rs 能否稳定连通（S1）、守护进程的两种处理机制哪个可靠（S2）、写入类行为在真机上是否成立（S3）。结论写回父任务的 `design.md` 第 5 节，用来决定引擎方案。

## Background

- 父任务：`.trellis/tasks/12-24-lvma-mtp-app`。步骤、通过标准和决策门在父任务 `design.md` 第 4 节，清单在 `implement.md` 阶段 0。
- 调研结论：父任务 `research/2026-12-24-tech-scan.md`。
- 2026-12-24 开工前检查：BOOX（厂商 ONYX）已连接，暴露 `MTP@0` 和 `ADB Interface@1`；SwiftMTP（pid 50249）正在运行并占用 `MTP@0`；`ptpcamerad` 未运行。

## Requirements

- **S1 只读连通**：`doctor`、`devices`、`ls`；两个存储的容量；一个上千条目的目录；下载一个文件比对哈希；记录接口占用者。
- **S2 守护进程处理对比**：机制 A（`launchctl disable` + `pkill -9`，之后恢复）；机制 B（只重新枚举，不改守护进程状态）。优先用软件重新枚举模拟插拔，必要时请用户手动插拔。
- **S3 真机写入**：只在设备的 `lvma-spike/` 内；超过 4 GB 的上传和下载并比对哈希；同存储移入文件夹；跨存储移动；传输中取消；传输中拔线。

## Acceptance Criteria

- [x] `spike/S1-report.md`：结果、数字、接口占用者。（2026-12-24 13:52 在 BOOX Leaf3 上完成；下载比对在 S3 里通过，上千条目的目录按用户决定不做。）
- [ ] `spike/S2-report.md`：两种机制各自的尝试次数、成功次数、耗时、残留情况，以及结论。
- [ ] `spike/S3-report.md`：各行为的结果，以及与父任务 PRD 的 AC3–AC6、AC8 的对应。（范围经用户缩小为只写一个文件后已完成，报告里有覆盖对照；4 GB、拔线、跨存储、上千条目按用户决定不做。）
- [ ] S2 前后的 `launchctl print gui/$UID/com.apple.ptpcamerad` 输出一致。（机制 A 没有执行，守护进程没有被改动；13:52 与 12:56 的基线一致。S2 第 0 步：BOOX 上 `ptpcamerad` 不认领设备。）
- [x] 设备上的 `lvma-spike/` 已删除，其他文件没有改动。（14:03 根目录快照 `diff` 无差异。）

## Constraints

- 工具和探针只放在父任务的 `spike/` 目录，不改全局环境。
- 运行任何真机步骤前，OpenMTP 和 SwiftMTP 必须已退出。
- S2 之前记录 `ptpcamerad` 基线，结束后恢复并比对；机制 A 会改系统状态，必须经用户授权。
- S3 只在 `lvma-spike/` 内写入，结束后删除。
- 探针的冒烟只用 mtp-rs 的 virtual-device，不碰守护进程。

## Out of Scope

- 产品代码、引擎实现。
- 界面。
