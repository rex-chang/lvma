//! 传输的共用部分：冲突处理、进度、以及对外入口。

pub(crate) mod download;
mod plan;
mod relay;
pub(crate) mod tree;
pub(crate) mod upload;

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::engine::{Core, emit};
use crate::error::{Failure, io_failure};
use crate::event::Event;
use crate::model::{
    ConflictChoice, ConflictPolicy, DeviceKey, ObjectRef, TransferProgress, TransferReport,
};
use crate::session;

pub(crate) use plan::{run_download, run_upload};
pub(crate) use relay::{relay_copy, relay_move};

/// 进度事件最短的间隔。
pub(crate) const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);
/// 算速度用的滚动窗口。
pub(crate) const SPEED_WINDOW: Duration = Duration::from_secs(2);
/// 保留两者时本地候选名字的序号起点。
const LOCAL_INDEX_START: u32 = 2;

/// 冲突处理：按策略决定；策略是“先问我”时问界面，界面可以“本次全部应用”。
pub(crate) struct ConflictGate {
    pub policy: ConflictPolicy,
    cancel: Option<Arc<AtomicBool>>,
}

impl ConflictGate {
    pub(crate) fn new(policy: ConflictPolicy) -> Self {
        Self {
            policy,
            cancel: None,
        }
    }

    pub(crate) fn with_cancel(policy: ConflictPolicy, cancel: Arc<AtomicBool>) -> Self {
        Self {
            policy,
            cancel: Some(cancel),
        }
    }

    pub(crate) async fn decide(
        &mut self,
        core: &Core,
        item: &str,
        existing: &str,
    ) -> ConflictChoice {
        match self.policy {
            ConflictPolicy::Ask => {
                let (choice, apply_to_all) = core
                    .ask_conflict(item.to_string(), existing.to_string(), self.cancel.clone())
                    .await;
                if apply_to_all {
                    self.policy = choice.policy();
                }
                choice
            }
            ConflictPolicy::Overwrite => ConflictChoice::Overwrite,
            ConflictPolicy::Skip => ConflictChoice::Skip,
            ConflictPolicy::KeepBoth => ConflictChoice::KeepBoth,
        }
    }
}

/// 解决设备上目标位置的同名冲突。返回最终用的名字；`None` 表示跳过。
/// 覆盖时把已有的删掉；保留两者时取一个没被用过的名字。
pub(crate) async fn resolve_device_destination(
    core: &Arc<Core>,
    key: &DeviceKey,
    folder: ObjectRef,
    name: &str,
    is_folder: bool,
    gate: &mut ConflictGate,
) -> Result<Option<String>, Failure> {
    let existing = core
        .device_op(key, async |device| {
            session::find_conflict(device, folder, name).await
        })
        .await?;
    let Some(existing) = existing else {
        return Ok(Some(name.to_string()));
    };
    let choice = gate.decide(core, name, &existing.name).await;
    match choice {
        ConflictChoice::Skip => Ok(None),
        ConflictChoice::KeepBoth => {
            let unique = core
                .device_op(key, async |device| {
                    session::unique_name(device, folder, name, is_folder).await
                })
                .await?;
            Ok(Some(unique))
        }
        ConflictChoice::Overwrite => {
            let object = existing.object;
            let report = core
                .device_op(key, async |device| {
                    Ok(session::delete_objects(device, &[object]).await)
                })
                .await?;
            match report.failure {
                Some(failure) => Err(failure),
                None => Ok(Some(name.to_string())),
            }
        }
    }
}

/// 解决本机目标位置的同名冲突。返回最终用的路径；`None` 表示跳过。
pub(crate) async fn resolve_local_destination(
    core: &Core,
    gate: &mut ConflictGate,
    item: &str,
    parent: &Path,
    name: &str,
    is_folder: bool,
) -> Result<Option<PathBuf>, Failure> {
    let target = parent.join(name);
    let metadata = match tokio::fs::symlink_metadata(&target).await {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Some(target)),
        Err(error) => return Err(io_failure(&error)),
    };
    match gate.decide(core, item, name).await {
        ConflictChoice::Skip => Ok(None),
        ConflictChoice::Overwrite => {
            let removed = if metadata.is_dir() {
                tokio::fs::remove_dir_all(&target).await
            } else {
                tokio::fs::remove_file(&target).await
            };
            removed.map_err(|error| io_failure(&error))?;
            Ok(Some(target))
        }
        ConflictChoice::KeepBoth => Ok(Some(first_free_local_name(parent, name, is_folder).await)),
    }
}

