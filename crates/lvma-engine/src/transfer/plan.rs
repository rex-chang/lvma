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
    ConflictGate, DestinationIndex, LocalDestinationKind, ProgressTracker, backup_path_for,
    display_path, download, resolve_local_destination, single_failure, upload, with_note,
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
    let cancel_for_expand = Arc::clone(&cancel);
    let expanded = tokio::task::spawn_blocking(move || {
        tree::expand_local(&local_paths, cancel_for_expand.as_ref())
    })
    .await;
    let (tasks, total_bytes) = match expanded {
        Ok(Ok(expanded)) => expanded,
        Ok(Err(failure)) => return single_failure(transfer_id, failure),
        Err(error) => {
            return single_failure(
                transfer_id,
                Failure::internal(format!("展开本地目录失败：{error}")),
            );
        }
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
        index: DestinationIndex::new(),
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
    index: DestinationIndex,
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
        let mut dest = match self
            .index
            .resolve(
                &self.core,
                &self.key,
                parent_ref,
                &name,
                true,
                true,
                &mut self.gate,
                None,
            )
            .await
        {
            Ok(Some(dest)) => dest,
            Ok(None) => return self.skip(item),
            Err(failure) => return self.record_failure(item, failure),
        };
        if let Some(existing) = dest.merge_into {
            let mut relative = parent;
            relative.push(name);
            self.folders.insert(relative, existing);
            return;
        }
        let created = self
            .core
            .device_op(&self.key, async |device| {
                session::create_folder(device, parent_ref, &dest.name).await
            })
            .await;
        match created {
            Ok(folder) => {
                if let Err(failure) = self.index.commit(&self.core, &self.key, &mut dest).await {
                    self.record_failure(item, failure);
                    return;
                }
                self.index
                    .note_created(parent_ref, &dest.name, folder, true);
                let mut relative = parent;
                relative.push(name);
                self.folders.insert(relative, folder);
            }
            Err(failure) => {
                let mut failure = failure;
                if let Err(error) = self.index.rollback(&self.core, &self.key, dest).await {
                    failure = with_note(failure, format!("旧目标还原失败：{}", error.detail));
                }
                self.record_failure(item, failure);
            }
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
        let mut dest = match self
            .index
            .resolve(
                &self.core,
                &self.key,
                parent_ref,
                &name,
                false,
                true,
                &mut self.gate,
                None,
            )
            .await
        {
            Ok(Some(dest)) => dest,
            Ok(None) => return self.skip(item),
            Err(failure) => return self.record_failure(item, failure),
        };
        self.tracker.start_file(&item, size);
        let spec = upload::UploadSpec {
            local_path: path,
            parent: parent_ref,
            name: dest.name.clone(),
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
            Ok(uploaded) => {
                self.tracker.maybe_emit(&self.core, true);
                match self.index.commit(&self.core, &self.key, &mut dest).await {
                    Ok(()) => {
                        self.index
                            .note_created(parent_ref, &dest.name, uploaded.object, false);
                        self.items.push(TransferItem {
                            name: item,
                            result: ItemResult::Copied {
                                bytes: uploaded.bytes,
                            },
                        });
                    }
                    Err(failure) => self.record_failure(item, failure),
                }
            }
            Err(failure) => {
                let mut failure = failure;
                if let Err(error) = self.index.rollback(&self.core, &self.key, dest).await {
                    failure = with_note(failure, format!("旧目标还原失败：{}", error.detail));
                }
                self.record_failure(item, failure);
            }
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
    let cancel_for_expand = Arc::clone(&cancel);
    let expanded = core
        .device_op(&key, async |device| {
            tree::expand_remote(device, &objects, cancel_for_expand.as_ref()).await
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
        let dest = match resolve_local_destination(
            &self.core,
            &mut self.gate,
            &item,
            &parent_path,
            &safe_name,
            true,
        )
        .await
        {
            Ok(Some(dest)) => dest,
            Ok(None) => return self.skip(item),
            Err(failure) => return self.record_failure(item, failure),
        };
        let ready = match dest.kind {
            LocalDestinationKind::Fresh | LocalDestinationKind::MergeFolder => {
                tokio::fs::create_dir_all(&dest.target)
                    .await
                    .map_err(|error| io_failure(&error))
            }
            LocalDestinationKind::Replace => replace_with_folder(&dest.target).await,
        };
        match ready {
            Ok(()) => {
                let mut relative = parent;
                relative.push(name);
                self.folders.insert(relative, dest.target);
            }
            Err(failure) => self.record_failure(item, failure),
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
        let dest = match resolve_local_destination(
            &self.core,
            &mut self.gate,
            &item,
            &parent_path,
            &safe_name,
            false,
        )
        .await
        {
            Ok(Some(dest)) => dest,
            Ok(None) => return self.skip(item),
            Err(failure) => return self.record_failure(item, failure),
        };
        self.tracker.start_file(&item, size);
        let spec = download::DownloadSpec {
            object,
            target: dest.target,
            expected_size: size,
        };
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

/// 目标位置被同名文件/符号链接占了，而本次要建文件夹：
/// 先把旧文件改名备份，建好文件夹后删备份；建失败则还原。
async fn replace_with_folder(target: &std::path::Path) -> Result<(), Failure> {
    let backup = backup_path_for(target);
    tokio::fs::rename(target, &backup)
        .await
        .map_err(|e| io_failure(&e))?;
    match tokio::fs::create_dir_all(target).await {
        Ok(()) => {
            let _ = tokio::fs::remove_file(&backup).await;
            Ok(())
        }
        Err(error) => {
            let _ = tokio::fs::rename(&backup, target).await;
            Err(io_failure(&error))
        }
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
