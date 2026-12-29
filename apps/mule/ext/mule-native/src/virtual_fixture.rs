//! 仅在环境变量 `MULE_TEST_VIRTUAL=1` 时启用的虚拟设备夹具，供自动化端到端测试使用。
//! 不碰真实 USB，不碰系统 `ptpcamerad`，只读写临时目录。

use std::path::{Path, PathBuf};
use std::sync::Arc;

use mule_engine::{DeviceInfo, DeviceKey, Engine, SystemProbe, SystemSnapshot};
use mtp_rs::virtual_device::{VirtualDeviceConfig, VirtualStorageConfig};

const VIRTUAL_ENV: &str = "MULE_TEST_VIRTUAL";
const VIRTUAL_DATA_ENV: &str = "MULE_TEST_DATA";
const VIRTUAL_SERIAL: &str = "mule-virtual-leaf3-001";
const GB: u64 = 1024 * 1024 * 1024;

#[derive(Debug, Default)]
struct VirtualSystemProbe;

impl SystemProbe for VirtualSystemProbe {
    fn snapshot(&self) -> SystemSnapshot {
        SystemSnapshot::default()
    }
}

pub fn is_enabled() -> bool {
    std::env::var(VIRTUAL_ENV)
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

pub fn create_virtual_engine() -> Engine {
    let base = data_dir();
    let _ = ensure_fixture(&base);
    let info = mtp_rs::virtual_device::register_virtual_device(&fixture_config(&base));

    let device = DeviceInfo::new(
        DeviceKey {
            location_id: info.location_id,
            serial: info
                .serial_number
                .or_else(|| Some(VIRTUAL_SERIAL.to_string())),
        },
        info.manufacturer.or_else(|| Some("ONYX".to_string())),
        info.product.or_else(|| Some("Leaf3 (Virtual)".to_string())),
    );
    Engine::with_devices(Arc::new(VirtualSystemProbe), vec![device])
}

fn data_dir() -> PathBuf {
    std::env::var_os(VIRTUAL_DATA_ENV)
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::temp_dir().join("mule-virtual-device-data"))
}

fn fixture_config(base: &Path) -> VirtualDeviceConfig {
    let storage = |description: &str, capacity: u64, dir: &str| VirtualStorageConfig {
        description: description.to_string(),
        capacity,
        backing_dir: base.join(dir),
        read_only: false,
    };
    VirtualDeviceConfig {
        manufacturer: "ONYX".to_string(),
        model: "Leaf3 (Virtual)".to_string(),
        serial: VIRTUAL_SERIAL.to_string(),
        storages: vec![
            storage("内置存储", 32 * GB, "internal"),
            storage("boox", 128 * GB, "sdcard"),
        ],
        watch_backing_dirs: false,
        ..Default::default()
    }
}

fn ensure_fixture(base: &Path) -> Result<(), String> {
    let marker = base.join(".mule-ready");
    if marker.exists() {
        return Ok(());
    }
    let books = base.join("internal").join("Books");
    let notes = base.join("internal").join("Note");
    let sd_books = base.join("sdcard").join("Books");
    std::fs::create_dir_all(&books).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&notes).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&sd_books).map_err(|e| e.to_string())?;

    for i in 0..24usize {
        let ext = match i % 3 {
            0 => "epub",
            1 => "pdf",
            _ => "mobi",
        };
        let path = books.join(format!("book-{i:03}.{ext}"));
        std::fs::write(&path, format!("mule virtual book {i}")).map_err(|e| e.to_string())?;
    }
    std::fs::write(sd_books.join("archive-001.epub"), b"sd archive").map_err(|e| e.to_string())?;
    std::fs::write(marker, b"ok").map_err(|e| e.to_string())
}