async fn first_free_local_name(parent: &Path, name: &str, is_folder: bool) -> PathBuf {
    for index in LOCAL_INDEX_START.. {
        let candidate = parent.join(session::numbered_name(name, is_folder, index));
        if tokio::fs::symlink_metadata(&candidate).await.is_err() {
            return candidate;
        }
    }
    parent.join(session::numbered_name(name, is_folder, u32::MAX))
}

/// 进度和速度。一个传输只有一个任务在驱动它，所以不用锁。
pub(crate) struct ProgressTracker {
    transfer_id: u64,
    file_count: usize,
    file_index: usize,
    file_name: String,
    file_total_bytes: u64,
    file_bytes: u64,
    total_bytes: u64,
    grand_total_bytes: u64,
    samples: VecDeque<(Instant, u64)>,
    last_emit: Option<Instant>,
}

impl ProgressTracker {
    pub(crate) fn new(transfer_id: u64, file_count: usize, grand_total_bytes: u64) -> Self {
        Self {
            transfer_id,
            file_count,
            file_index: 0,
            file_name: String::new(),
            file_total_bytes: 0,
            file_bytes: 0,
            total_bytes: 0,
            grand_total_bytes,
            samples: VecDeque::new(),
            last_emit: None,
        }
    }

    pub(crate) fn start_file(&mut self, name: &str, size: u64) {
        self.file_index += 1;
        self.file_name = name.to_string();
        self.file_total_bytes = size;
        self.file_bytes = 0;
    }

    pub(crate) fn advance(&mut self, bytes: u64) {
        self.file_bytes += bytes;
        self.total_bytes += bytes;
    }

    /// 到了间隔（或 `force`）就发一个进度事件。
    pub(crate) fn maybe_emit(&mut self, core: &Core, force: bool) {
        let now = Instant::now();
        if !force
            && self
                .last_emit
                .is_some_and(|last| now.duration_since(last) < PROGRESS_INTERVAL)
        {
            return;
        }
        self.last_emit = Some(now);
        emit(core, Event::TransferProgress(self.snapshot(now)));
    }

    fn snapshot(&mut self, now: Instant) -> TransferProgress {
        self.samples.push_back((now, self.total_bytes));
        while let Some((at, _)) = self.samples.front() {
            if now.duration_since(*at) > SPEED_WINDOW {
                self.samples.pop_front();
            } else {
                break;
            }
        }
        let bytes_per_second = match (self.samples.front(), self.samples.back()) {
            (Some((first_at, first_bytes)), Some((last_at, last_bytes))) => {
                let elapsed = last_at.duration_since(*first_at).as_secs_f64();
                if elapsed > 0.0 && last_bytes > first_bytes {
                    ((last_bytes - first_bytes) as f64 / elapsed) as u64
                } else {
                    0
                }
            }
            _ => 0,
        };
        TransferProgress {
            transfer_id: self.transfer_id,
            file_index: self.file_index,
            file_count: self.file_count,
            file_name: self.file_name.clone(),
            file_bytes: self.file_bytes,
            file_total_bytes: self.file_total_bytes,
            total_bytes: self.total_bytes,
            grand_total_bytes: self.grand_total_bytes,
            bytes_per_second,
        }
    }
}

/// 清单里的显示名：相对路径用 `/` 连起来。
pub(crate) fn display_path(parent: &[String], name: &str) -> String {
    if parent.is_empty() {
        return name.to_string();
    }
    format!("{}/{}", parent.join("/"), name)
}

/// 整个传输没能开始时的报告：一条失败项。
pub(crate) fn single_failure(transfer_id: u64, failure: Failure) -> TransferReport {
    use crate::model::{ItemResult, TransferItem, TransferOutcome};
    TransferReport {
        transfer_id,
        outcome: TransferOutcome::Failed,
        items: vec![TransferItem {
            name: "(全部)".to_string(),
            result: ItemResult::Failed(failure),
        }],
    }
}

/// 临时目录用的唯一后缀。
pub(crate) fn unique_suffix() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or_default()
}
