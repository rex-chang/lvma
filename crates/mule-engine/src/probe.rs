//! 只读地看系统状态。引擎靠它区分“被别的程序占着”“被守护进程占着”“设备不在文件传输模式”。
//!
//! 这里只有读取命令：`ioreg`、`launchctl print`、`id`。整个引擎里没有任何改系统状态的命令。

use std::collections::HashSet;
use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// 单条系统探针命令的超时上限：探针卡住不能拖住引擎线程。
const PROBE_COMMAND_TIMEOUT: Duration = Duration::from_secs(3);

/// 一次读到的系统状态。
#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Serialize)]
#[non_exhaustive]
pub struct SystemSnapshot {
    /// MTP 接口当前的独占占用者（macOS 的 `UsbExclusiveOwner`）。
    pub mtp_interface_owner: Option<String>,
    pub daemon: DaemonState,
    pub usb_devices: Vec<UsbDeviceReport>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize)]
#[non_exhaustive]
pub struct DaemonState {
    pub is_running: bool,
    pub runs: u64,
    pub last_exit_code: Option<i32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Serialize)]
#[non_exhaustive]
pub struct UsbInterfaceReport {
    pub name: Option<String>,
    pub class: u8,
    pub subclass: u8,
    pub protocol: u8,
    pub owner: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Serialize)]
#[non_exhaustive]
pub struct UsbDeviceReport {
    pub vendor: Option<String>,
    pub product: Option<String>,
    pub vendor_id: u16,
    pub product_id: u16,
    pub location_id: u64,
    pub is_hub: bool,
    pub interfaces: Vec<UsbInterfaceReport>,
}

/// 看系统状态的途径。产品用 [`RealSystemProbe`]；测试给一个只返回预设状态的实现。
pub trait SystemProbe: Send + Sync {
    fn snapshot(&self) -> SystemSnapshot;
}

/// 在 macOS 上跑 `ioreg` 和 `launchctl print` 的实现。
#[derive(Debug, Clone, Copy, Default)]
pub struct RealSystemProbe;

const IOREG_ARGS: [&str; 5] = ["-p", "IOService", "-r", "-c", "IOUSBHostDevice"];
const DAEMON_LABEL: &str = "com.apple.ptpcamerad";
/// USB 类码：集线器。
const HUB_CLASS: u64 = 9;
/// USB 类码：厂商自定义。ADB 和一些设备的 MTP 接口都用它。
const VENDOR_SPECIFIC_CLASS: u8 = 255;
const ADB_SUBCLASS: u8 = 66;
const ADB_PROTOCOL: u8 = 1;
/// USB 类码：静态图像，也就是标准的 PTP/MTP 接口。
const STILL_IMAGE_CLASS: u8 = 6;
const STILL_IMAGE_SUBCLASS: u8 = 1;
const STILL_IMAGE_PROTOCOL: u8 = 1;

impl SystemProbe for RealSystemProbe {
    fn snapshot(&self) -> SystemSnapshot {
        let scan = capture("ioreg", &IOREG_ARGS)
            .map(|text| parse_ioreg(&text))
            .unwrap_or_default();
        SystemSnapshot {
            mtp_interface_owner: scan.mtp_owner,
            daemon: read_daemon_state(),
            usb_devices: scan.devices,
        }
    }
}

fn capture(program: &str, args: &[&str]) -> Option<String> {
    let mut child = Command::new(program)
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout.read_to_end(&mut bytes);
        bytes
    });
    let deadline = Instant::now() + PROBE_COMMAND_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let bytes = reader.join().unwrap_or_default();
                return status
                    .success()
                    .then(|| String::from_utf8_lossy(&bytes).into_owned());
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => return None,
        }
    }
}

fn read_daemon_state() -> DaemonState {
    let Some(uid) = capture("id", &["-u"]) else {
        return DaemonState::default();
    };
    let target = format!("gui/{}/{DAEMON_LABEL}", uid.trim());
    let Some(text) = capture("launchctl", &["print", &target]) else {
        return DaemonState::default();
    };
    let Some(state_line) = text
        .lines()
        .find(|line| line.trim().starts_with("state = "))
    else {
        return DaemonState::default();
    };
    DaemonState {
        is_running: state_line.trim() != "state = not running",
        runs: numbered_field(&text, "runs").unwrap_or(0),
        last_exit_code: numbered_field(&text, "last exit code")
            .and_then(|code| i32::try_from(code).ok()),
    }
}

fn numbered_field(text: &str, field: &str) -> Option<u64> {
    let prefix = format!("{field} = ");
    let line = text.lines().find(|line| line.trim().starts_with(&prefix))?;
    line.split('=').nth(1)?.trim().parse().ok()
}

/// `ioreg -l` 输出里的 USB 设备，以及 MTP 接口的占用者。
#[derive(Debug, Default)]
struct UsbScan {
    mtp_owner: Option<String>,
    devices: Vec<UsbDeviceReport>,
    current_device: Option<usize>,
    current_interface: Option<UsbInterfaceReport>,
}

