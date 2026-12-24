//! 引擎发给界面的事件。状态类事件不能丢；进度类事件在发出前已经节流。

use crate::model::{ConflictChoice, DeviceInfo, DeviceKey, TransferProgress, TransferReport};

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub enum SessionState {
    Connecting,
    Ready,
    Disconnected { reason: String },
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub enum Event {
    /// 能看到的设备列表变了。
    DevicesChanged {
        devices: Vec<DeviceInfo>,
    },
    SessionChanged {
        key: DeviceKey,
        state: SessionState,
    },
    /// 设备报告存储增减或容量变化。界面对 `storages` 重新取一次。
    StoragesChanged {
        key: DeviceKey,
    },
    /// 设备报告对象有增删改。引擎不猜是哪个文件夹，界面对当前文件夹重新列一次。
    DirectoryChanged {
        key: DeviceKey,
    },
    TransferProgress(TransferProgress),
    /// 策略是“先问我”时发出来，等界面用 `resolve_conflict` 回答。
    ConflictRaised {
        /// 回答时用的编号。传输就是传输号；移动操作也有一个这样的编号。
        request_id: u64,
        item: String,
        existing_name: String,
    },
    /// 冲突得到了回答。界面据此关掉询问框。
    ConflictResolved {
        request_id: u64,
        choice: ConflictChoice,
    },
    TransferFinished(TransferReport),
}
