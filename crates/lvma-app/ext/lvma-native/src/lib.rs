//! 骡子（lvma）的 Native Shell 原生模块：把 `lvma-engine` 的命令和事件导出给 TSX。
//!
//! 所有导出返回 JSON 字符串（失败返回错误文本），TS 侧解析后使用；这样引擎的
//! 对外类型不必在 nshm 里再抄一遍。界面层不直接读写设备或系统进程。
//!
//! 测试模式（仅调试构建 `cfg!(debug_assertions)` 生效）：环境变量 `LVMA_E2E_VIRTUAL=1`
//! 时注册一台虚拟设备（mtp-rs 的 virtual-device），设备列表固定为这一台，数据目录取
//! `LVMA_E2E_DATA` 或系统临时目录；系统探针换成空快照，不执行任何系统命令，也不碰真机。
//! `LVMA_E2E_CONNECT_FAULT=occupied|daemon|mode|absent` 让连接按指定失败种类返回，用来
//! 验证异常状态面板。产品模式（非调试构建）走 `Engine::new()`，忽略这些变量。

use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{Arc, Condvar, LazyLock, Mutex};

use lvma_engine::{
    ConflictChoice, ConflictPolicy, DeviceInfo, DeviceKey, Engine, Failure, FailureKind,
    ListOptions, ObjectRef, SystemProbe, SystemSnapshot, TransferOptions,
};
use nsh_core::prelude::*;

const VIRTUAL_ENV: &str = "LVMA_E2E_VIRTUAL";
const CONNECT_FAULT_ENV: &str = "LVMA_E2E_CONNECT_FAULT";
const VIRTUAL_DATA_ENV: &str = "LVMA_E2E_DATA";
const VIRTUAL_SERIAL: &str = "lvma-virtual-001";
const VIRTUAL_INTERNAL_BYTES: u64 = 64 * 1024 * 1024;
const VIRTUAL_CARD_BYTES: u64 = 128 * 1024 * 1024;
const SAMPLE_BOOKS: [(&str, &str); 4] = [
    ("《诡秘之主》爱潜水的乌贼.epub", "epub sample"),
    ("《复盘高手》.pdf", "pdf sample"),
    ("13·67 - Chen Hao Ji.mobi", "mobi sample"),
    ("《科学的广告》.pdf", "pdf sample"),
];
const SAMPLE_FOLDERS: [&str; 3] = ["金融", "漫画", "杂说"];

/// 骡子引擎的桥。
#[module]
pub struct Lvma;

#[native_module("lvma-native")]
fn native(registry: &mut Registry) {
    registry.module::<Lvma>();
}

static ENGINE: LazyLock<Engine> = LazyLock::new(|| {
    if is_virtual_mode() {
        let device = register_virtual_device();
        Engine::with_devices(Arc::new(QuietProbe), vec![device])
    } else {
        Engine::new()
    }
});

fn is_virtual_mode() -> bool {
    cfg!(debug_assertions) && std::env::var(VIRTUAL_ENV).as_deref() == Ok("1")
}

fn virtual_connect_fault() -> Option<Failure> {
    if !is_virtual_mode() {
        return None;
    }
    let kind = std::env::var(CONNECT_FAULT_ENV).ok()?;
    let failure = match kind.as_str() {
        "absent" => Failure::new(FailureKind::DeviceAbsent, "e2e fault: absent"),
        "mode" => Failure::new(
            FailureKind::NotFileTransferMode,
            "e2e fault: not file transfer mode",
        ),
        "daemon" => Failure::new(FailureKind::DaemonHoldsDevice, "e2e fault: daemon"),
        "occupied" => Failure::new(
            FailureKind::OccupiedByApp {
                holder: "OpenMTP (pid 50249)".to_string(),
            },
            "e2e fault: occupied",
        ),
        _ => return None,
    };
    Some(failure)
}
/// 没有消费者时最多保留最近的事件条数，避免无限增长。
const MAX_EVENT_QUEUE: usize = 512;

struct QueueState {
    events: VecDeque<String>,
    closed: bool,
}

/// 单个后台 pump 持有唯一的引擎事件订阅，把事件序列化后放入队列；
/// `next_event` 从队列取事件，避免并发调用时重复订阅事件通道。
struct EventQueue {
    state: Mutex<QueueState>,
    ready: Condvar,
}

