//! 骡子（lvma）的引擎：通过 MTP 访问设备，做目录、传输、设备端文件操作和诊断。
//!
//! 引擎不依赖任何界面框架：它自己起一个线程和一个单线程运行时，对外是 `async fn` 命令加事件通道。
//! 界面只通过 [`Engine`] 使用设备；这里导出的类型不含任何 mtp-rs 的类型。
//!
//! ```no_run
//! # async fn demo() -> Result<(), lvma_engine::Failure> {
//! let engine = lvma_engine::Engine::new();
//! let mut events = engine.subscribe();
//! for device in engine.list_devices().await? {
//!     let session = engine.connect(device.key).await?;
//!     println!("{} 个存储", session.storages.len());
//! }
//! while let Some(event) = events.recv().await {
//!     println!("{event:?}");
//! }
//! # Ok(())
//! # }
//! ```

mod diagnostics;
mod engine;
mod error;
mod event;
mod model;
mod probe;
mod session;
mod sort;
mod transfer;

pub use diagnostics::{Diagnostics, Verdict};
pub use engine::{Engine, EventReceiver};
pub use error::{Failure, FailureKind};
pub use event::{Event, SessionState};
pub use model::{
    ConflictChoice, ConflictPolicy, CopyItem, CopyOutcome, CopyReport, CopyRoute, DeleteReport,
    DeviceInfo, DeviceKey, DeviceTimestamp, Entry, ItemResult, ListOptions, MoveItem, MoveOutcome,
    MoveReport, MoveRoute, ObjectRef, ROOT_HANDLE, SessionInfo, SkipReason, StorageInfo, Thumbnail,
    TransferItem, TransferOptions, TransferOutcome, TransferProgress, TransferReport,
};
pub use probe::{
    DaemonState, RealSystemProbe, SystemProbe, SystemSnapshot, UsbDeviceReport, UsbInterfaceReport,
};
