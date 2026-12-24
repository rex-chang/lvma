//! 引擎的核心：一个线程、一个单线程运行时；设备、会话、传输和冲突询问都在这里管。
//!
//! 对外是 [`Engine`]：`async fn` 命令加事件通道。设备访问经会话锁串行，短操作持锁做完再放。

use std::collections::HashMap;
use std::future::Future;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use futures::StreamExt;
use mtp_rs::{DeviceEvent, HotplugEvent, MtpDevice};
use tokio::sync::{Mutex, mpsc, oneshot};
use tokio::task::JoinHandle;

use crate::diagnostics::{self, Diagnostics};
use crate::error::{Failure, FailureKind, exclusive, no_session};
use crate::event::{Event, SessionState};
use crate::model::{
    ConflictChoice, ConflictPolicy, CopyItem, CopyOutcome, CopyReport, CopyRoute, DeleteReport,
    DeviceInfo, DeviceKey, Entry, ListOptions, MoveItem, MoveOutcome, MoveReport, MoveRoute,
    ObjectRef, SessionInfo, StorageInfo, Thumbnail, TransferOptions, TransferOutcome,
    TransferReport,
};
use crate::probe::{RealSystemProbe, SystemProbe, SystemSnapshot};
use crate::session::{self, Opened};
use crate::transfer;

/// 设备断开后自动重连的间隔。
const RECONNECT_INTERVAL: Duration = Duration::from_millis(500);
/// 引擎释放时，等传输收尾的时间。
const SHUTDOWN_GRACE: Duration = Duration::from_secs(1);
/// 等界面回答冲突询问时，隔多久检查一次所属传输是否已取消。
const CONFLICT_CANCEL_POLL: Duration = Duration::from_millis(25);
/// 等传输收尾之后，给运行时强制结束的时间。两者相加要小于 3 秒（AE12）。
const SHUTDOWN_FORCE: Duration = Duration::from_millis(1500);

/// 事件接收端。界面循环读它。
pub struct EventReceiver(mpsc::UnboundedReceiver<Event>);

impl EventReceiver {
    pub async fn recv(&mut self) -> Option<Event> {
        self.0.recv().await
    }
}

/// 引擎。可以克隆，克隆出来的句柄指向同一个引擎。
#[derive(Clone)]
pub struct Engine {
    inner: Arc<Inner>,
}

struct Inner {
    handle: Option<tokio::runtime::Handle>,
    core: Option<Arc<Core>>,
    shutdown_tx: Option<std::sync::mpsc::Sender<()>>,
    thread: std::sync::Mutex<Option<std::thread::JoinHandle<()>>>,
}

impl Drop for Inner {
    fn drop(&mut self) {
        self.shutdown_tx.take();
        if let Ok(mut slot) = self.thread.lock()
            && let Some(thread) = slot.take()
        {
            let _ = thread.join();
        }
    }
}

/// 测试用的钩子：给每个数据块加延时。产品构建里这个开关是 0，不起作用。
#[derive(Debug, Default)]
pub(crate) struct TestHooks {
    chunk_delay_ms: AtomicU64,
    skip_device_move: AtomicBool,
    skip_device_copy: AtomicBool,
    fail_source_delete: AtomicBool,
}

impl TestHooks {
    pub(crate) fn set_chunk_delay_ms(&self, ms: u64) {
        self.chunk_delay_ms.store(ms, Ordering::Relaxed);
    }

    pub(crate) fn set_place_faults(
        &self,
        skip_move: bool,
        skip_copy: bool,
        fail_source_delete: bool,
    ) {
        self.skip_device_move.store(skip_move, Ordering::Relaxed);
        self.skip_device_copy.store(skip_copy, Ordering::Relaxed);
        self.fail_source_delete
            .store(fail_source_delete, Ordering::Relaxed);
    }

    pub(crate) fn place_hooks(&self) -> session::PlaceHooks {
        session::PlaceHooks {
            skip_move: self.skip_device_move.load(Ordering::Relaxed),
            skip_copy: self.skip_device_copy.load(Ordering::Relaxed),
            fail_source_delete: self.fail_source_delete.load(Ordering::Relaxed),
        }
    }

    pub(crate) async fn before_chunk(&self) {
        let ms = self.chunk_delay_ms.load(Ordering::Relaxed);
        if ms > 0 {
            tokio::time::sleep(Duration::from_millis(ms)).await;
        }
    }
}

/// 引擎里被各任务共享的状态。
pub(crate) struct Core {
    probe: Arc<dyn SystemProbe>,
    /// 固定设备列表：有值时不再枚举真实 USB。测试和离线演示用。
    fixed_devices: Option<Vec<DeviceInfo>>,
    state: Mutex<State>,
    subscribers: std::sync::Mutex<Vec<mpsc::UnboundedSender<Event>>>,
    hooks: TestHooks,
    is_shutting_down: AtomicBool,
}

struct State {
    devices: Vec<DeviceInfo>,
    sessions: HashMap<DeviceKey, SessionSlot>,
    transfers: HashMap<u64, TransferSlot>,
    conflicts: HashMap<u64, oneshot::Sender<(ConflictChoice, bool)>>,
    next_id: u64,
}