impl EventQueue {
    fn new() -> Self {
        Self {
            state: Mutex::new(QueueState {
                events: VecDeque::with_capacity(MAX_EVENT_QUEUE),
                closed: false,
            }),
            ready: Condvar::new(),
        }
    }

    fn push(&self, event: String) {
        if let Ok(mut state) = self.state.lock() {
            if state.events.len() >= MAX_EVENT_QUEUE {
                state.events.pop_front();
            }
            state.events.push_back(event);
            self.ready.notify_one();
        }
    }

    fn close(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.closed = true;
            self.ready.notify_all();
        }
    }

    fn try_pop(&self) -> Result<Option<String>, String> {
        let mut state = self.state.lock().map_err(|_| "事件队列锁坏了".to_string())?;
        Ok(state.events.pop_front())
    }

    fn wait_next(&self) -> Result<String, String> {
        let mut state = self.state.lock().map_err(|_| "事件队列锁坏了".to_string())?;
        loop {
            if let Some(event) = state.events.pop_front() {
                return Ok(event);
            }
            if state.closed {
                return Ok("null".to_string());
            }
            state = self.ready.wait(state).map_err(|_| "事件队列锁坏了".to_string())?;
        }
    }
}

static EVENTS: LazyLock<Arc<EventQueue>> = LazyLock::new(|| {
    let queue = Arc::new(EventQueue::new());
    let producer = Arc::clone(&queue);
    let mut receiver = engine().subscribe();
    let spawned = std::thread::Builder::new()
        .name("lvma-events".to_string())
        .spawn(move || {
            futures::executor::block_on(async move {
                while let Some(event) = receiver.recv().await {
                    if let Ok(text) = json(&event) {
                        producer.push(text);
                    }
                }
                producer.close();
            });
        });
    if spawned.is_err() {
        queue.close();
    }
    queue
});

async fn run_blocking<T, F>(operation: F) -> Result<T, String>
where
    F: FnOnce() -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    blocking(operation)
        .await
        .map_err(|e| format!("后台任务失败：{e}"))?
}

struct QuietProbe;

impl SystemProbe for QuietProbe {
    fn snapshot(&self) -> SystemSnapshot {
        SystemSnapshot::default()
    }
}

fn engine() -> &'static Engine {
    &ENGINE
}

fn register_virtual_device() -> DeviceInfo {
    use mtp_rs::virtual_device::{
        VirtualDeviceConfig, VirtualStorageConfig, register_virtual_device,
    };
    let root = std::env::var(VIRTUAL_DATA_ENV)
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir().join("lvma-virtual-device"));
    let internal = root.join("internal");
    let card = root.join("card");
    let books = internal.join("Books");
    let _ = std::fs::create_dir_all(&books);
    let _ = std::fs::create_dir_all(card.join("Download"));
    for folder in SAMPLE_FOLDERS {
        let _ = std::fs::create_dir_all(books.join(folder));
    }
    for (name, content) in SAMPLE_BOOKS {
        let path = books.join(name);
        if !path.exists() {
            let _ = std::fs::write(path, content);
        }
    }
    let config = VirtualDeviceConfig {
        manufacturer: "ONYX".to_string(),
        model: "Leaf3".to_string(),
        serial: VIRTUAL_SERIAL.to_string(),
        storages: vec![
            VirtualStorageConfig {
                description: "内部共享存储空间".to_string(),
                capacity: VIRTUAL_INTERNAL_BYTES,
                backing_dir: internal,
                read_only: false,
            },
            VirtualStorageConfig {
                description: "boox".to_string(),
                capacity: VIRTUAL_CARD_BYTES,
                backing_dir: card,
                read_only: false,
            },
        ],
        // 应用内写操作都走设备命令，不需要目录监听；虚拟设备的监听器在多存储切换时有偶发重扫竞态。
        watch_backing_dirs: false,
        ..VirtualDeviceConfig::default()
    };
    let info = register_virtual_device(&config);
    DeviceInfo::new(
        DeviceKey {
            location_id: info.location_id,
            serial: info.serial_number.clone(),
        },
        info.manufacturer.clone(),
        info.product.clone(),
    )
}

