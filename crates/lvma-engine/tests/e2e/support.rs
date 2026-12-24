//! 场景共用：假探针、虚拟设备夹具、等事件、哈希。

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use lvma_engine::{
    DaemonState, DeviceKey, Event, EventReceiver, SessionState, SystemProbe, SystemSnapshot,
    UsbDeviceReport, UsbInterfaceReport,
};
use mtp_rs::MtpDeviceInfo;
use mtp_rs::virtual_device::{
    VirtualDeviceConfig, VirtualStorageConfig, register_virtual_device, unregister_virtual_device,
};
use sha2::{Digest, Sha256};

/// 只返回预设系统状态、并数一数被问了几次的探针。
pub struct FakeProbe {
    snapshot: SystemSnapshot,
    calls: AtomicUsize,
}

impl FakeProbe {
    pub fn new(snapshot: SystemSnapshot) -> Arc<Self> {
        Arc::new(Self {
            snapshot,
            calls: AtomicUsize::new(0),
        })
    }

    pub fn quiet() -> Arc<Self> {
        Self::new(SystemSnapshot::default())
    }

    pub fn calls(&self) -> usize {
        self.calls.load(Ordering::Relaxed)
    }
}

impl SystemProbe for FakeProbe {
    fn snapshot(&self) -> SystemSnapshot {
        self.calls.fetch_add(1, Ordering::Relaxed);
        self.snapshot.clone()
    }
}

pub fn owner(owner: &str) -> SystemSnapshot {
    let mut snapshot = SystemSnapshot::default();
    snapshot.mtp_interface_owner = Some(owner.to_string());
    snapshot
}

pub fn daemon_running() -> DaemonState {
    let mut daemon = DaemonState::default();
    daemon.is_running = true;
    daemon.runs = 2;
    daemon
}

/// 一台带 ADB 接口的安卓设备，没有 MTP 接口（没开文件传输的样子）。
pub fn android_without_mtp() -> UsbDeviceReport {
    let mut interface = UsbInterfaceReport::default();
    interface.class = 255;
    interface.subclass = 66;
    interface.protocol = 1;
    let mut device = UsbDeviceReport::default();
    device.vendor = Some("ONYX".to_string());
    device.product = Some("Leaf3".to_string());
    device.vendor_id = 0x2D01;
    device.product_id = 0x0001;
    device.location_id = 1;
    device.interfaces = vec![interface];
    device
}

pub fn snapshot_with_android() -> SystemSnapshot {
    let mut snapshot = SystemSnapshot::default();
    snapshot.usb_devices = vec![android_without_mtp()];
    snapshot
}

/// 一台注册在虚拟设备表里的测试设备，带两个存储。
pub struct Fixture {
    pub serial: String,
    pub storages: Vec<PathBuf>,
    current: Option<MtpDeviceInfo>,
    /// 是否开启虚拟设备的目录监听。默认关：监听重扫与写操作并发时有偶发对象树错乱，
    /// 只有验证 DirectoryChanged 的 AE3 需要它。
    watch: bool,
}

impl Fixture {
    pub fn new(run_dir: &Path, name: &str, serial: &str) -> Self {
        let root = run_dir.join("data").join(name);
        let storages = vec![root.join("internal"), root.join("card")];
        for storage in &storages {
            let _ = std::fs::create_dir_all(storage);
        }
        Self {
            serial: serial.to_string(),
            storages,
            current: None,
            watch: false,
        }
    }

    /// 开启目录监听（只给验证 DirectoryChanged 的场景用）。
    pub fn watching(mut self) -> Self {
        self.watch = true;
        self
    }

    pub fn register(&mut self) -> DeviceKey {
        let config = VirtualDeviceConfig {
            manufacturer: "LvmaTest".to_string(),
            model: "Virtual Phone".to_string(),
            serial: self.serial.clone(),
            storages: self
                .storages
                .iter()
                .enumerate()
                .map(|(index, dir)| VirtualStorageConfig {
                    description: if index == 0 {
                        "Internal".to_string()
                    } else {
                        "Card".to_string()
                    },
                    capacity: (index as u64 + 1) * 64 * 1024 * 1024,
                    backing_dir: dir.clone(),
                    read_only: false,
                })
                .collect(),
            watch_backing_dirs: self.watch,
            ..VirtualDeviceConfig::default()
        };
        let info = register_virtual_device(&config);
        let key = DeviceKey {
            location_id: info.location_id,
            serial: info.serial_number.clone(),
        };
        self.current = Some(info);
        key
    }

    pub fn unregister(&mut self) {
        if let Some(info) = self.current.take() {
            unregister_virtual_device(info.location_id);
        }
    }

    pub fn internal(&self) -> &Path {
        &self.storages[0]
    }

    pub fn card(&self) -> &Path {
        &self.storages[1]
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        self.unregister();
    }
}

/// 等一个满足条件的事件；超时返回 `None`。不满足条件的事件被跳过。
pub async fn wait_for<F: Fn(&Event) -> bool>(
    receiver: &mut EventReceiver,
    timeout: Duration,
    predicate: F,
) -> Option<Event> {
    let deadline = Instant::now() + timeout;
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return None;
        }
        match tokio::time::timeout(remaining, receiver.recv()).await {
            Ok(Some(event)) if predicate(&event) => return Some(event),
            Ok(Some(_)) => continue,
            _ => return None,
        }
    }
}

pub fn is_ready(event: &Event) -> bool {
    matches!(
        event,
        Event::SessionChanged {
            state: SessionState::Ready,
            ..
        }
    )
}

pub fn is_disconnected(event: &Event) -> bool {
    matches!(
        event,
        Event::SessionChanged {
            state: SessionState::Disconnected { .. },
            ..
        }
    )
}

pub fn is_devices_changed(event: &Event) -> bool {
    matches!(event, Event::DevicesChanged { .. })
}

pub fn is_progress(event: &Event) -> bool {
    matches!(event, Event::TransferProgress(_))
}

pub fn is_finished(event: &Event) -> bool {
    matches!(event, Event::TransferFinished(_))
}

pub fn sha256_file(path: &Path) -> Vec<u8> {
    let bytes = std::fs::read(path).unwrap_or_default();
    Sha256::digest(&bytes).to_vec()
}

/// 本机时间在本机时区里的墙上时间：上传后设备上应该看到的修改时间。
pub fn local_wall_clock(time: SystemTime) -> (u16, u8, u8, u8, u8, u8) {
    let secs = i64::try_from(
        time.duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
    )
    .unwrap_or_default();
    let timestamp = jiff::Timestamp::from_second(secs).unwrap_or_default();
    let zoned = jiff::tz::TimeZone::system().to_datetime(timestamp);
    (
        u16::try_from(zoned.year()).unwrap_or_default(),
        u8::try_from(zoned.month()).unwrap_or_default(),
        u8::try_from(zoned.day()).unwrap_or_default(),
        u8::try_from(zoned.hour()).unwrap_or_default(),
        u8::try_from(zoned.minute()).unwrap_or_default(),
        u8::try_from(zoned.second()).unwrap_or_default(),
    )
}