struct SessionSlot {
    handle: SessionHandle,
    /// 这台设备现在的 USB 位置。换了口插时跟着更新；界面手里的会话键不变。
    device_key: DeviceKey,
    is_ready: bool,
    event_task: Option<JoinHandle<()>>,
    reconnect_task: Option<JoinHandle<()>>,
}

struct TransferSlot {
    key: DeviceKey,
    cancel: Arc<AtomicBool>,
    /// 是设备断开导致停下的。报告的结果要写成“已断开”，不能写成“已取消”。
    disconnected: bool,
    task: Option<JoinHandle<()>>,
}

/// 一个会话对设备的访问句柄。短操作经 [`SessionHandle::with_device`] 串行使用设备。
#[derive(Clone)]
pub(crate) struct SessionHandle {
    device: Arc<Mutex<Option<Arc<MtpDevice>>>>,
    storages: Arc<std::sync::Mutex<Vec<StorageInfo>>>,
}

impl SessionHandle {
    fn new(opened: Opened) -> Self {
        Self {
            device: Arc::new(Mutex::new(Some(Arc::new(opened.device)))),
            storages: Arc::new(std::sync::Mutex::new(opened.storages)),
        }
    }

    pub(crate) fn storages_snapshot(&self) -> Vec<StorageInfo> {
        self.storages
            .lock()
            .map(|storages| storages.clone())
            .unwrap_or_default()
    }

    fn set_storages(&self, storages: Vec<StorageInfo>) {
        if let Ok(mut slot) = self.storages.lock() {
            *slot = storages;
        }
    }

    /// 事件循环用的设备引用：拿一次，之后不经过会话锁。
    async fn device_for_events(&self) -> Option<Arc<MtpDevice>> {
        self.device.lock().await.clone()
    }

    /// 拿着会话锁用一次设备。锁在 `job` 结束、返回之后才放。
    pub(crate) async fn with_device<T: Send>(
        &self,
        job: impl AsyncFnOnce(&MtpDevice) -> Result<T, Failure> + Send,
    ) -> Result<T, Failure> {
        let guard = self.device.lock().await;
        let device = guard.as_ref().ok_or_else(no_session)?;
        job(device).await
    }

    async fn close(&self) {
        let taken = self.device.lock().await.take();
        drop(taken);
    }
}

impl Engine {
    /// 用真实的系统探针（`ioreg`、`launchctl print`）起一个引擎。
    pub fn new() -> Self {
        Self::with_probe(Arc::new(RealSystemProbe))
    }

    /// 用给定的系统探针起一个引擎。测试用它返回预设的系统状态。
    pub fn with_probe(probe: Arc<dyn SystemProbe>) -> Self {
        Self::start(probe, None)
    }

    /// 设备列表固定为 `devices`，不再枚举真实 USB。测试和离线演示用。
    pub fn with_devices(probe: Arc<dyn SystemProbe>, devices: Vec<DeviceInfo>) -> Self {
        Self::start(probe, Some(devices))
    }

    fn start(probe: Arc<dyn SystemProbe>, fixed_devices: Option<Vec<DeviceInfo>>) -> Self {
        let (shutdown_tx, shutdown_rx) = std::sync::mpsc::channel::<()>();
        let (ready_tx, ready_rx) =
            std::sync::mpsc::channel::<(tokio::runtime::Handle, Arc<Core>)>();
        let thread = std::thread::Builder::new()
            .name("lvma-engine".to_string())
            .spawn(move || {
                let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                else {
                    return;
                };
                let handle = runtime.handle().clone();
                let core = Arc::new(Core::new(probe, fixed_devices));
                let _ = ready_tx.send((handle, Arc::clone(&core)));
                runtime.block_on(async move {
                    let hotplug = tokio::spawn(hotplug_loop(Arc::clone(&core)));
                    let _ = tokio::task::spawn_blocking(move || {
                        let _ = shutdown_rx.recv();
                    })
                    .await;
                    core.begin_shutdown().await;
                    hotplug.abort();
                });
                runtime.shutdown_timeout(SHUTDOWN_FORCE);
            })
            .ok();
        let ready = ready_rx.recv().ok();
        match (ready, thread) {
            (Some((handle, core)), Some(thread)) => Self {
                inner: Arc::new(Inner {
                    handle: Some(handle),
                    core: Some(core),
                    shutdown_tx: Some(shutdown_tx),
                    thread: std::sync::Mutex::new(Some(thread)),
                }),
            },
            _ => Self {
                inner: Arc::new(Inner {
                    handle: None,
                    core: None,
                    shutdown_tx: None,
                    thread: std::sync::Mutex::new(None),
                }),
            },
        }
    }

    fn core(&self) -> Result<Arc<Core>, Failure> {
        self.inner
            .core
            .clone()
            .ok_or_else(|| Failure::internal("引擎没有启动"))
    }