/// JavaScript 的 number 只精确到 53 位；USB 位置号是 u64，交给界面时转成字符串。
fn key(location_id: &str, serial: Option<String>) -> Result<DeviceKey, String> {
    let parsed = location_id
        .parse::<u64>()
        .map_err(|_| format!("设备位置号不合法：{location_id}"))?;
    Ok(DeviceKey {
        location_id: parsed,
        serial,
    })
}

fn widen_ids(value: &mut serde_json::Value) {
    match value {
        serde_json::Value::Object(map) => {
            if let Some(u) = map.get("location_id").and_then(serde_json::Value::as_u64) {
                map.insert(
                    "location_id".to_string(),
                    serde_json::Value::String(u.to_string()),
                );
            }
            for child in map.values_mut() {
                widen_ids(child);
            }
        }
        serde_json::Value::Array(items) => {
            for item in items {
                widen_ids(item);
            }
        }
        _ => {}
    }
}

fn object(storage_id: u32, handle: u32) -> ObjectRef {
    ObjectRef { storage_id, handle }
}

fn objects(json: &str) -> Result<Vec<ObjectRef>, String> {
    let pairs: Vec<(u32, u32)> = serde_json::from_str(json).map_err(|e| e.to_string())?;
    Ok(pairs
        .into_iter()
        .map(|(storage_id, handle)| object(storage_id, handle))
        .collect())
}

fn policy(text: &str) -> Result<ConflictPolicy, String> {
    match text {
        "ask" => Ok(ConflictPolicy::Ask),
        "overwrite" => Ok(ConflictPolicy::Overwrite),
        "skip" => Ok(ConflictPolicy::Skip),
        "keep_both" => Ok(ConflictPolicy::KeepBoth),
        other => Err(format!("未知的冲突策略：{other}")),
    }
}

fn choice(text: &str) -> Result<ConflictChoice, String> {
    match text {
        "overwrite" => Ok(ConflictChoice::Overwrite),
        "skip" => Ok(ConflictChoice::Skip),
        "keep_both" => Ok(ConflictChoice::KeepBoth),
        other => Err(format!("未知的冲突选择：{other}")),
    }
}

fn safe_file_name(name: &str) -> Result<String, String> {
    let valid = !name.is_empty()
        && name.len() <= 80
        && !name.starts_with('.')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'));
    if !valid {
        return Err(format!("文件名不合法：{name}"));
    }
    Ok(name.to_string())
}

fn transfer_options(policy_text: &str) -> Result<TransferOptions, String> {
    let mut options = TransferOptions::default();
    options.conflict = policy(policy_text)?;
    Ok(options)
}

fn json<T: serde::Serialize>(value: &T) -> Result<String, String> {
    let mut value = serde_json::to_value(value).map_err(|e| e.to_string())?;
    widen_ids(&mut value);
    serde_json::to_string(&value).map_err(|e| e.to_string())
}

fn failure(error: Failure) -> String {
    json(&error).unwrap_or_else(|_| error.detail.clone())
}

#[module]
impl Lvma {
    /// 当前设备列表（重新枚举一次）。
    pub async fn devices() -> Result<String, String> {
        json(&engine().list_devices().await.map_err(failure)?)
    }

    /// 重新枚举设备。
    pub async fn rescan() -> Result<String, String> {
        json(&engine().rescan_devices().await.map_err(failure)?)
    }

    /// 连接设备，返回会话信息（含存储列表）。
    pub async fn connect(location_id: String, serial: Option<String>) -> Result<String, String> {
        if let Some(fault) = virtual_connect_fault() {
            return Err(failure(fault));
        }
        json(
            &engine()
                .connect(key(&location_id, serial)?)
                .await
                .map_err(failure)?,
        )
    }

    /// 断开设备。
    pub async fn disconnect(location_id: String, serial: Option<String>) -> Result<String, String> {
        engine()
            .disconnect(key(&location_id, serial)?)
            .await
            .map_err(failure)?;
        Ok("null".to_string())
    }

    /// 刷新存储列表与容量。
    pub async fn storages(location_id: String, serial: Option<String>) -> Result<String, String> {
        json(
            &engine()
                .storages(key(&location_id, serial)?)
                .await
                .map_err(failure)?,
        )
    }

