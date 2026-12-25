//! `lvma-native`：驴马（lvma）Native Shell 原生桥接模块。
//!
//! 持有全局单例 [`lvma_engine::Engine`] 与有界事件队列，供前端 TSX 通过 `LvmaBridge` 调用。

mod bridge;
mod local_fs;
mod virtual_fixture;

use std::collections::VecDeque;
use std::sync::{Arc, Mutex, OnceLock};

use lvma_engine::Engine;
use nsh_core::prelude::*;

pub use bridge::{
    BatchRenameReport, CopyItemView, CopyReportView, DeleteReportView, DeviceView, DiagnosticsView,
    EventView, FileEntryView, LocalDirView, LocalVolumeView, LvmaBridge, MoveItemView,
    MoveReportView, RenamePair, SessionView, StorageView,
};

const MAX_EVENT_QUEUE: usize = 512;

#[native_module("lvma-native")]
fn native(registry: &mut Registry) {
    registry.module::<LvmaBridge>();
}

pub(crate) struct BridgeRuntime {
    pub(crate) engine: Engine,
    events: Arc<Mutex<VecDeque<EventView>>>,
}

impl BridgeRuntime {
    fn new() -> Self {
        let engine = if virtual_fixture::is_enabled() {
            virtual_fixture::create_virtual_engine()
        } else {
            Engine::new()
        };
        let events = Arc::new(Mutex::new(VecDeque::<EventView>::with_capacity(64)));
        let events_bg = Arc::clone(&events);
        let mut rx = engine.subscribe();

        let _ = std::thread::Builder::new()
            .name("lvma-bridge-events".to_string())
            .spawn(move || {
                futures::executor::block_on(async move {
                    while let Some(ev) = rx.recv().await {
                        let view = bridge::event_to_view(ev);
                        if let Ok(mut queue) = events_bg.lock() {
                            if queue.len() >= MAX_EVENT_QUEUE {
                                // 优先丢弃最旧的进度事件，尽量保住冲突、会话和传输结束等控制事件。
                                if let Some(position) = queue
                                    .iter()
                                    .position(|event| event.kind == "transfer_progress")
                                {
                                    queue.remove(position);
                                } else {
                                    queue.pop_front();
                                }
                            }
                            queue.push_back(view);
                        }
                    }
                });
            });

        Self { engine, events }
    }

    pub(crate) fn drain_events(&self) -> Vec<EventView> {
        match self.events.lock() {
            Ok(mut queue) => queue.drain(..).collect(),
            Err(_) => Vec::new(),
        }
    }
}

static RUNTIME: OnceLock<BridgeRuntime> = OnceLock::new();
static INSTANCE_LOCK: OnceLock<Mutex<Option<std::fs::File>>> = OnceLock::new();

pub(crate) fn runtime() -> &'static BridgeRuntime {
    RUNTIME.get_or_init(BridgeRuntime::new)
}

/// 尝试获取应用单实例排他锁。
/// - 测试虚拟设备模式下直接返回 `true`。
/// - 若已持有锁（同一进程重复调用），返回 `true`。
/// - 若被其他 `lvma` 进程持有，则尝试唤起已有实例并返回 `false`。
pub(crate) fn acquire_single_instance() -> bool {
    if virtual_fixture::is_enabled() {
        return true;
    }
    let cell = INSTANCE_LOCK.get_or_init(|| Mutex::new(None));
    let Ok(mut guard) = cell.lock() else {
        return true;
    };
    if guard.is_some() {
        return true;
    }
    let lock_path = std::env::temp_dir().join("com.lvma.app.instance.lock");
    let Ok(file) = std::fs::OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .truncate(false)
        .open(&lock_path)
    else {
        return true;
    };
    match file.try_lock() {
        Ok(()) => {
            *guard = Some(file);
            true
        }
        Err(_) => {
            let _ = std::process::Command::new("/usr/bin/open")
                .arg("-b")
                .arg("com.lvma.app")
                .spawn();
            false
        }
    }
}