    async fn call<T: Send + 'static>(
        &self,
        job: impl Future<Output = Result<T, Failure>> + Send + 'static,
    ) -> Result<T, Failure> {
        let Some(handle) = &self.inner.handle else {
            return Err(Failure::internal("引擎没有启动"));
        };
        handle
            .spawn(job)
            .await
            .map_err(|_| Failure::internal("引擎已停止"))?
    }

    /// 订阅事件。可以先订阅再发命令。
    pub fn subscribe(&self) -> EventReceiver {
        match &self.inner.core {
            Some(core) => subscribe(core),
            None => new_receiver().0,
        }
    }

    /// 当前能看到的设备。会顺手重新枚举一次。
    pub async fn list_devices(&self) -> Result<Vec<DeviceInfo>, Failure> {
        let core = self.core()?;
        self.call(async move { Ok(core.rescan().await) }).await
    }

    /// 让引擎重新枚举设备并发出 `DevicesChanged`。UI 在窗口回到前台时可以调。
    pub async fn rescan_devices(&self) -> Result<Vec<DeviceInfo>, Failure> {
        self.list_devices().await
    }

    pub async fn connect(&self, key: DeviceKey) -> Result<SessionInfo, Failure> {
        let core = self.core()?;
        self.call(async move { core.connect(key).await }).await
    }

    pub async fn disconnect(&self, key: DeviceKey) -> Result<(), Failure> {
        let core = self.core()?;
        self.call(async move {
            core.disconnect(&key).await;
            Ok(())
        })
        .await
    }

    pub async fn storages(&self, key: DeviceKey) -> Result<Vec<StorageInfo>, Failure> {
        let core = self.core()?;
        self.call(async move {
            let handle = core.session(&key).await.ok_or_else(no_session)?;
            let storages = handle
                .with_device(async |device| session::read_storages(device).await)
                .await?;
            handle.set_storages(storages.clone());
            Ok(storages)
        })
        .await
    }

    pub async fn list(
        &self,
        key: DeviceKey,
        folder: ObjectRef,
        options: ListOptions,
    ) -> Result<Vec<Entry>, Failure> {
        let core = self.core()?;
        self.call(async move {
            core.device_op(&key, async |device| {
                session::list_children(device, folder, options).await
            })
            .await
        })
        .await
    }

    pub async fn thumbnail(
        &self,
        key: DeviceKey,
        object: ObjectRef,
    ) -> Result<Option<Thumbnail>, Failure> {
        let core = self.core()?;
        self.call(async move {
            let preview = core
                .device_op(&key, async |device| session::preview(device, object).await)
                .await?;
            Ok(preview.map(|(bytes, is_full_image)| Thumbnail {
                bytes,
                is_full_image,
            }))
        })
        .await
    }

    pub async fn create_folder(
        &self,
        key: DeviceKey,
        parent: ObjectRef,
        name: String,
    ) -> Result<ObjectRef, Failure> {
        let core = self.core()?;
        self.call(async move {
            core.device_op(&key, async |device| {
                session::create_folder(device, parent, &name).await
            })
            .await
        })
        .await
    }

    pub async fn rename(
        &self,
        key: DeviceKey,
        object: ObjectRef,
        new_name: String,
    ) -> Result<(), Failure> {
        let core = self.core()?;
        self.call(async move {
            core.device_op(&key, async |device| {
                session::rename(device, object, &new_name).await
            })
            .await
        })
        .await
    }

    pub async fn delete(
        &self,
        key: DeviceKey,
        objects: Vec<ObjectRef>,
    ) -> Result<DeleteReport, Failure> {
        let core = self.core()?;
        self.call(async move {
            core.device_op(&key, async |device| {
                Ok(session::delete_objects(device, &objects).await)
            })
            .await
        })
        .await
    }

    pub async fn move_objects(
        &self,
        key: DeviceKey,
        objects: Vec<ObjectRef>,
        destination: ObjectRef,
        policy: ConflictPolicy,
    ) -> Result<MoveReport, Failure> {
        let core = self.core()?;
        self.call(async move { core.move_objects(&key, &objects, destination, policy).await })
            .await
    }

    pub async fn copy_objects(
        &self,
        key: DeviceKey,
        objects: Vec<ObjectRef>,
        destination: ObjectRef,
        policy: ConflictPolicy,
    ) -> Result<CopyReport, Failure> {
        let core = self.core()?;
        self.call(async move { core.copy_objects(&key, &objects, destination, policy).await })
            .await
    }

    pub async fn upload(
        &self,
        key: DeviceKey,
        local_paths: Vec<PathBuf>,
        destination: ObjectRef,
        options: TransferOptions,
    ) -> Result<u64, Failure> {
        let core = self.core()?;
        self.call(async move {
            core.start_upload(&key, local_paths, destination, options)
                .await
        })
        .await
    }

    pub async fn download(
        &self,
        key: DeviceKey,
        objects: Vec<ObjectRef>,
        local_dir: PathBuf,
        options: TransferOptions,
    ) -> Result<u64, Failure> {
        let core = self.core()?;
        self.call(async move { core.start_download(&key, objects, local_dir, options).await })
            .await
    }

    pub async fn cancel(&self, transfer_id: u64) -> Result<(), Failure> {
        let core = self.core()?;
        self.call(async move { core.cancel_transfer(transfer_id).await })
            .await
    }

    pub async fn resolve_conflict(
        &self,
        request_id: u64,
        choice: ConflictChoice,
        apply_to_all: bool,
    ) -> Result<(), Failure> {
        let core = self.core()?;
        self.call(async move {
            core.resolve_conflict(request_id, choice, apply_to_all)
                .await
        })
        .await
    }

    pub async fn diagnose(&self) -> Result<Diagnostics, Failure> {
        let core = self.core()?;
        self.call(async move { Ok(core.diagnose().await) }).await
    }

    /// 读一个文件的一段：预览、流式播放和核对用。
    pub async fn read_range(
        &self,
        key: DeviceKey,
        object: ObjectRef,
        offset: u64,
        len: u32,
    ) -> Result<Vec<u8>, Failure> {
        let core = self.core()?;
        self.call(async move {
            core.device_op(&key, async |device| {
                session::read_range(device, object, offset, len).await
            })
            .await
        })
        .await
    }

    /// 测试钩子：给每个数据块加延时。
    pub fn set_test_chunk_delay_ms(&self, ms: u64) {
        if let Some(core) = &self.inner.core {
            core.hooks.set_chunk_delay_ms(ms);
        }
    }

    /// 测试钩子：给移动制造故障。参数依次是：跳过设备端移动、跳过设备端复制、复制后不删源。
    pub fn set_test_place_faults(
        &self,
        skip_move: bool,
        skip_copy: bool,
        fail_source_delete: bool,
    ) {
        if let Some(core) = &self.inner.core {
            core.hooks
                .set_place_faults(skip_move, skip_copy, fail_source_delete);
        }
    }
}