    /// 列出一个文件夹。
    pub async fn list(
        location_id: String,
        serial: Option<String>,
        storage_id: u32,
        handle: u32,
        include_hidden: bool,
    ) -> Result<String, String> {
        let mut options = ListOptions::default();
        options.include_hidden = include_hidden;
        let entries = engine()
            .list(
                key(&location_id, serial)?,
                object(storage_id, handle),
                options,
            )
            .await
            .map_err(failure)?;
        json(&entries)
    }

    /// 新建文件夹，返回新文件夹的引用。
    pub async fn create_folder(
        location_id: String,
        serial: Option<String>,
        storage_id: u32,
        handle: u32,
        name: String,
    ) -> Result<String, String> {
        json(
            &engine()
                .create_folder(key(&location_id, serial)?, object(storage_id, handle), name)
                .await
                .map_err(failure)?,
        )
    }

    /// 重命名。
    pub async fn rename(
        location_id: String,
        serial: Option<String>,
        storage_id: u32,
        handle: u32,
        new_name: String,
    ) -> Result<String, String> {
        engine()
            .rename(
                key(&location_id, serial)?,
                object(storage_id, handle),
                new_name,
            )
            .await
            .map_err(failure)?;
        Ok("null".to_string())
    }

    /// 删除，`objects` 是 `[[storage_id, handle], ...]` 的 JSON。
    pub async fn delete(
        location_id: String,
        serial: Option<String>,
        objects_json: String,
    ) -> Result<String, String> {
        let items = objects(&objects_json)?;
        json(
            &engine()
                .delete(key(&location_id, serial)?, items)
                .await
                .map_err(failure)?,
        )
    }

    /// 移动，`objects` 是 `[[storage_id, handle], ...]` 的 JSON。
    pub async fn move_objects(
        location_id: String,
        serial: Option<String>,
        objects_json: String,
        dest_storage: u32,
        dest_handle: u32,
        policy_text: String,
    ) -> Result<String, String> {
        let items = objects(&objects_json)?;
        json(
            &engine()
                .move_objects(
                    key(&location_id, serial)?,
                    items,
                    object(dest_storage, dest_handle),
                    policy(&policy_text)?,
                )
                .await
                .map_err(failure)?,
        )
    }

    /// 复制，`objects` 是 `[[storage_id, handle], ...]` 的 JSON。
    pub async fn copy_objects(
        location_id: String,
        serial: Option<String>,
        objects_json: String,
        dest_storage: u32,
        dest_handle: u32,
        policy_text: String,
    ) -> Result<String, String> {
        let items = objects(&objects_json)?;
        json(
            &engine()
                .copy_objects(
                    key(&location_id, serial)?,
                    items,
                    object(dest_storage, dest_handle),
                    policy(&policy_text)?,
                )
                .await
                .map_err(failure)?,
        )
    }

    /// 上传本机文件/文件夹到设备目录，`local_paths` 是路径数组的 JSON；返回传输编号。
    pub async fn upload(
        location_id: String,
        serial: Option<String>,
        local_paths_json: String,
        dest_storage: u32,
        dest_handle: u32,
        policy_text: String,
    ) -> Result<String, String> {
        let paths: Vec<PathBuf> =
            serde_json::from_str(&local_paths_json).map_err(|e| e.to_string())?;
        let id = engine()
            .upload(
                key(&location_id, serial)?,
                paths,
                object(dest_storage, dest_handle),
                transfer_options(&policy_text)?,
            )
            .await
            .map_err(failure)?;
        Ok(id.to_string())
    }

    /// 下载设备对象到本机目录，`objects` 是 `[[storage_id, handle], ...]` 的 JSON；返回传输编号。
    pub async fn download(
        location_id: String,
        serial: Option<String>,
        objects_json: String,
        local_dir: String,
        policy_text: String,
    ) -> Result<String, String> {
        let items = objects(&objects_json)?;
        let id = engine()
            .download(
                key(&location_id, serial)?,
                items,
                PathBuf::from(local_dir),
                transfer_options(&policy_text)?,
            )
            .await
            .map_err(failure)?;
        Ok(id.to_string())
    }

