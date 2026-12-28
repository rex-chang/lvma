# 执行计划：骡子（lvma）—— macOS MTP 文件传输应用

> 项目名统一为“骡子 / lvma”。子任务 slug 以 `lvma-` 开头，任务标题写“骡子（lvma）：…”。

## 任务拆分

本任务是父任务：保管需求（`prd.md`）、架构（`design.md`）、任务地图和最终验收，不是实现目标。

以下子任务在规划获批后创建，每个子任务有自己的 PRD：

| 顺序 | 子任务 | 交付物 | 对应 |
|------|--------|--------|------|
| 1 | `lvma-spike-mtp-real-device` | S1–S3 的证据报告 | design.md 第 4 节 |
| 2 | `lvma-spike-ui-nsh` | S4 的证据报告和“NSH 或 Tauri”的结论 | design.md 第 4 节 |
| 3 | `lvma-ui-design` | 原创界面的方向稿、选定的高保真稿 | PRD R11–R13，design.md D11 |
| 4 | `lvma-engine` | `lvma-engine` crate 和虚拟设备端到端测试 | PRD R1–R10 |
| 5 | `lvma-ui` | 界面层和适配器 | PRD R11–R14 |
| 6 | `lvma-release` | 打包与签名（范围取决于发布形态） | 待定项 Q2 |

子任务 1 和 2 互不依赖，可以并行。子任务 4 依赖子任务 1 的结论，子任务 5 依赖子任务 2 和 3。

## 阶段 0：Spike

### 环境隔离（所有 spike 适用）

- [x] 建 spike 目录：`.trellis/tasks/12-24-lvma-mtp-app/spike/`，工具和产物都放这里。
- [x] 记录基线：`launchctl print gui/$UID/com.apple.ptpcamerad` 的输出存入 `spike/baseline-ptpcamerad.txt`（12:56，`state = not running`、`runs = 1`）。
- [x] 退出 OpenMTP 和 SwiftMTP。（用户 13:46 前退出，并重新插拔了 BOOX。）
- [x] 结束时恢复守护进程，重新执行同一条命令并与基线比对。（S2 的机制 A 没有执行，没有任何改动；13:52 S1 跑完后复查与基线一致。）

### S1 真机连通（只读）

- [x] 安装 CLI 到 spike 目录，不改全局：`cargo install mtp-rs-cli --root "$SPIKE/work/tools"`，得到 `mtp-rs` 0.13.3（依赖 mtp-rs 0.43.1）。cargo 的源码缓存进了 `~/.cargo/registry`。
- [x] `mtp-rs doctor`、`info`：两个存储、容量、能力位。（13:52 在真机上通过：连接成功，两个存储都可读写，容量与设备一致。）
- [x] `mtp-rs devices`、`mtp-rs ls`：根目录和最大的目录。（根目录 38 和 20 项；最大的目录 `/Books` 149 项、0.16 秒。这台设备上没有上千条目的目录，实测挪到 S3。）
- [ ] 下载一个文件到 spike 目录，`shasum -a 256` 两端比对。（CLI 没有远端哈希，挪到 S3 用上传再下载做。）
- [x] `ioreg -p IOService -n "MTP@0" -r` 记录接口占用者：`pid 50249, SwiftMTP`。
- [x] 写 `spike/S1-report.md`：结果、数字、占用者、异常，含虚拟设备上的 API 冒烟。
- [x] 写只读探针脚本 `spike/s1-readonly.sh`：接口被占就退出，否则跑完 S1 的只读步骤。

### S2 守护进程处理对比（第 0 步已有答案，机制对比未执行；见 `spike/S2-report.md`）

- [x] 第 0 步：BOOX 以文件传输模式重新枚举后 28 秒内采样 4 次，`ptpcamerad` 没有启动。这台设备上不存在抢占。
- [ ] 写探针程序（依赖 mtp-rs）。机制 B 的调用是 `nusb::Device::reset()`，在 macOS 上是 `USBDeviceReEnumerate(0)`；要先验证 `ptpcamerad` 占着接口时能否打开设备。
- [ ] 机制 A：`launchctl disable gui/$UID/com.apple.ptpcamerad` + `pkill -9 -x ptpcamerad`，连接后 `launchctl enable` 恢复。20 次插拔。
- [ ] 机制 B：连接失败时重新枚举设备并立即重连，不改守护进程状态。20 次插拔。
- [ ] 崩溃演练：机制 A 下处理完后直接结束进程 5 次，确认启动兜底能恢复。
- [ ] 写 `spike/S2-report.md`：两种机制的成功次数、耗时、残留情况、结论。

### S3 真机写入（缩到最小：只写一个 1 MiB 的文件；见 `spike/S3-report.md`）

用户 2026-12-24 决定：“能写一个就行，不追求速度。”原计划里的 4 GB 文件、1200 个小文件、传输中拔线都取消。