impl Default for Engine {
    fn default() -> Self {
        Self::new()
    }
}

pub(crate) fn new_receiver() -> (EventReceiver, mpsc::UnboundedSender<Event>) {
    let (tx, rx) = mpsc::unbounded_channel();
    (EventReceiver(rx), tx)
}

pub(crate) fn subscribe(core: &Core) -> EventReceiver {
    let (receiver, sender) = new_receiver();
    if let Ok(mut subscribers) = core.subscribers.lock() {
        subscribers.push(sender);
    }
    receiver
}

pub(crate) fn emit(core: &Core, event: Event) {
    let Ok(mut subscribers) = core.subscribers.lock() else {
        return;
    };
    subscribers.retain(|subscriber| subscriber.send(event.clone()).is_ok());
}

async fn hotplug_loop(core: Arc<Core>) {
    let mut watch = match mtp_rs::watch_devices() {
        Ok(watch) => watch,
        Err(_) => return,
    };
    while let Some(event) = watch.next().await {
        match event {
            HotplugEvent::Arrived(_) | HotplugEvent::Left(_) => {
                let _ = core.rescan().await;
            }
        }
    }
}

impl Core {
    fn new(probe: Arc<dyn SystemProbe>, fixed_devices: Option<Vec<DeviceInfo>>) -> Self {
        Self {
            probe,
            fixed_devices,
            state: Mutex::new(State {
                devices: Vec::new(),
                sessions: HashMap::new(),
                transfers: HashMap::new(),
                conflicts: HashMap::new(),
                next_id: 1,
            }),
            subscribers: std::sync::Mutex::new(Vec::new()),
            hooks: TestHooks::default(),
            is_shutting_down: AtomicBool::new(false),
        }
    }

    pub(crate) fn hooks(&self) -> &TestHooks {
        &self.hooks
    }

    pub(crate) fn is_shutting_down(&self) -> bool {
        self.is_shutting_down.load(Ordering::Relaxed)
    }

    /// 重新枚举设备：发 `DevicesChanged`，处理到达和离开。
    pub(crate) async fn rescan(self: &Arc<Self>) -> Vec<DeviceInfo> {
        let devices: Vec<DeviceInfo> = match &self.fixed_devices {
            Some(fixed) => fixed.clone(),
            None => MtpDevice::list_devices()
                .unwrap_or_default()
                .iter()
                .map(DeviceInfo::from_mtp)
                .collect(),
        };
        self.apply_devices(devices.clone()).await;
        devices
    }

    async fn apply_devices(self: &Arc<Self>, devices: Vec<DeviceInfo>) {
        let (changed, arrived, left) = {
            let mut state = self.state.lock().await;
            let old = std::mem::replace(&mut state.devices, devices.clone());
            let same =
                old.len() == devices.len() && old.iter().all(|device| devices.contains(device));
            let arrived: Vec<(DeviceKey, DeviceKey)> = devices
                .iter()
                .filter(|device| !old.contains(device))
                .filter_map(|device| {
                    let session_key = state
                        .sessions
                        .keys()
                        .find(|key| key.same_device(&device.key))?
                        .clone();
                    Some((session_key, device.key.clone()))
                })
                .collect();
            let left: Vec<DeviceKey> = old
                .iter()
                .filter(|device| {
                    !devices.contains(device) && state.sessions.contains_key(&device.key)
                })
                .map(|device| device.key.clone())
                .collect();
            (!same, arrived, left)
        };
        if changed {
            emit(self, Event::DevicesChanged { devices });
        }
        for key in left {
            self.mark_disconnected(&key, "设备已拔出".to_string()).await;
        }
        for (session_key, device_key) in arrived {
            self.spawn_reconnect(session_key, device_key).await;
        }
    }

    pub(crate) async fn session(&self, key: &DeviceKey) -> Option<SessionHandle> {
        let state = self.state.lock().await;
        state
            .sessions
            .get(key)
            .filter(|slot| slot.is_ready)
            .map(|slot| slot.handle.clone())
    }