    /// 取消传输。
    pub async fn cancel(transfer_id: u64) -> Result<String, String> {
        engine().cancel(transfer_id).await.map_err(failure)?;
        Ok("null".to_string())
    }

    /// 回答同名冲突。
    pub async fn resolve_conflict(
        request_id: u64,
        choice_text: String,
        apply_to_all: bool,
    ) -> Result<String, String> {
        engine()
            .resolve_conflict(request_id, choice(&choice_text)?, apply_to_all)
            .await
            .map_err(failure)?;
        Ok("null".to_string())
    }

    /// 诊断快照（JSON 字符串）。
    pub async fn diagnose() -> Result<String, String> {
        let diagnostics = engine().diagnose().await.map_err(failure)?;
        let mut value: serde_json::Value =
            serde_json::from_str(&diagnostics.to_json()).map_err(|e| e.to_string())?;
        widen_ids(&mut value);
        serde_json::to_string(&value).map_err(|e| e.to_string())
    }

    /// 等下一条引擎事件；返回事件 JSON，通道关闭时返回 `null`。
    pub async fn next_event() -> Result<String, String> {
        let queue = Arc::clone(&EVENTS);
        if let Some(event) = queue.try_pop()? {
            return Ok(event);
        }
        run_blocking(move || queue.wait_next()).await
    }

    /// 列本机目录（Mac 本地栏）。首次访问 Downloads/Desktop 会触发 macOS 的 TCC 授权。
    pub async fn host_list(path: String) -> Result<String, String> {
        run_blocking(move || {
            let dir = PathBuf::from(&path);
            let reader =
                std::fs::read_dir(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
            let mut entries: Vec<serde_json::Value> = Vec::new();
            for entry in reader.flatten() {
                let meta = entry.metadata().ok();
                let modified_ms = meta
                    .as_ref()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64);
                entries.push(serde_json::json!({
                    "name": entry.file_name().to_string_lossy(),
                    "is_dir": meta.as_ref().is_some_and(|m| m.is_dir()),
                    "size": meta.as_ref().map(|m| m.len()).unwrap_or(0),
                    "modified_ms": modified_ms,
                }));
            }
            entries.sort_by(|a, b| {
                let dir_a = a["is_dir"].as_bool().unwrap_or(false);
                let dir_b = b["is_dir"].as_bool().unwrap_or(false);
                dir_b.cmp(&dir_a).then_with(|| {
                    let name_a = a["name"].as_str().unwrap_or("").to_lowercase();
                    let name_b = b["name"].as_str().unwrap_or("").to_lowercase();
                    name_a.cmp(&name_b)
                })
            });
            json(&entries)
        })
        .await
    }

    /// 把文本保存到 ~/Downloads（导出诊断用），返回保存的路径。
    pub async fn save_text(file_name: String, content: String) -> Result<String, String> {
        run_blocking(move || {
            let name = safe_file_name(&file_name)?;
            let home = std::env::var("HOME").map_err(|_| "没有 HOME 环境变量".to_string())?;
            let dir = PathBuf::from(home).join("Downloads");
            std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
            let path = dir.join(name);
            std::fs::write(&path, content).map_err(|e| format!("{}: {e}", path.display()))?;
            json(&path.to_string_lossy().to_string())
        })
        .await
    }

    /// 本机常用目录（Downloads、Desktop、Documents）。
    pub async fn home_dirs() -> Result<String, String> {
        if is_virtual_mode() {
            if let Ok(dir) = std::env::var("LVMA_E2E_HOST_DIR") {
                let dirs = vec![serde_json::json!({ "name": "测试目录", "path": dir })];
                return json(&dirs);
            }
        }
        let home = std::env::var("HOME").map_err(|_| "没有 HOME 环境变量".to_string())?;
        let home = PathBuf::from(home);
        let dirs: Vec<serde_json::Value> = [
            ("Downloads", "Downloads"),
            ("Desktop", "Desktop"),
            ("Documents", "Documents"),
        ]
        .iter()
        .map(|(label, dir)| {
            serde_json::json!({
                "name": label,
                "path": home.join(dir).to_string_lossy(),
            })
        })
        .collect();
        json(&dirs)
    }
}
