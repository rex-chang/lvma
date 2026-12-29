//! 诊断：把系统状态和引擎看到的设备放在一起，给出一个结论。
//!
//! 只判断，不处理。引擎不会去动守护进程，也不会结束任何进程。

use crate::error::ExclusiveHolder;
use crate::model::DeviceInfo;
use crate::probe::{DaemonState, SystemSnapshot, UsbDeviceReport, looks_like_android};

/// 诊断的结论。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub enum Verdict {
    /// 没有设备。
    NoDevice,
    /// 有安卓设备接着，但它没有在提供 MTP：多半是没开“文件传输”。
    NotFileTransferMode,
    /// 有设备，接口没被占，可以连接。
    Ready,
    /// 别的程序占着设备的 MTP 接口。
    OccupiedByApp { holder: String },
    /// 系统的 `ptpcamerad` 占着设备。
    DaemonHoldsDevice,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub struct Diagnostics {
    pub generated_at_unix_ms: u64,
    pub devices: Vec<DeviceInfo>,
    pub mtp_interface_owner: Option<String>,
    pub daemon: DaemonState,
    pub usb_devices: Vec<UsbDeviceReport>,
    pub verdict: Verdict,
}

impl Diagnostics {
    /// 导出成给人看的 JSON。
    pub fn to_json(&self) -> String {
        serde_json::to_string_pretty(self).unwrap_or_else(|_| "{}".to_string())
    }
}

const DAEMON_PROCESS_NAME: &str = "ptpcamerad";

pub(crate) fn verdict(devices: &[DeviceInfo], system: &SystemSnapshot) -> Verdict {
    if !devices.is_empty() && system.mtp_interface_owner.is_none() {
        return Verdict::Ready;
    }
    if let Some(holder) = exclusive_holder(system) {
        return match holder {
            ExclusiveHolder::App(holder) => Verdict::OccupiedByApp { holder },
            ExclusiveHolder::Daemon => Verdict::DaemonHoldsDevice,
        };
    }
    if devices.is_empty() && system.usb_devices.iter().any(looks_like_android) {
        return Verdict::NotFileTransferMode;
    }
    Verdict::NoDevice
}

/// 接口被占时，占着它的是守护进程还是别的程序。
pub(crate) fn exclusive_holder(system: &SystemSnapshot) -> Option<ExclusiveHolder> {
    system.mtp_interface_owner.as_ref().map(|owner| {
        let is_daemon = system.daemon.is_running || owner.contains(DAEMON_PROCESS_NAME);
        if is_daemon {
            ExclusiveHolder::Daemon
        } else {
            ExclusiveHolder::App(owner.clone())
        }
    })
}