    async fn has_session(&self, key: &DeviceKey) -> bool {
        self.state.lock().await.sessions.contains_key(key)
    }

    /// 连上一台设备。已经有就绪的会话时直接返回它。
    pub(crate) async fn connect(self: &Arc<Self>, key: DeviceKey) -> Result<SessionInfo, Failure> {
        if let Some(handle) = self.session(&key).await {
            return Ok(SessionInfo {
                key,
                storages: handle.storages_snapshot(),
            });
        }
        let opened = match session::open(&key).await {
            Ok(opened) => opened,
            Err(failure) => return Err(self.refine_failure(failure).await),
        };
        self.attach_ready(&key, key.clone(), opened).await
    }

    /// 接口被独占时，问一下系统是谁占着，好让失败种类说对。
    async fn refine_failure(&self, failure: Failure) -> Failure {
        if !matches!(failure.kind, FailureKind::OccupiedByApp { .. }) {
            return failure;
        }
        let snapshot = self.probe.snapshot();
        match diagnostics::exclusive_holder(&snapshot) {
            Some(holder) => exclusive(holder),
            None => Failure::new(
                FailureKind::OccupiedByApp {
                    holder: "未知".to_string(),
                },
                failure.detail,
            ),
        }
    }

    async fn attach_ready(
        self: &Arc<Self>,
        session_key: &DeviceKey,
        device_key: DeviceKey,
        opened: Opened,
    ) -> Result<SessionInfo, Failure> {
        let handle = SessionHandle::new(opened);
        let Some(device) = handle.device_for_events().await else {
            return Err(Failure::internal("会话没有设备"));
        };
        let event_task = tokio::spawn(device_event_loop(
            Arc::clone(self),
            session_key.clone(),
            device,
        ));
        let storages = handle.storages_snapshot();
        {
            let mut state = self.state.lock().await;
            let reconnect_task = state
                .sessions
                .get_mut(session_key)
                .and_then(|slot| slot.reconnect_task.take());
            if let Some(old) = state.sessions.remove(session_key) {
                abort_session_tasks(old);
            }
            if let Some(task) = reconnect_task {
                task.abort();
            }
            state.sessions.insert(
                session_key.clone(),
                SessionSlot {
                    handle,
                    device_key,
                    is_ready: true,
                    event_task: Some(event_task),
                    reconnect_task: None,
                },
            );
        }
        emit(
            self,
            Event::SessionChanged {
                key: session_key.clone(),
                state: SessionState::Ready,
            },
        );
        Ok(SessionInfo {
            key: session_key.clone(),
            storages,
        })
    }

    pub(crate) async fn disconnect(&self, key: &DeviceKey) {
        let slot = self.state.lock().await.sessions.remove(key);
        let Some(slot) = slot else { return };
        let handle = slot.handle.clone();
        abort_session_tasks(slot);
        handle.close().await;
        self.cancel_transfers_of(key, false).await;
    }

    async fn mark_disconnected(&self, key: &DeviceKey, reason: String) {
        let handle = {
            let mut state = self.state.lock().await;
            let Some(slot) = state.sessions.get_mut(key) else {
                return;
            };
            if !slot.is_ready {
                return;
            }
            slot.is_ready = false;
            if let Some(task) = slot.event_task.take() {
                task.abort();
            }
            Some(slot.handle.clone())
        };
        let Some(handle) = handle else { return };
        handle.close().await;
        self.cancel_transfers_of(key, true).await;
        emit(
            self,
            Event::SessionChanged {
                key: key.clone(),
                state: SessionState::Disconnected { reason },
            },
        );
    }

    async fn spawn_reconnect(self: &Arc<Self>, session_key: DeviceKey, device_key: DeviceKey) {
        let mut state = self.state.lock().await;
        let Some(slot) = state.sessions.get_mut(&session_key) else {
            return;
        };
        if slot.is_ready || slot.reconnect_task.is_some() {
            return;
        }
        slot.device_key = device_key.clone();
        let core = Arc::clone(self);
        slot.reconnect_task = Some(tokio::spawn(async move {
            core.reconnect(session_key, device_key).await
        }));
    }

    async fn reconnect(self: &Arc<Self>, session_key: DeviceKey, device_key: DeviceKey) {
        loop {
            if self.is_shutting_down() || !self.has_session(&session_key).await {
                return;
            }
            match session::open(&device_key).await {
                Ok(opened) => {
                    let _ = self.attach_ready(&session_key, device_key, opened).await;
                    return;
                }
                Err(_) => tokio::time::sleep(RECONNECT_INTERVAL).await,
            }
        }
    }

    /// 拿着会话锁做一件事；设备断了就顺手把会话标成断开。
    pub(crate) async fn device_op<T: Send>(
        &self,
        key: &DeviceKey,
        job: impl AsyncFnOnce(&MtpDevice) -> Result<T, Failure> + Send,
    ) -> Result<T, Failure> {
        let handle = self.session(key).await.ok_or_else(no_session)?;
        let result = handle.with_device(job).await;
        if let Err(failure) = &result {
            self.note_op_failure(key, failure).await;
        }
        result
    }