- [x] 写脚本 `spike/s3-one-file.sh`：只在 `/lvma-spike/` 内写一个文件，结束时删除并比对根目录快照。
- [x] 运行它：新建目录、上传并回读校验、下载后逐字节比对、移入文件夹、重命名、删除。（14:03 在 BOOX 的 `boox` 存储上全部通过。）
- [x] 确认根目录与之前的快照一致。（20 项，`diff` 无差异；`/lvma-spike` 已不存在。）
- [x] 写 `spike/S3-report.md`。

### S4 NSH 界面能力探针

- [x] 隔离安装：没有用 `install.sh`（它会写到固定位置），改为下载官方发布包并核对 `.sha256`，解压到 `spike/work/nsh/`。`~/.nsh`、`~/.local/bin/nsh` 没有被创建；`nsh` 自己往 `~/Library/Caches/nsh` 写了 TypeScript 缓存，已删除。
- [x] `nsh init nsh-probe --template mixed`，nshm `lvma-probe-native` 直接依赖 mtp-rs 的 virtual-device。
- [x] 按 design.md S4 的 6 条必须项逐条实现并截图（真实 macOS 目标上全部成立）。
- [x] 测量项：键盘导航、`nsh test` 无头运行、首次编译时间、Rust 改动后的增量构建时间、包体积、空闲内存。
- [x] 写 `spike/S4-report.md`：结论是 NSH。

### 决策门

- [x] 按 design.md 第 4 节判定，把结论写回本任务的 design.md 第 5 节：S4 的门触发，定 NSH；S1 的门没有触发（核心成立，下载比对在 S3 通过）；S3 的最小验证通过；S2 的门在 BOOX 上没有对象。
- [x] 用户退出 SwiftMTP 和 OpenMTP 后，跑 `spike/s1-readonly.sh`（13:52 完成）。
- [x] 退出 OpenMTP 后运行 `spike/s3-one-file.sh`（只写一个文件；14:03 完成）。
- [ ] 换一台标准 MTP 类的安卓手机做 S2 剩下的步骤。（用户 14:06 决定先不做，把 app 做出来再说。BOOX 上不存在抢占。）

## 阶段 1：原创界面设计

- [ ] 用真实数据约束出样例：BOOX 两个存储的容量、`Books` 目录的条目数量和文件类型、1024×640 的画布。
- [ ] 出不少于三个方向的低保真稿。
- [ ] 用户选定方向。
- [ ] 高保真稿覆盖：无设备、设备已连接、浏览中、传输中、传输失败、守护进程占用、跨存储移动中。
- [ ] 用户确认高保真稿后才进入界面实现。

## 阶段 2：引擎

- [ ] 按 design.md 第 1、2 节建 `lvma-engine` crate。
- [ ] 先写设备会话管理和虚拟设备端到端测试，再写传输队列，最后写设备端操作和跨存储移动。
- [ ] 守护进程守卫：先假实现和测试，再 macOS 实现。
- [ ] 诊断导出。
- [ ] 真机按 PRD 的 AC1–AC8、AC12、AC13 逐条验收并留工件。

## 阶段 3：界面

- [ ] 按决策门选定的框架搭适配器。
- [ ] 按高保真稿实现各状态。
- [ ] 按 AC9–AC11 验收。

## 阶段 4：发布

范围取决于 Q2（发布形态）。首版按自用处理：本地构建，不上架。

## 验证方式

- 引擎：虚拟设备端到端测试，产出可复现的工件（命令、前置条件、输入、断言、实际结果）。
- 界面：框架自带的无头测试加人工走查截图。
- 真机：每个 AC 一份验收记录。
- 类型检查、Clippy、格式检查按 Rust 常规执行，不代替端到端验证。

## 回滚点

- Spike 全部在 `spike/` 目录，可直接删除。
- 机制 A 会改守护进程的启用状态：每个 spike 会话结束都恢复并比对基线；异常时手工执行 `launchctl enable gui/$UID/com.apple.ptpcamerad`。
- 引擎和界面分阶段提交；界面层可整体替换而不动引擎。

## `task.py start` 之前的检查

- [ ] 用户在看到最终规划摘要后的下一条消息里明确批准。
- [ ] 按 spike 的结论补全 `.trellis/spec/`（当前是空模板，归属任务 00-bootstrap-guidelines）：Rust 引擎规范和界面规范。
- [ ] 子任务各自的 `prd.md` 就绪；复杂的子任务另备 `design.md` 和 `implement.md`。
- [ ] `implement.jsonl` 和 `check.jsonl` 含真实的 spec 和 research 条目（本任务已加入调研文件，spec 待补）。
- [ ] 会话标识：当前会话没有 `TRELLIS_CONTEXT_ID`，`task.py start` 需要在命令前显式设置。
