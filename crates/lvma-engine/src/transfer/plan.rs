//! 传输的执行：上传和下载各一个运行器，共用冲突、进度、结果的处理。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use mtp_rs::DateTime;

use crate::engine::Core;
use crate::error::{Failure, FailureKind, io_failure};
use crate::model::{
    DeviceKey, ItemResult, ObjectRef, SkipReason, TransferItem, TransferOptions, TransferOutcome,
    TransferReport,
};
use crate::session;
use crate::transfer::tree::{self, LocalTask, RemoteTask};
use crate::transfer::{
    ConflictGate, ProgressTracker, display_path, download, resolve_device_destination,
    resolve_local_destination, single_failure, upload,
};

pub(crate) async fn run_upload(
    core: Arc<Core>,
    key: DeviceKey,
    transfer_id: u64,
    cancel: Arc<AtomicBool>,
    local_paths: Vec<PathBuf>,
    destination: ObjectRef,
    options: TransferOptions,
) -> TransferReport {
    let (tasks, total_bytes) = match tree::expand_local(&local_paths) {
        Ok(expanded) => expanded,
        Err(failure) => return single_failure(transfer_id, failure),
    };
    let file_count = tasks
        .iter()
        .filter(|task| matches!(task, LocalTask::File { .. }))
        .count();
    let gate = ConflictGate::with_cancel(options.conflict, cancel.clone());
    let mut run = UploadRun {
        core,
        key,
        cancel,
        options,
        gate,
        items: Vec::new(),
        folders: HashMap::from([(Vec::new(), destination)]),
        tracker: ProgressTracker::new(transfer_id, file_count, total_bytes),
        transfer_id,
        is_cancelled: false,
        is_disconnected: false,
    };
    for task in tasks {
        if run.should_stop() {
            break;
        }
        run.execute(task).await;
    }
    run.finish()
}

struct UploadRun {
    core: Arc<Core>,
    key: DeviceKey,
    cancel: Arc<AtomicBool>,
    options: TransferOptions,
    gate: ConflictGate,
    items: Vec<TransferItem>,
    folders: HashMap<Vec<String>, ObjectRef>,
    tracker: ProgressTracker,
    transfer_id: u64,
    is_cancelled: bool,
    is_disconnected: bool,
}

impl UploadRun {
    fn should_stop(&mut self) -> bool {
        if self.cancel.load(Ordering::Relaxed) {
            self.is_cancelled = true;
        }
        self.is_cancelled || self.is_disconnected
    }

    async fn execute(&mut self, task: LocalTask) {
        match task {
            LocalTask::Dir { parent, name } => self.make_dir(parent, name).await,
            LocalTask::File {
                parent,
                path,
                name,
                size,
                modified,
            } => {
                self.send_file(parent, path, name, size, modified).await;
            }
        }
    }

    async fn make_dir(&mut self, parent: Vec<String>, name: String) {
        let item = display_path(&parent, &name);
        let Some(parent_ref) = self.folders.get(&parent).copied() else {
            self.skip(item);
            return;
        };
        let resolved = match resolve_device_destination(
            &self.core,
            &self.key,
            parent_ref,
            &name,
            true,
            &mut self.gate,
        )
        .await
        {
            Ok(Some(resolved)) => resolved,
            Ok(None) => return self.skip(item),
            Err(failure) => return self.record_failure(item, failure),
        };
        let created = self
            .core
            .device_op(&self.key, async |device| {
                session::create_folder(device, parent_ref, &resolved).await
            })
            .await;
        match created {
            Ok(folder) => {
                let mut relative = parent;
                relative.push(name);
                self.folders.insert(relative, folder);
            }
            Err(failure) => self.record_failure(item, failure),
        }
    }