    pub(crate) async fn diagnose(self: &Arc<Self>) -> Diagnostics {
        let devices = self.rescan().await;
        let snapshot: SystemSnapshot = self.probe.snapshot();
        let verdict = diagnostics::verdict(&devices, &snapshot);
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|elapsed| elapsed.as_millis() as u64)
            .unwrap_or_default();
        Diagnostics {
            generated_at_unix_ms: now,
            devices,
            mtp_interface_owner: snapshot.mtp_interface_owner,
            daemon: snapshot.daemon,
            usb_devices: snapshot.usb_devices,
            verdict,
        }
    }

    async fn allocate_id(&self) -> u64 {
        let mut state = self.state.lock().await;
        let id = state.next_id;
        state.next_id += 1;
        id
    }

    /// 发出冲突询问，等界面回答。返回（选择，是否本次全部应用）。
    /// 所属传输被取消时立即按跳过收尾并撤回询问，不让传输卡在无人回答的询问上。
    pub(crate) async fn ask_conflict(
        &self,
        item: String,
        existing: String,
        cancel: Option<Arc<AtomicBool>>,
    ) -> (ConflictChoice, bool) {
        let (sender, mut receiver) = oneshot::channel();
        let request_id = {
            let mut state = self.state.lock().await;
            let id = state.next_id;
            state.next_id += 1;
            state.conflicts.insert(id, sender);
            id
        };
        emit(
            self,
            Event::ConflictRaised {
                request_id,
                item,
                existing_name: existing,
            },
        );
        if cancel.is_none() {
            return receiver.await.unwrap_or((ConflictChoice::Skip, false));
        }
        loop {
            let is_cancelled = cancel
                .as_deref()
                .is_some_and(|flag| flag.load(Ordering::Relaxed));
            if is_cancelled {
                self.state.lock().await.conflicts.remove(&request_id);
                emit(
                    self,
                    Event::ConflictResolved {
                        request_id,
                        choice: ConflictChoice::Skip,
                    },
                );
                return (ConflictChoice::Skip, false);
            }
            match tokio::time::timeout(CONFLICT_CANCEL_POLL, &mut receiver).await {
                Ok(result) => return result.unwrap_or((ConflictChoice::Skip, false)),
                Err(_) => continue,
            }
        }
    }

    pub(crate) async fn resolve_conflict(
        &self,
        request_id: u64,
        choice: ConflictChoice,
        apply_to_all: bool,
    ) -> Result<(), Failure> {
        let sender = self.state.lock().await.conflicts.remove(&request_id);
        let Some(sender) = sender else {
            return Err(Failure::new(
                FailureKind::Internal,
                format!("没有在等的冲突询问：{request_id}"),
            ));
        };
        let _ = sender.send((choice, apply_to_all));
        emit(self, Event::ConflictResolved { request_id, choice });
        Ok(())
    }

    pub(crate) async fn start_upload(
        self: &Arc<Self>,
        key: &DeviceKey,
        local_paths: Vec<PathBuf>,
        destination: ObjectRef,
        options: TransferOptions,
    ) -> Result<u64, Failure> {
        let _ = self.session(key).await.ok_or_else(no_session)?;
        let id = self.allocate_id().await;
        let cancel = Arc::new(AtomicBool::new(false));
        let core = Arc::clone(self);
        let key_for_task = key.clone();
        let cancel_for_task = Arc::clone(&cancel);
        let task = tokio::spawn(async move {
            let report = transfer::run_upload(
                Arc::clone(&core),
                key_for_task,
                id,
                cancel_for_task,
                local_paths,
                destination,
                options,
            )
            .await;
            core.finish_transfer(id, report).await;
        });
        self.state.lock().await.transfers.insert(
            id,
            TransferSlot {
                key: key.clone(),
                cancel,
                disconnected: false,
                task: Some(task),
            },
        );
        Ok(id)
    }

    pub(crate) async fn start_download(
        self: &Arc<Self>,
        key: &DeviceKey,
        objects: Vec<ObjectRef>,
        local_dir: PathBuf,
        options: TransferOptions,
    ) -> Result<u64, Failure> {
        let _ = self.session(key).await.ok_or_else(no_session)?;
        let id = self.allocate_id().await;
        let cancel = Arc::new(AtomicBool::new(false));
        let core = Arc::clone(self);
        let key_for_task = key.clone();
        let cancel_for_task = Arc::clone(&cancel);
        let task = tokio::spawn(async move {
            let report = transfer::run_download(
                Arc::clone(&core),
                key_for_task,
                id,
                cancel_for_task,
                objects,
                local_dir,
                options,
            )
            .await;
            core.finish_transfer(id, report).await;
        });
        self.state.lock().await.transfers.insert(
            id,
            TransferSlot {
                key: key.clone(),
                cancel,
                disconnected: false,
                task: Some(task),
            },
        );
        Ok(id)
    }

    pub(crate) async fn move_objects(
        self: &Arc<Self>,
        key: &DeviceKey,
        objects: &[ObjectRef],
        destination: ObjectRef,
        policy: ConflictPolicy,
    ) -> Result<MoveReport, Failure> {
        self.session(key).await.ok_or_else(no_session)?;
        let mut gate = transfer::ConflictGate::new(policy);
        let mut report = MoveReport::default();
        for object in objects {
            if self.is_shutting_down() {
                break;
            }
            report
                .items
                .push(self.move_one(key, *object, destination, &mut gate).await);
        }
        Ok(report)
    }

    async fn move_one(
        self: &Arc<Self>,
        key: &DeviceKey,
        object: ObjectRef,
        destination: ObjectRef,
        gate: &mut transfer::ConflictGate,
    ) -> MoveItem {
        let fallback_name = format!("#{}", object.handle);
        let info = match self
            .device_op(key, async |device| {
                session::object_info(device, object).await
            })
            .await
        {
            Ok(info) => info,
            Err(failure) => {
                return MoveItem {
                    name: fallback_name,
                    outcome: MoveOutcome::Failed(failure),
                };
            }
        };
        let name = info.filename.clone();
        let is_folder = info.is_folder();
        let resolved =
            transfer::resolve_device_destination(self, key, destination, &name, is_folder, gate)
                .await;
        let final_name = match resolved {
            Ok(Some(final_name)) => final_name,
            Ok(None) => {
                return MoveItem {
                    name,
                    outcome: MoveOutcome::Skipped,
                };
            }
            Err(failure) => {
                return MoveItem {
                    name,
                    outcome: MoveOutcome::Failed(failure),
                };
            }
        };
        self.place_moved(key, object, destination, name, final_name)
            .await
    }

    async fn place_moved(
        self: &Arc<Self>,
        key: &DeviceKey,
        object: ObjectRef,
        destination: ObjectRef,
        name: String,
        final_name: String,
    ) -> MoveItem {
        let Some(handle) = self.session(key).await else {
            return MoveItem {
                name,
                outcome: MoveOutcome::Failed(no_session()),
            };
        };
        // 保留两者：先在原处改成新名字，再挪过去；不然挪过去会盖掉目标里已有的同名条目。
        if final_name != name {
            let renamed = self
                .device_op(key, async |device| {
                    session::rename(device, object, &final_name).await
                })
                .await;
            if let Err(failure) = renamed {
                return MoveItem {
                    name,
                    outcome: MoveOutcome::Failed(failure),
                };
            }
        }
        let hooks = self.hooks.place_hooks();
        let placed = handle
            .with_device(async |device| {
                Ok(session::place_object(device, object, destination, hooks).await)
            })
            .await;
        let (placed_handle, route) = match placed {
            Ok(Ok(placed)) => placed,
            Ok(Err(session::PlaceFailure::Unsupported)) => {
                return match transfer::relay_move(self, key, object, destination, &final_name).await
                {
                    Ok(()) => MoveItem {
                        name,
                        outcome: MoveOutcome::Moved {
                            route: MoveRoute::HostRelay,
                            name: final_name,
                        },
                    },
                    Err(failure) => MoveItem {
                        name,
                        outcome: MoveOutcome::Failed(failure),
                    },
                };
            }
            Ok(Err(session::PlaceFailure::Failed(failure))) => {
                self.note_op_failure(key, &failure).await;
                return MoveItem {
                    name,
                    outcome: MoveOutcome::Failed(failure),
                };
            }
            Err(failure) => {
                return MoveItem {
                    name,
                    outcome: MoveOutcome::Failed(failure),
                };
            }
        };
        let _ = placed_handle;
        MoveItem {
            name,
            outcome: MoveOutcome::Moved {
                route,
                name: final_name,
            },
        }
    }

    pub(crate) async fn copy_objects(
        self: &Arc<Self>,
        key: &DeviceKey,
        objects: &[ObjectRef],
        destination: ObjectRef,
        policy: ConflictPolicy,
    ) -> Result<CopyReport, Failure> {
        self.session(key).await.ok_or_else(no_session)?;
        let mut gate = transfer::ConflictGate::new(policy);
        let mut report = CopyReport::default();
        for object in objects {
            if self.is_shutting_down() {
                break;
            }
            report
                .items
                .push(self.copy_one(key, *object, destination, &mut gate).await);
        }
        Ok(report)
    }

    async fn copy_one(
        self: &Arc<Self>,
        key: &DeviceKey,
        object: ObjectRef,
        destination: ObjectRef,
        gate: &mut transfer::ConflictGate,
    ) -> CopyItem {
        let fallback_name = format!("#{}", object.handle);
        let info = match self
            .device_op(key, async |device| {
                session::object_info(device, object).await
            })
            .await
        {
            Ok(info) => info,
            Err(failure) => {
                return CopyItem {
                    name: fallback_name,
                    outcome: CopyOutcome::Failed(failure),
                };
            }
        };
        let name = info.filename.clone();
        let is_folder = info.is_folder();
        let resolved =
            transfer::resolve_device_destination(self, key, destination, &name, is_folder, gate)
                .await;
        let final_name = match resolved {
            Ok(Some(final_name)) => final_name,
            Ok(None) => {
                return CopyItem {
                    name,
                    outcome: CopyOutcome::Skipped,
                };
            }
            Err(failure) => {
                return CopyItem {
                    name,
                    outcome: CopyOutcome::Failed(failure),
                };
            }
        };
        // 保留两者时源处不改名，只能经本机中转按新名字写入。
        if final_name != name {
            return match transfer::relay_copy(self, key, object, destination, &final_name).await {
                Ok(()) => CopyItem {
                    name,
                    outcome: CopyOutcome::Copied {
                        route: CopyRoute::HostRelay,
                        name: final_name,
                    },
                },
                Err(failure) => CopyItem {
                    name,
                    outcome: CopyOutcome::Failed(failure),
                },
            };
        }
        let Some(handle) = self.session(key).await else {
            return CopyItem {
                name,
                outcome: CopyOutcome::Failed(no_session()),
            };
        };
        let hooks = self.hooks.place_hooks();
        let copied = handle
            .with_device(async |device| {
                Ok(session::copy_object(device, object, destination, hooks).await)
            })
            .await;
        match copied {
            Ok(Ok(_)) => CopyItem {
                name: name.clone(),
                outcome: CopyOutcome::Copied {
                    route: CopyRoute::DeviceCopy,
                    name,
                },
            },
            Ok(Err(session::PlaceFailure::Unsupported)) => {
                match transfer::relay_copy(self, key, object, destination, &final_name).await {
                    Ok(()) => CopyItem {
                        name: name.clone(),
                        outcome: CopyOutcome::Copied {
                            route: CopyRoute::HostRelay,
                            name,
                        },
                    },
                    Err(failure) => CopyItem {
                        name,
                        outcome: CopyOutcome::Failed(failure),
                    },
                }
            }
            Ok(Err(session::PlaceFailure::Failed(failure))) => {
                self.note_op_failure(key, &failure).await;
                CopyItem {
                    name,
                    outcome: CopyOutcome::Failed(failure),
                }
            }
            Err(failure) => CopyItem {
                name,
                outcome: CopyOutcome::Failed(failure),
            },
        }
    }

    async fn note_op_failure(&self, key: &DeviceKey, failure: &Failure) {
        if failure.is_disconnected() {
            self.mark_disconnected(key, failure.detail.clone()).await;
        }
    }

    pub(crate) async fn cancel_transfer(&self, id: u64) -> Result<(), Failure> {
        let state = self.state.lock().await;
        let Some(slot) = state.transfers.get(&id) else {
            return Err(Failure::new(
                FailureKind::Internal,
                format!("没有这个传输：{id}"),
            ));
        };
        slot.cancel.store(true, Ordering::Relaxed);
        Ok(())
    }

    async fn cancel_transfers_of(&self, key: &DeviceKey, is_disconnect: bool) {
        let mut state = self.state.lock().await;
        for slot in state.transfers.values_mut() {
            if &slot.key == key {
                slot.cancel.store(true, Ordering::Relaxed);
                slot.disconnected |= is_disconnect;
            }
        }
    }

    async fn finish_transfer(&self, id: u64, mut report: TransferReport) {
        let slot = self.state.lock().await.transfers.remove(&id);
        if slot.is_some_and(|slot| slot.disconnected) {
            report.outcome = TransferOutcome::Disconnected;
        }
        emit(self, Event::TransferFinished(report));
    }

    /// 引擎要关了：取消所有传输，等它们收尾（最多 [`SHUTDOWN_GRACE`]）。
    async fn begin_shutdown(&self) {
        self.is_shutting_down.store(true, Ordering::Relaxed);
        let tasks: Vec<JoinHandle<()>> = {
            let mut state = self.state.lock().await;
            for slot in state.transfers.values() {
                slot.cancel.store(true, Ordering::Relaxed);
            }
            state
                .transfers
                .drain()
                .filter_map(|(_, slot)| slot.task)
                .collect()
        };
        let _ = tokio::time::timeout(SHUTDOWN_GRACE, async {
            for task in tasks {
                let _ = task.await;
            }
        })
        .await;
    }
}

