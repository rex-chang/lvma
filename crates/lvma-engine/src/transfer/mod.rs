//! 传输的共用部分：冲突处理、进度、以及对外入口。

pub(crate) mod download;
mod plan;
pub(crate) mod relay;
pub(crate) mod tree;
pub(crate) mod upload;

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::engine::{Core, emit};
use crate::error::{Failure, FailureKind, io_failure};
use crate::event::Event;
use crate::model::{
    ConflictChoice, ConflictPolicy, DeviceKey, Entry, ListOptions, ObjectRef, TransferProgress,
    TransferReport,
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
/// 覆盖时旧目标改名搁置的前缀。
const BACKUP_PREFIX: &str = ".lvma-backup-";
/// 备份名里保留的原文件名最长字符数。
const BACKUP_NAME_LIMIT: usize = 80;

/// 冲突处理：按策略决定；策略是“先问我”时问界面，界面可以“本次全部应用”。
pub(crate) struct ConflictGate {
    pub policy: ConflictPolicy,
    cancel: Option<Arc<AtomicBool>>,
}

impl ConflictGate {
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

/// 覆盖已有条目时，旧对象先改名搁到一边：新数据完整落地后才删除；
/// 失败时还原回原名，旧文件不丢。
struct DeviceBackup {
    entry: Entry,
    backup_name: String,
}

/// 设备上目标位置的解析结果。
pub(crate) struct DeviceDestination {
    /// 最终使用的名字。
    pub name: String,
    /// 覆盖已有文件夹且选择并入时，直接使用这个已有文件夹。
    pub merge_into: Option<ObjectRef>,
    backup: Option<DeviceBackup>,
    folder: ObjectRef,
}

/// 一个目标文件夹内已有名字的缓存：批量上传/移动/复制时避免每项都整目录列出。
#[derive(Default)]
pub(crate) struct DestinationIndex {
    folders: HashMap<ObjectRef, HashMap<String, Entry>>,
}

impl DestinationIndex {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    /// 丢弃某个文件夹的缓存（设备端移动/复制/外部改动后）。
    pub(crate) fn invalidate(&mut self, folder: ObjectRef) {
        self.folders.remove(&folder);
    }

    async fn ensure_loaded(
        &mut self,
        core: &Arc<Core>,
        key: &DeviceKey,
        folder: ObjectRef,
    ) -> Result<(), Failure> {
        if self.folders.contains_key(&folder) {
            return Ok(());
        }
        let entries = core
            .device_op(key, async |device| {
                session::list_children(
                    device,
                    folder,
                    ListOptions {
                        include_hidden: true,
                    },
                )
                .await
            })
            .await?;
        let map = entries
            .into_iter()
            .map(|entry| (entry.name.to_lowercase(), entry))
            .collect();
        self.folders.insert(folder, map);
        Ok(())
    }

    async fn lookup(
        &mut self,
        core: &Arc<Core>,
        key: &DeviceKey,
        folder: ObjectRef,
        name: &str,
    ) -> Result<Option<Entry>, Failure> {
        self.ensure_loaded(core, key, folder).await?;
        Ok(self
            .folders
            .get(&folder)
            .and_then(|map| map.get(&name.to_lowercase()))
            .cloned())
    }

    fn cache_remove(&mut self, folder: ObjectRef, name: &str) {
        if let Some(map) = self.folders.get_mut(&folder) {
            map.remove(&name.to_lowercase());
        }
    }

    fn cache_insert(&mut self, folder: ObjectRef, entry: Entry) {
        if let Some(map) = self.folders.get_mut(&folder) {
            map.insert(entry.name.to_lowercase(), entry);
        }
    }

    /// 某个文件夹里刚新建/落地的条目。
    pub(crate) fn note_created(
        &mut self,
        folder: ObjectRef,
        name: &str,
        object: ObjectRef,
        is_folder: bool,
    ) {
        self.cache_insert(
            folder,
            Entry {
                object,
                name: name.to_string(),
                is_folder,
                size: 0,
                modified: None,
            },
        );
    }

    /// 解决设备上目标位置的重名冲突，返回最终名字；`None` 表示跳过。
    ///
    /// 覆盖时不会直接删除旧目标：已有对象先改名成隐藏备份（或文件夹直接并入），
    /// 新内容验证成功后由 [`Self::commit`] 删除备份，失败则由 [`Self::rollback`] 还原。
    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn resolve(
        &mut self,
        core: &Arc<Core>,
        key: &DeviceKey,
        folder: ObjectRef,
        name: &str,
        is_folder: bool,
        merge_folders: bool,
        gate: &mut ConflictGate,
        source: Option<ObjectRef>,
    ) -> Result<Option<DeviceDestination>, Failure> {
        let Some(existing) = self.lookup(core, key, folder, name).await? else {
            return Ok(Some(DeviceDestination {
                name: name.to_string(),
                merge_into: None,
                backup: None,
                folder,
            }));
        };
        if source == Some(existing.object) {
            return Err(Failure::new(
                FailureKind::InvalidName,
                format!("源和目标在同一个文件夹：{name}"),
            ));
        }
        let choice = gate.decide(core, name, &existing.name).await;
        match choice {
            ConflictChoice::Skip => Ok(None),
            ConflictChoice::KeepBoth => {
                let unique = self.unique_name(core, key, folder, name, is_folder).await?;
                Ok(Some(DeviceDestination {
                    name: unique,
                    merge_into: None,
                    backup: None,
                    folder,
                }))
            }
            ConflictChoice::Overwrite => {
                if merge_folders && is_folder && existing.is_folder {
                    return Ok(Some(DeviceDestination {
                        name: name.to_string(),
                        merge_into: Some(existing.object),
                        backup: None,
                        folder,
                    }));
                }
                let backup_name = backup_name_for(&existing.name);
                core.device_op(key, async |device| {
                    session::rename(device, existing.object, &backup_name).await
                })
                .await?;
                self.cache_remove(folder, &existing.name);
                let mut backup_entry = existing.clone();
                backup_entry.name = backup_name.clone();
                self.cache_insert(folder, backup_entry.clone());
                Ok(Some(DeviceDestination {
                    name: name.to_string(),
                    merge_into: None,
                    backup: Some(DeviceBackup {
                        entry: existing,
                        backup_name,
                    }),
                    folder,
                }))
            }
        }
    }

    async fn unique_name(
        &mut self,
        core: &Arc<Core>,
        key: &DeviceKey,
        folder: ObjectRef,
        name: &str,
        is_folder: bool,
    ) -> Result<String, Failure> {
        self.ensure_loaded(core, key, folder).await?;
        let Some(map) = self.folders.get(&folder) else {
            return Err(Failure::internal("目标文件夹缓存丢失"));
        };
        for index in LOCAL_INDEX_START.. {
            let candidate = session::numbered_name(name, is_folder, index);
            if !map.contains_key(&candidate.to_lowercase()) {
                return Ok(candidate);
            }
        }
        Err(Failure::internal("找不到可用的新名字"))
    }

    /// 新数据已完整落地：删除旧备份。
    pub(crate) async fn commit(
        &mut self,
        core: &Arc<Core>,
        key: &DeviceKey,
        dest: &mut DeviceDestination,
    ) -> Result<(), Failure> {
        let Some(backup) = dest.backup.take() else {
            return Ok(());
        };
        let object = backup.entry.object;
        let backup_name = backup.backup_name.clone();
        match core
            .device_op(key, async |device| {
                let report = session::delete_objects(device, &[object]).await;
                match report.failure {
                    Some(failure) => Err(failure),
                    None => Ok(()),
                }
            })
            .await
        {
            Ok(()) => {
                // 新条目由调用方通过 `note_created` 或 `invalidate` 写回缓存。
                self.cache_remove(dest.folder, &backup_name);
                Ok(())
            }
            Err(failure) => Err(Failure {
                kind: failure.kind,
                detail: format!(
                    "新条目已就位，但旧备份 {} 删除失败：{}",
                    backup.backup_name, failure.detail
                ),
            }),
        }
    }

    /// 新数据没有落地：把改名搁置的旧对象还原回原名。
    pub(crate) async fn rollback(
        &mut self,
        core: &Arc<Core>,
        key: &DeviceKey,
        dest: DeviceDestination,
    ) -> Result<(), Failure> {
        let Some(backup) = dest.backup else {
            return Ok(());
        };
        let entry = backup.entry;
        match core
            .device_op(key, async |device| {
                session::rename(device, entry.object, &entry.name).await
            })
            .await
        {
            Ok(()) => {
                self.cache_remove(dest.folder, &backup.backup_name);
                self.cache_insert(dest.folder, entry);
                Ok(())
            }
            Err(failure) => Err(Failure {
                kind: failure.kind,
                detail: format!(
                    "旧条目备份 {} 还原为 {} 失败：{}",
                    backup.backup_name, entry.name, failure.detail
                ),
            }),
        }
    }
}

/// 本机目标位置的处理方式。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LocalDestinationKind {
    /// 目标不存在。
    Fresh,
    /// 目标已有同名文件夹且本次也是文件夹：并入它，不删已有内容。
    MergeFolder,
    /// 目标已有同名非文件夹（或类型不同）：写入时用临时文件原子替换。
    Replace,
}

/// 本机目标位置的解析结果。
#[derive(Debug)]
pub(crate) struct LocalDestination {
    pub target: PathBuf,
    pub kind: LocalDestinationKind,
}

/// 解决本机目标位置的同名冲突。覆盖时不在写入前删除旧文件：
/// 文件用临时文件写完再原子改名替换/文件夹先改名备份，失败可还原。
pub(crate) async fn resolve_local_destination(
    core: &Core,
    gate: &mut ConflictGate,
    item: &str,
    parent: &Path,
    name: &str,
    is_folder: bool,
) -> Result<Option<LocalDestination>, Failure> {
    let target = parent.join(name);
    let metadata = match tokio::fs::symlink_metadata(&target).await {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(Some(LocalDestination {
                target,
                kind: LocalDestinationKind::Fresh,
            }));
        }
        Err(error) => return Err(io_failure(&error)),
    };
    match gate.decide(core, item, name).await {
        ConflictChoice::Skip => Ok(None),
        ConflictChoice::Overwrite => {
            let kind = if is_folder && metadata.is_dir() {
                LocalDestinationKind::MergeFolder
            } else {
                LocalDestinationKind::Replace
            };
            Ok(Some(LocalDestination { target, kind }))
        }
        ConflictChoice::KeepBoth => Ok(Some(LocalDestination {
            target: first_free_local_name(parent, name, is_folder).await,
            kind: LocalDestinationKind::Fresh,
        })),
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

/// 为将要被替换的目标挑一个同目录下的隐藏备份路径。
pub(crate) fn backup_path_for(target: &Path) -> PathBuf {
    let parent = target.parent().unwrap_or_else(|| Path::new("."));
    parent.join(format!("{BACKUP_PREFIX}{}", unique_suffix()))
}

/// 旧目标改名搁置时用的设备端隐藏名字。
fn backup_name_for(name: &str) -> String {
    let sanitized: String = name
        .chars()
        .take(BACKUP_NAME_LIMIT)
        .map(|ch| if ch == '/' || ch == '\0' { '_' } else { ch })
        .collect();
    format!("{BACKUP_PREFIX}{}-{sanitized}", unique_suffix())
}

/// 在失败的说明后追加一条备注（清理/还原失败的可见性）。
pub(crate) fn with_note(mut failure: Failure, note: impl AsRef<str>) -> Failure {
    failure.detail = format!("{}；{}", failure.detail, note.as_ref());
    failure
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