    async fn send_file(
        &mut self,
        parent: Vec<String>,
        path: PathBuf,
        name: String,
        size: u64,
        modified: Option<DateTime>,
    ) {
        let item = display_path(&parent, &name);
        let Some(parent_ref) = self.folders.get(&parent).copied() else {
            self.skip(item);
            return;
        };
        let resolved = match resolve_device_destination(
            &self.core,
            &self.key,
            parent_ref,
            &name,
            false,
            &mut self.gate,
        )
        .await
        {
            Ok(Some(resolved)) => resolved,
            Ok(None) => return self.skip(item),
            Err(failure) => return self.record_failure(item, failure),
        };
        self.tracker.start_file(&item, size);
        let spec = upload::UploadSpec {
            local_path: path,
            parent: parent_ref,
            name: resolved,
            size,
            modified,
            verify: self.options.verify,
        };
        let Self {
            core,
            key,
            cancel,
            tracker,
            ..
        } = self;
        let result = upload::upload_file(core, key, spec, cancel, &mut |bytes| {
            tracker.advance(bytes);
            tracker.maybe_emit(core, false);
        })
        .await;
        match result {
            Ok(bytes) => {
                self.tracker.maybe_emit(&self.core, true);
                self.items.push(TransferItem {
                    name: item,
                    result: ItemResult::Copied { bytes },
                });
            }
            Err(failure) => self.record_failure(item, failure),
        }
    }

    fn skip(&mut self, item: String) {
        self.items.push(TransferItem {
            name: item,
            result: ItemResult::Skipped {
                reason: SkipReason::Conflict,
            },
        });
    }

    fn record_failure(&mut self, item: String, failure: Failure) {
        self.note_failure(&failure);
        self.items.push(TransferItem {
            name: item,
            result: ItemResult::Failed(failure),
        });
    }

    fn note_failure(&mut self, failure: &Failure) {
        if failure.kind == FailureKind::Cancelled {
            self.is_cancelled = true;
        }
        if failure.is_disconnected() {
            self.is_disconnected = true;
        }
    }

    fn finish(mut self) -> TransferReport {
        self.should_stop();
        self.tracker.maybe_emit(&self.core, true);
        finish_report(
            self.transfer_id,
            self.items,
            self.is_cancelled,
            self.is_disconnected,
        )
    }
}

pub(crate) async fn run_download(
    core: Arc<Core>,
    key: DeviceKey,
    transfer_id: u64,
    cancel: Arc<AtomicBool>,
    objects: Vec<ObjectRef>,
    local_dir: PathBuf,
    options: TransferOptions,
) -> TransferReport {
    let expanded = core
        .device_op(&key, async |device| {
            tree::expand_remote(device, &objects).await
        })
        .await;
    let (tasks, total_bytes) = match expanded {
        Ok(expanded) => expanded,
        Err(failure) => return single_failure(transfer_id, failure),
    };
    if let Err(error) = tokio::fs::create_dir_all(&local_dir).await {
        return single_failure(transfer_id, io_failure(&error));
    }
    let file_count = tasks
        .iter()
        .filter(|task| matches!(task, RemoteTask::File { .. }))
        .count();
    let gate = ConflictGate::with_cancel(options.conflict, cancel.clone());
    let mut run = DownloadRun {
        core,
        key,
        cancel,
        gate,
        items: Vec::new(),
        folders: HashMap::from([(Vec::new(), local_dir)]),
        tracker: ProgressTracker::new(transfer_id, file_count, total_bytes),
        transfer_id,
        is_cancelled: false,
        is_disconnected: false,
    };
    for task in tasks {
        if run.should_stop() {
            break;
        }
        run.execute(task).await;
    }
    run.finish()
}

struct DownloadRun {
    core: Arc<Core>,
    key: DeviceKey,
    cancel: Arc<AtomicBool>,
    gate: ConflictGate,
    items: Vec<TransferItem>,
    folders: HashMap<Vec<String>, PathBuf>,
    tracker: ProgressTracker,
    transfer_id: u64,
    is_cancelled: bool,
    is_disconnected: bool,
}

impl DownloadRun {
    fn should_stop(&mut self) -> bool {
        if self.cancel.load(Ordering::Relaxed) {
            self.is_cancelled = true;
        }
        self.is_cancelled || self.is_disconnected
    }