fn parse_ioreg(text: &str) -> UsbScan {
    let mut scan = UsbScan::default();
    for line in text.lines() {
        if let Some((name, class)) = node_of(line) {
            scan.enter_node(&name, &class);
        } else if let Some((key, value)) = property_of(line) {
            scan.set(&key, value);
        }
    }
    scan.finish();
    scan
}

/// 一行是节点时，给出它的名字和类。
fn node_of(line: &str) -> Option<(String, String)> {
    let rest = line.split_once("+-o ")?.1;
    let (name, tail) = rest.split_once("  <class ")?;
    Some((
        name.trim().to_string(),
        tail.split(',')
            .next()
            .unwrap_or_default()
            .trim()
            .to_string(),
    ))
}

/// 一行是属性时，给出键和值。值去掉外层引号。
fn property_of(line: &str) -> Option<(String, String)> {
    let rest = line.trim_start_matches(['|', ' ']);
    let rest = rest.strip_prefix('"')?;
    let (key, value) = rest.split_once("\" = ")?;
    let value = value.trim();
    let value = value
        .strip_prefix('"')
        .and_then(|v| v.strip_suffix('"'))
        .unwrap_or(value);
    Some((key.to_string(), value.to_string()))
}

fn is_mtp_interface(interface: &UsbInterfaceReport) -> bool {
    let is_standard = interface.class == STILL_IMAGE_CLASS
        && interface.subclass == STILL_IMAGE_SUBCLASS
        && interface.protocol == STILL_IMAGE_PROTOCOL;
    let is_named_mtp = interface
        .name
        .as_deref()
        .is_some_and(|name| name.to_ascii_lowercase().starts_with("mtp"));
    is_standard || is_named_mtp
}

/// 是不是“安卓设备接着、却没在提供 MTP”的样子：带 ADB 接口，或处在 accessory 模式。
pub(crate) fn looks_like_android(device: &UsbDeviceReport) -> bool {
    device.interfaces.iter().any(|interface| {
        let is_adb = interface.class == VENDOR_SPECIFIC_CLASS
            && interface.subclass == ADB_SUBCLASS
            && interface.protocol == ADB_PROTOCOL;
        let is_accessory = interface
            .name
            .as_deref()
            .is_some_and(|name| name.starts_with("Android Accessory"));
        is_adb || is_accessory
    })
}

impl UsbScan {
    fn enter_node(&mut self, name: &str, class: &str) {
        self.close_interface();
        match class {
            "IOUSBHostDevice" => self.open_device(),
            "IOUSBHostInterface" => {
                self.current_interface = Some(UsbInterfaceReport {
                    name: Some(name.to_string()),
                    ..Default::default()
                })
            }
            _ => {}
        }
    }

    fn open_device(&mut self) {
        self.close_device();
        self.current_device = Some(self.devices.len());
        self.devices.push(UsbDeviceReport::default());
    }

    fn close_interface(&mut self) {
        let Some(interface) = self.current_interface.take() else {
            return;
        };
        if is_mtp_interface(&interface) && self.mtp_owner.is_none() {
            self.mtp_owner = interface.owner.clone();
        }
        if let Some(index) = self.current_device {
            self.devices[index].interfaces.push(interface);
        }
    }

    fn close_device(&mut self) {
        self.close_interface();
        self.current_device = None;
    }

    fn set(&mut self, key: &str, value: String) {
        if let Some(interface) = &mut self.current_interface {
            set_interface_field(interface, key, &value);
        } else if let Some(index) = self.current_device {
            set_device_field(&mut self.devices[index], key, &value);
        }
    }

    /// 一台设备既出现在集线器的子树里，又作为自己的根出现一次：按位置和型号去重。
    fn finish(&mut self) {
        self.close_device();
        let mut seen = HashSet::new();
        self.devices.retain(|device| {
            seen.insert((device.location_id, device.vendor_id, device.product_id))
        });
    }
}

fn set_interface_field(interface: &mut UsbInterfaceReport, key: &str, value: &str) {
    let number = value.parse::<u8>().ok();
    match key {
        "bInterfaceClass" => interface.class = number.unwrap_or(interface.class),
        "bInterfaceSubClass" => interface.subclass = number.unwrap_or(interface.subclass),
        "bInterfaceProtocol" => interface.protocol = number.unwrap_or(interface.protocol),
        "UsbExclusiveOwner" => interface.owner = Some(value.to_string()),
        _ => {}
    }
}

fn set_device_field(device: &mut UsbDeviceReport, key: &str, value: &str) {
    let number = value.parse::<u64>().ok();
    let narrow = || u16::try_from(number.unwrap_or(0)).unwrap_or(0);
    match key {
        "idVendor" => device.vendor_id = narrow(),
        "idProduct" => device.product_id = narrow(),
        "locationID" => device.location_id = number.unwrap_or(device.location_id),
        "bDeviceClass" => device.is_hub = number == Some(HUB_CLASS),
        "USB Vendor Name" => device.vendor = Some(value.to_string()),
        "USB Product Name" => device.product = Some(value.to_string()),
        _ => {}
    }
}