fn abort_session_tasks(slot: SessionSlot) {
    if let Some(task) = slot.event_task {
        task.abort();
    }
    if let Some(task) = slot.reconnect_task {
        task.abort();
    }
}

async fn device_event_loop(core: Arc<Core>, key: DeviceKey, device: Arc<MtpDevice>) {
    loop {
        match session::next_device_event(&device).await {
            Ok(Some(event)) => handle_device_event(&core, &key, event).await,
            Ok(None) => {
                if core.is_shutting_down() {
                    return;
                }
            }
            Err(failure) => {
                if failure.is_disconnected() {
                    core.mark_disconnected(&key, failure.detail).await;
                }
                return;
            }
        }
    }
}

async fn handle_device_event(core: &Arc<Core>, key: &DeviceKey, event: DeviceEvent) {
    match event {
        DeviceEvent::ObjectAdded { .. }
        | DeviceEvent::ObjectRemoved { .. }
        | DeviceEvent::ObjectInfoChanged { .. } => {
            emit(core, Event::DirectoryChanged { key: key.clone() });
        }
        DeviceEvent::StoreAdded { .. }
        | DeviceEvent::StoreRemoved { .. }
        | DeviceEvent::StorageInfoChanged { .. } => {
            emit(core, Event::StoragesChanged { key: key.clone() });
        }
        DeviceEvent::DeviceReset => {
            core.mark_disconnected(key, "设备复位".to_string()).await;
        }
        _ => {}
    }
}