    async fn execute(&mut self, task: RemoteTask) {
        match task {
            RemoteTask::Dir { parent, name } => self.make_dir(parent, name).await,
            RemoteTask::File {
                parent,
                object,
                name,
                size,
            } => self.get_file(parent, object, name, size).await,
        }
    }

    async fn make_dir(&mut self, parent: Vec<String>, name: String) {
        let item = display_path(&parent, &name);
        let Some(parent_path) = self.folders.get(&parent).cloned() else {
            return self.skip(item);
        };
        let safe_name = match tree::safe_local_name(&name) {
            Ok(safe) => safe.to_string(),
            Err(failure) => return self.record_failure(item, failure),
        };
        let target = match resolve_local_destination(
            &self.core,
            &mut self.gate,
            &item,
            &parent_path,
            &safe_name,
            true,
        )
        .await
        {
            Ok(Some(target)) => target,
            Ok(None) => return self.skip(item),
            Err(failure) => return self.record_failure(item, failure),
        };
        match tokio::fs::create_dir_all(&target).await {
            Ok(()) => {
                let mut relative = parent;
                relative.push(name);
                self.folders.insert(relative, target);
            }
            Err(error) => self.record_failure(item, io_failure(&error)),
        }
    }

    async fn get_file(&mut self, parent: Vec<String>, object: ObjectRef, name: String, size: u64) {
        let item = display_path(&parent, &name);
        let Some(parent_path) = self.folders.get(&parent).cloned() else {
            return self.skip(item);
        };
        let safe_name = match tree::safe_local_name(&name) {
            Ok(safe) => safe.to_string(),
            Err(failure) => return self.record_failure(item, failure),
        };
        let target = match resolve_local_destination(
            &self.core,
            &mut self.gate,
            &item,
            &parent_path,
            &safe_name,
            false,
        )
        .await
        {
            Ok(Some(target)) => target,
            Ok(None) => return self.skip(item),
            Err(failure) => return self.record_failure(item, failure),
        };
        self.tracker.start_file(&item, size);
        let spec = download::DownloadSpec { object, target };
        let Self {
            core,
            key,
            cancel,
            tracker,
            ..
        } = self;
        let result = download::download_file(core, key, &spec, cancel, &mut |bytes| {
            tracker.advance(bytes);
            tracker.maybe_emit(core, false);
        })
        .await;
        match result {
            Ok(bytes) => {
                self.tracker.maybe_emit(&self.core, true);
                self.items.push(TransferItem {
                    name: item,
                    result: ItemResult::Copied { bytes },
                });
            }
            Err(failure) => self.record_failure(item, failure),
        }
    }

    fn skip(&mut self, item: String) {
        self.items.push(TransferItem {
            name: item,
            result: ItemResult::Skipped {
                reason: SkipReason::Conflict,
            },
        });
    }

    fn record_failure(&mut self, item: String, failure: Failure) {
        if failure.kind == FailureKind::Cancelled {
            self.is_cancelled = true;
        }
        if failure.is_disconnected() {
            self.is_disconnected = true;
        }
        self.items.push(TransferItem {
            name: item,
            result: ItemResult::Failed(failure),
        });
    }

    fn finish(mut self) -> TransferReport {
        self.should_stop();
        self.tracker.maybe_emit(&self.core, true);
        finish_report(
            self.transfer_id,
            self.items,
            self.is_cancelled,
            self.is_disconnected,
        )
    }
}

fn finish_report(
    transfer_id: u64,
    items: Vec<TransferItem>,
    is_cancelled: bool,
    is_disconnected: bool,
) -> TransferReport {
    let has_failure = items
        .iter()
        .any(|item| matches!(item.result, ItemResult::Failed(_)));
    let outcome = if is_disconnected {
        TransferOutcome::Disconnected
    } else if is_cancelled {
        TransferOutcome::Cancelled
    } else if has_failure {
        TransferOutcome::Failed
    } else {
        TransferOutcome::Completed
    };
    TransferReport {
        transfer_id,
        outcome,
        items,
    }
}
