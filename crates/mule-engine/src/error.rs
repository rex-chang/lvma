//! 对外的失败类型。`detail` 是给排查看的技术细节；面向用户的文案由界面按 `kind` 自己写。

use std::fmt;
use std::io;

use mtp_rs::Error as MtpError;

/// 失败的种类。界面按它决定说什么、给什么操作。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub enum FailureKind {
    /// 要连的设备不在，或者中途消失了。
    DeviceAbsent,
    /// 别的程序占着设备的 MTP 接口。
    OccupiedByApp { holder: String },
    /// 系统的 `ptpcamerad` 占着设备。
    DaemonHoldsDevice,
    /// 有设备接着，但它没有在提供 MTP（多半是没开文件传输）。
    NotFileTransferMode,
    /// 设备对这个请求回了错误。
    DeviceRefused,
    /// 设备上空间不够。
    StorageFull,
    /// 被取消。
    Cancelled,
    /// 会话断了：拔线、休眠、设备重启。
    Disconnected,
    /// 超过超时没有回应。
    TimedOut,
    /// Mac 上读写文件失败。
    LocalIo,
    /// 目标已有同名条目，而当前策略不允许继续。
    NameConflict,
    /// 名字不合法：空的、太长、含路径分隔符等。
    InvalidName,
    /// 引擎自己的问题。
    Internal,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub struct Failure {
    pub kind: FailureKind,
    pub detail: String,
}

impl Failure {
    pub fn new(kind: FailureKind, detail: impl Into<String>) -> Self {
        Self {
            kind,
            detail: detail.into(),
        }
    }

    pub fn internal(detail: impl Into<String>) -> Self {
        Self::new(FailureKind::Internal, detail)
    }

    pub fn local_io(detail: impl fmt::Display) -> Self {
        Self::new(FailureKind::LocalIo, detail.to_string())
    }

    pub fn is_disconnected(&self) -> bool {
        self.kind == FailureKind::Disconnected
    }
}

impl fmt::Display for Failure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}：{}", self.kind, self.detail)
    }
}

impl std::error::Error for Failure {}

/// 打开设备失败时，独占接口的是谁。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ExclusiveHolder {
    App(String),
    Daemon,
}

/// 把 mtp-rs 的错误归到失败种类。独占的情况要靠系统状态分是谁占的，见 [`exclusive`].
pub(crate) fn classify(error: &MtpError) -> Failure {
    use mtp_rs::Error as DeviceError;
    let kind = match error {
        DeviceError::ExclusiveAccess => FailureKind::OccupiedByApp {
            holder: String::new(),
        },
        DeviceError::StorageFull => FailureKind::StorageFull,
        DeviceError::Cancelled => FailureKind::Cancelled,
        DeviceError::Disconnected | DeviceError::DeviceReset => FailureKind::Disconnected,
        DeviceError::Timeout => FailureKind::TimedOut,
        DeviceError::NoDevice => FailureKind::DeviceAbsent,
        DeviceError::AlreadyExists => FailureKind::NameConflict,
        _ => FailureKind::DeviceRefused,
    };
    Failure::new(kind, error.to_string())
}

pub(crate) fn exclusive(holder: ExclusiveHolder) -> Failure {
    match holder {
        ExclusiveHolder::App(holder) => Failure::new(
            FailureKind::OccupiedByApp { holder },
            "设备的 MTP 接口已被独占",
        ),
        ExclusiveHolder::Daemon => Failure::new(
            FailureKind::DaemonHoldsDevice,
            "设备的 MTP 接口被 ptpcamerad 独占",
        ),
    }
}

pub(crate) fn disconnected(detail: impl Into<String>) -> Failure {
    Failure::new(FailureKind::Disconnected, detail)
}

/// 没有设备时调用设备操作的统一答复。
pub(crate) fn no_session() -> Failure {
    disconnected("设备尚未连接")
}

pub(crate) fn io_failure(error: &io::Error) -> Failure {
    Failure::local_io(error)
}
