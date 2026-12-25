//! Native Shell JS 桥接数据类型与 `LvmaBridge` 方法实现。

use std::collections::HashSet;
use std::path::PathBuf;

use lvma_engine::{
    ConflictChoice, ConflictPolicy, CopyOutcome, CopyReport, CopyRoute, DeleteReport, DeviceInfo,
    DeviceKey, DeviceTimestamp, Diagnostics, Entry, Event, ListOptions, MoveOutcome, MoveReport,
    MoveRoute, ObjectRef, SessionInfo, SessionState, StorageInfo, TransferOptions, TransferOutcome,
    Verdict,
};
use nsh_core::prelude::*;

use crate::{local_fs, runtime};

/// 设备信息视图。
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct DeviceView {
    /// 以十进制字符串传输 64 位 USB location_id，避免 JS 53 位浮点精度丢失。
    pub location_id: String,
    pub serial: Option<String>,
    pub manufacturer: Option<String>,
    pub model: Option<String>,
}

/// 存储卷信息视图。
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct StorageView {
    pub id: u32,
    pub description: String,
    pub free_bytes: u64,
    pub total_bytes: u64,
    pub is_writable: bool,
}

/// 会话连接成功视图。
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct SessionView {
    pub location_id: String,
    pub serial: Option<String>,
    pub storages: Vec<StorageView>,
}

/// 文件或文件夹条目视图（同时用于设备侧与 Mac 本地侧）。
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct FileEntryView {
    pub name: String,
    pub path: String,
    pub storage_id: u32,
    pub handle: u32,
    pub is_folder: bool,
    pub size: u64,
    pub modified: Option<String>,
}

/// Mac 本地目录列举结果（包含展开后的规范路径）。
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct LocalDirView {
    pub path: String,
    pub entries: Vec<FileEntryView>,
}

/// macOS `/Volumes` 下的外置存储卷（U 盘 / 移动硬盘 / SD 卡等）。
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct LocalVolumeView {
    pub name: String,
    pub path: String,
}

/// 批量重命名的单条映射。
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct RenamePair {
    pub handle: u32,
    pub local_path: Option<String>,
    pub new_name: String,
}

/// 批量重命名执行结果。
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct BatchRenameReport {
    pub succeeded: usize,
    pub failed: usize,
    pub errors: Vec<String>,
}

/// 删除执行结果。
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct DeleteReportView {
    pub deleted: Vec<String>,
    pub remaining: Vec<String>,
    pub error: Option<String>,
}

/// 移动单项结果。
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct MoveItemView {
    pub name: String,
    /// `"moved"` | `"skipped"` | `"failed"`
    pub status: String,
    pub route: Option<String>,
    pub landed_name: Option<String>,
    pub error: Option<String>,
}

/// 移动操作报告。
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct MoveReportView {
    pub items: Vec<MoveItemView>,
}

/// 复制单项结果。
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct CopyItemView {
    pub name: String,
    /// `"copied"` | `"skipped"` | `"failed"`
    pub status: String,
    pub route: Option<String>,
    pub landed_name: Option<String>,
    pub error: Option<String>,
}

/// 复制操作报告。
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct CopyReportView {
    pub items: Vec<CopyItemView>,
}

/// 诊断快照视图。
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct DiagnosticsView {
    /// `"no_device"` | `"not_file_transfer_mode"` | `"ready"` | `"occupied_by_app"` | `"daemon_holds_device"`
    pub verdict: String,
    pub holder: Option<String>,
    pub daemon_running: bool,
    pub device_count: usize,
    pub json: String,
}

/// 引擎事件视图，供前端 `pollEvents()` 批量拉取。
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct EventView {
    /// `"devices_changed"` | `"session_changed"` | `"storages_changed"` | `"directory_changed"`
    /// | `"transfer_progress"` | `"conflict_raised"` | `"conflict_resolved"` | `"transfer_finished"`
    pub kind: String,
    pub device_location_id: Option<String>,
    pub device_serial: Option<String>,
    pub session_state: Option<String>,
    pub reason: Option<String>,
    pub transfer_id: Option<u64>,
    pub file_index: Option<usize>,
    pub file_count: Option<usize>,
    pub file_name: Option<String>,
    pub file_bytes: Option<u64>,
    pub file_total_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
    pub grand_total_bytes: Option<u64>,
    pub bytes_per_second: Option<u64>,
    pub request_id: Option<u64>,
    pub conflict_item: Option<String>,
    pub existing_name: Option<String>,
    pub conflict_choice: Option<String>,
    pub transfer_outcome: Option<String>,
    pub payload_json: Option<String>,
}

/// 驴马（lvma）原生桥接模块，封装 `lvma-engine` 与 Mac 本地文件系统能力。
#[module]
pub struct LvmaBridge;

#[module]
impl LvmaBridge {
    /// 获取应用单实例锁；若已有实例运行则唤起对方并返回 `false`。
    pub async fn acquire_single_instance() -> Result<bool, String> {
        Ok(crate::acquire_single_instance())
    }

    /// 列出当前可见的 MTP 设备。
    pub async fn list_devices() -> Result<Vec<DeviceView>, String> {
        let devices = runtime()
            .engine
            .list_devices()
            .await
            .map_err(|e| e.to_string())?;
        Ok(devices.into_iter().map(device_to_view).collect())
    }

    /// 重新扫描 MTP 设备并触发 `devices_changed` 事件。
    pub async fn rescan_devices() -> Result<Vec<DeviceView>, String> {
        let devices = runtime()
            .engine
            .rescan_devices()
            .await
            .map_err(|e| e.to_string())?;
        Ok(devices.into_iter().map(device_to_view).collect())
    }

    /// 连接指定设备并返回其存储列表。
    pub async fn connect(
        location_id: String,
        serial: Option<String>,
    ) -> Result<SessionView, String> {
        let key = parse_device_key(&location_id, serial)?;
        let session = runtime()
            .engine
            .connect(key)
            .await
            .map_err(|e| e.to_string())?;
        Ok(session_to_view(session))
    }

    /// 断开指定设备会话。
    pub async fn disconnect(location_id: String, serial: Option<String>) -> Result<(), String> {
        let key = parse_device_key(&location_id, serial)?;
        runtime()
            .engine
            .disconnect(key)
            .await
            .map_err(|e| e.to_string())
    }

    /// 刷新并返回设备的存储卷列表。
    pub async fn storages(
        location_id: String,
        serial: Option<String>,
    ) -> Result<Vec<StorageView>, String> {
        let key = parse_device_key(&location_id, serial)?;
        let list = runtime()
            .engine
            .storages(key)
            .await
            .map_err(|e| e.to_string())?;
        Ok(list.into_iter().map(storage_to_view).collect())
    }

    /// 列出设备某个目录的子条目（`folder_handle == 0` 表示根目录）。
    pub async fn list_device_dir(
        location_id: String,
        serial: Option<String>,
        storage_id: u32,
        folder_handle: u32,
        include_hidden: bool,
    ) -> Result<Vec<FileEntryView>, String> {
        let key = parse_device_key(&location_id, serial)?;
        let folder = ObjectRef {
            storage_id,
            handle: folder_handle,
        };
        let mut options = ListOptions::default();
        options.include_hidden = include_hidden;
        let entries = runtime()
            .engine
            .list(key, folder, options)
            .await
            .map_err(|e| e.to_string())?;
        Ok(entries.into_iter().map(entry_to_view).collect())
    }

    /// 列出 Mac 本地目录（支持 `~` 展开）。
    pub async fn list_local_dir(
        path: String,
        include_hidden: bool,
    ) -> Result<LocalDirView, String> {
        run_blocking(move || local_fs::list_local_dir(&path, include_hidden)).await
    }

    /// 列出 macOS `/Volumes` 下已挂载的外置存储卷（自动过滤系统启动盘）。
    pub async fn list_local_volumes() -> Result<Vec<LocalVolumeView>, String> {
        run_blocking(local_fs::list_local_volumes).await
    }

    /// 创建文件夹（支持本地目录或设备目录）。
    pub async fn create_folder(
        is_local: bool,
        location_id: String,
        serial: Option<String>,
        storage_id: u32,
        parent_handle: u32,
        local_parent: Option<String>,
        name: String,
    ) -> Result<u32, String> {
        if is_local {
            let parent = local_parent.ok_or_else(|| "缺少本地父目录路径".to_string())?;
            run_blocking(move || local_fs::create_local_folder(&parent, &name)).await?;
            return Ok(0);
        }
        let key = parse_device_key(&location_id, serial)?;
        let parent = ObjectRef {
            storage_id,
            handle: parent_handle,
        };
        let created = runtime()
            .engine
            .create_folder(key, parent, name)
            .await
            .map_err(|e| e.to_string())?;
        Ok(created.handle)
    }

    /// 重命名单个文件或文件夹（支持本地或设备）。
    pub async fn rename_item(
        is_local: bool,
        location_id: String,
        serial: Option<String>,
        storage_id: u32,
        handle: u32,
        local_path: Option<String>,
        new_name: String,
    ) -> Result<(), String> {
        if is_local {
            let path = local_path.ok_or_else(|| "缺少本地文件路径".to_string())?;
            return run_blocking(move || local_fs::rename_local(&path, &new_name)).await;
        }
        let key = parse_device_key(&location_id, serial)?;
        let obj = ObjectRef { storage_id, handle };
        runtime()
            .engine
            .rename(key, obj, new_name)
            .await
            .map_err(|e| e.to_string())
    }

    /// 批量重命名：执行前先全量校验无非法名称、无重复目标名，再顺序执行。
    pub async fn batch_rename(
        is_local: bool,
        location_id: String,
        serial: Option<String>,
        storage_id: u32,
        pairs: Vec<RenamePair>,
    ) -> Result<BatchRenameReport, String> {
        let mut seen = HashSet::new();
        for pair in &pairs {
            let valid = local_fs::validate_entry_name(&pair.new_name)?;
            let normalized = valid.to_lowercase();
            if !seen.insert(normalized) {
                return Err(format!("批量重命名存在重复目标名称：{valid}"));
            }
        }

        if is_local {
            return run_blocking(move || {
                let mut succeeded = 0usize;
                let mut failed = 0usize;
                let mut errors = Vec::new();
                for pair in pairs {
                    match pair.local_path {
                        Some(path) => match local_fs::rename_local(&path, &pair.new_name) {
                            Ok(()) => succeeded += 1,
                            Err(e) => {
                                failed += 1;
                                errors.push(e);
                            }
                        },
                        None => {
                            failed += 1;
                            errors.push(format!("缺少本地路径：{}", pair.new_name));
                        }
                    }
                }
                Ok(BatchRenameReport {
                    succeeded,
                    failed,
                    errors,
                })
            })
            .await;
        }

        let key = parse_device_key(&location_id, serial)?;
        let engine = runtime().engine.clone();
        let mut succeeded = 0usize;
        let mut failed = 0usize;
        let mut errors = Vec::new();
        for pair in pairs {
            let obj = ObjectRef {
                storage_id,
                handle: pair.handle,
            };
            match engine.rename(key.clone(), obj, pair.new_name.clone()).await {
                Ok(()) => succeeded += 1,
                Err(e) => {
                    failed += 1;
                    errors.push(format!("{}：{e}", pair.new_name));
                }
            }
        }
        Ok(BatchRenameReport {
            succeeded,
            failed,
            errors,
        })
    }

    /// 删除多个文件或文件夹（支持本地或设备）。
    pub async fn delete_items(
        is_local: bool,
        location_id: String,
        serial: Option<String>,
        storage_id: u32,
        handles: Vec<u32>,
        local_paths: Vec<String>,
    ) -> Result<DeleteReportView, String> {
        if is_local {
            return run_blocking(move || Ok(local_fs::delete_local(&local_paths))).await;
        }
        let key = parse_device_key(&location_id, serial)?;
        let objects: Vec<ObjectRef> = handles
            .into_iter()
            .map(|handle| ObjectRef { storage_id, handle })
            .collect();
        let report = runtime()
            .engine
            .delete(key, objects)
            .await
            .map_err(|e| e.to_string())?;
        Ok(delete_report_to_view(report))
    }

    /// 在设备内同卷或跨卷移动条目。
    pub async fn move_device_items(
        location_id: String,
        serial: Option<String>,
        src_storage_id: u32,
        handles: Vec<u32>,
        dst_storage_id: u32,
        dst_folder_handle: u32,
        conflict_policy: String,
    ) -> Result<MoveReportView, String> {
        let key = parse_device_key(&location_id, serial)?;
        let objects: Vec<ObjectRef> = handles
            .into_iter()
            .map(|handle| ObjectRef {
                storage_id: src_storage_id,
                handle,
            })
            .collect();
        let destination = ObjectRef {
            storage_id: dst_storage_id,
            handle: dst_folder_handle,
        };
        let policy = parse_conflict_policy(&conflict_policy)?;
        let report = runtime()
            .engine
            .move_objects(key, objects, destination, policy)
            .await
            .map_err(|e| e.to_string())?;
        Ok(move_report_to_view(report))
    }

    /// 在 Mac 本地（含外置卷）移动条目到目标目录（支持跨卷）。
    pub async fn move_local_items(paths: Vec<String>, dst_dir: String) -> Result<usize, String> {
        run_blocking(move || local_fs::move_local_items(&paths, &dst_dir)).await
    }

    /// 在设备内复制条目。
    pub async fn copy_device_items(
        location_id: String,
        serial: Option<String>,
        src_storage_id: u32,
        handles: Vec<u32>,
        dst_storage_id: u32,
        dst_folder_handle: u32,
        conflict_policy: String,
    ) -> Result<CopyReportView, String> {
        let key = parse_device_key(&location_id, serial)?;
        let objects: Vec<ObjectRef> = handles
            .into_iter()
            .map(|handle| ObjectRef {
                storage_id: src_storage_id,
                handle,
            })
            .collect();
        let destination = ObjectRef {
            storage_id: dst_storage_id,
            handle: dst_folder_handle,
        };
        let policy = parse_conflict_policy(&conflict_policy)?;
        let report = runtime()
            .engine
            .copy_objects(key, objects, destination, policy)
            .await
            .map_err(|e| e.to_string())?;
        Ok(copy_report_to_view(report))
    }

    /// 将 Mac 本地路径列表上传到设备目标目录，返回传输编号。
    pub async fn upload_paths(
        location_id: String,
        serial: Option<String>,
        local_paths: Vec<String>,
        dst_storage_id: u32,
        dst_folder_handle: u32,
        conflict_policy: String,
        verify: bool,
    ) -> Result<u64, String> {
        let key = parse_device_key(&location_id, serial)?;
        let paths: Vec<PathBuf> = local_paths
            .iter()
            .map(|p| local_fs::expand_path(p))
            .collect();
        let destination = ObjectRef {
            storage_id: dst_storage_id,
            handle: dst_folder_handle,
        };
        let options = TransferOptions::new(parse_conflict_policy(&conflict_policy)?, verify);
        runtime()
            .engine
            .upload(key, paths, destination, options)
            .await
            .map_err(|e| e.to_string())
    }

    /// 将设备上的条目下载到 Mac 本地目录，返回传输编号。
    pub async fn download_items(
        location_id: String,
        serial: Option<String>,
        storage_id: u32,
        handles: Vec<u32>,
        local_dir: String,
        conflict_policy: String,
        verify: bool,
    ) -> Result<u64, String> {
        let key = parse_device_key(&location_id, serial)?;
        let objects: Vec<ObjectRef> = handles
            .into_iter()
            .map(|handle| ObjectRef { storage_id, handle })
            .collect();
        let dir = local_fs::expand_path(&local_dir);
        let options = TransferOptions::new(parse_conflict_policy(&conflict_policy)?, verify);
        runtime()
            .engine
            .download(key, objects, dir, options)
            .await
            .map_err(|e| e.to_string())
    }

    /// 取消正在进行的传输。
    pub async fn cancel_transfer(transfer_id: u64) -> Result<(), String> {
        runtime()
            .engine
            .cancel(transfer_id)
            .await
            .map_err(|e| e.to_string())
    }

    /// 回复同名冲突询问（`choice`: `"overwrite"` | `"skip"` | `"keep_both"`）。
    pub async fn resolve_conflict(
        request_id: u64,
        choice: String,
        apply_to_all: bool,
    ) -> Result<(), String> {
        let parsed = parse_conflict_choice(&choice)?;
        runtime()
            .engine
            .resolve_conflict(request_id, parsed, apply_to_all)
            .await
            .map_err(|e| e.to_string())
    }

    /// 获取设备图片的 `data:image/...;base64,...` 预览 URI。
    pub async fn thumbnail(
        location_id: String,
        serial: Option<String>,
        storage_id: u32,
        handle: u32,
    ) -> Result<Option<String>, String> {
        let key = parse_device_key(&location_id, serial)?;
        let obj = ObjectRef { storage_id, handle };
        let thumb = runtime()
            .engine
            .thumbnail(key, obj)
            .await
            .map_err(|e| e.to_string())?;
        Ok(thumb.map(|t| {
            let mime = sniff_image_mime(&t.bytes);
            format!("data:{mime};base64,{}", encode_base64(&t.bytes))
        }))
    }

    /// 用 macOS 默认应用打开条目：本地直接打开，设备侧先下载到临时目录再打开。
    pub async fn open_item(
        is_local: bool,
        location_id: String,
        serial: Option<String>,
        storage_id: u32,
        handle: u32,
        name: String,
        local_path: Option<String>,
    ) -> Result<String, String> {
        if is_local {
            let path = local_path.ok_or_else(|| "缺少本地文件路径".to_string())?;
            let expanded = local_fs::expand_path(&path).to_string_lossy().into_owned();
            let open_target = expanded.clone();
            run_blocking(move || local_fs::open_path_in_system(&open_target)).await?;
            return Ok(expanded);
        }

        let safe_name = local_fs::validate_entry_name(&name)?.to_string();
        let preview_dir = std::env::temp_dir()
            .join("lvma-preview")
            .join(format!("{storage_id}-{handle}"));
        let dir_for_create = preview_dir.clone();
        run_blocking(move || {
            std::fs::create_dir_all(&dir_for_create)
                .map_err(|e| format!("创建临时预览目录失败：{e}"))
        })
        .await?;

        let key = parse_device_key(&location_id, serial)?;
        let obj = ObjectRef { storage_id, handle };
        let engine = runtime().engine.clone();
        let mut rx = engine.subscribe();
        let transfer_id = engine
            .download(
                key,
                vec![obj],
                preview_dir.clone(),
                TransferOptions::new(ConflictPolicy::Overwrite, false),
            )
            .await
            .map_err(|e| e.to_string())?;

        while let Some(ev) = rx.recv().await {
            if let Event::TransferFinished(report) = ev
                && report.transfer_id == transfer_id
            {
                if report.outcome != TransferOutcome::Completed {
                    return Err(format!("预览下载未完成：{:?}", report.outcome));
                }
                break;
            }
        }

        let target = preview_dir.join(&safe_name);
        let target_str = target.to_string_lossy().into_owned();
        let open_target = target_str.clone();
        run_blocking(move || local_fs::open_path_in_system(&open_target)).await?;
        Ok(target_str)
    }

    /// 在 Finder 中定位本地文件或文件夹。
    pub async fn reveal_in_finder(path: String) -> Result<(), String> {
        run_blocking(move || local_fs::reveal_in_finder(&path)).await
    }

    /// 获取系统与设备诊断快照（格式化 JSON + 结论）。
    pub async fn diagnose() -> Result<DiagnosticsView, String> {
        let diag = runtime()
            .engine
            .diagnose()
            .await
            .map_err(|e| e.to_string())?;
        Ok(diagnostics_to_view(&diag))
    }

    /// 导出诊断快照 JSON 到指定路径（未指定时默认写到桌面），返回写入路径。
    pub async fn export_diagnostics(path: Option<String>) -> Result<String, String> {
        let diag = runtime()
            .engine
            .diagnose()
            .await
            .map_err(|e| e.to_string())?;
        let json = diag.to_json();
        let timestamp = diag.generated_at_unix_ms;
        run_blocking(move || {
            let target = match path {
                Some(p) if !p.trim().is_empty() => local_fs::expand_path(&p),
                _ => local_fs::desktop_dir().join(format!("lvma-diagnostics-{timestamp}.json")),
            };
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("创建导出目录失败：{e}"))?;
            }
            std::fs::write(&target, json).map_err(|e| format!("写入诊断文件失败：{e}"))?;
            Ok(target.to_string_lossy().into_owned())
        })
        .await
    }

    /// 拉取并清空队列中累积的引擎事件。
    pub async fn poll_events() -> Result<Vec<EventView>, String> {
        Ok(runtime().drain_events())
    }
}

async fn run_blocking<T, F>(operation: F) -> Result<T, String>
where
    F: FnOnce() -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    blocking(operation)
        .await
        .map_err(|e| format!("后台任务失败：{e}"))?
}

fn parse_device_key(location_id: &str, serial: Option<String>) -> Result<DeviceKey, String> {
    let trimmed = location_id.trim();
    let parsed = if trimmed.is_empty() {
        0u64
    } else {
        trimmed
            .parse::<u64>()
            .map_err(|_| format!("无效的设备 location_id：{location_id}"))?
    };
    Ok(DeviceKey {
        location_id: parsed,
        serial,
    })
}

fn device_to_view(info: DeviceInfo) -> DeviceView {
    DeviceView {
        location_id: info.key.location_id.to_string(),
        serial: info.key.serial,
        manufacturer: info.manufacturer,
        model: info.model,
    }
}

fn storage_to_view(info: StorageInfo) -> StorageView {
    StorageView {
        id: info.id,
        description: info.description,
        free_bytes: info.free_bytes,
        total_bytes: info.total_bytes,
        is_writable: info.is_writable,
    }
}

fn session_to_view(info: SessionInfo) -> SessionView {
    SessionView {
        location_id: info.key.location_id.to_string(),
        serial: info.key.serial,
        storages: info.storages.into_iter().map(storage_to_view).collect(),
    }
}

fn entry_to_view(entry: Entry) -> FileEntryView {
    FileEntryView {
        name: entry.name,
        path: String::new(),
        storage_id: entry.object.storage_id,
        handle: entry.object.handle,
        is_folder: entry.is_folder,
        size: entry.size,
        modified: entry.modified.map(format_device_timestamp),
    }
}

fn format_device_timestamp(ts: DeviceTimestamp) -> String {
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}",
        ts.year, ts.month, ts.day, ts.hour, ts.minute
    )
}

fn delete_report_to_view(report: DeleteReport) -> DeleteReportView {
    DeleteReportView {
        deleted: report.deleted,
        remaining: report.remaining,
        error: report.failure.map(|f| f.to_string()),
    }
}

fn move_report_to_view(report: MoveReport) -> MoveReportView {
    let items = report
        .items
        .into_iter()
        .map(|item| match item.outcome {
            MoveOutcome::Moved { route, name } => MoveItemView {
                name: item.name,
                status: "moved".to_string(),
                route: Some(move_route_str(route).to_string()),
                landed_name: Some(name),
                error: None,
            },
            MoveOutcome::Skipped => MoveItemView {
                name: item.name,
                status: "skipped".to_string(),
                route: None,
                landed_name: None,
                error: None,
            },
            MoveOutcome::Failed(err) => MoveItemView {
                name: item.name,
                status: "failed".to_string(),
                route: None,
                landed_name: None,
                error: Some(err.to_string()),
            },
            _ => MoveItemView {
                name: item.name,
                status: "failed".to_string(),
                route: None,
                landed_name: None,
                error: Some("未知移动结果".to_string()),
            },
        })
        .collect();
    MoveReportView { items }
}

fn copy_report_to_view(report: CopyReport) -> CopyReportView {
    let items = report
        .items
        .into_iter()
        .map(|item| match item.outcome {
            CopyOutcome::Copied { route, name } => CopyItemView {
                name: item.name,
                status: "copied".to_string(),
                route: Some(copy_route_str(route).to_string()),
                landed_name: Some(name),
                error: None,
            },
            CopyOutcome::Skipped => CopyItemView {
                name: item.name,
                status: "skipped".to_string(),
                route: None,
                landed_name: None,
                error: None,
            },
            CopyOutcome::Failed(err) => CopyItemView {
                name: item.name,
                status: "failed".to_string(),
                route: None,
                landed_name: None,
                error: Some(err.to_string()),
            },
            _ => CopyItemView {
                name: item.name,
                status: "failed".to_string(),
                route: None,
                landed_name: None,
                error: Some("未知复制结果".to_string()),
            },
        })
        .collect();
    CopyReportView { items }
}

fn diagnostics_to_view(diag: &Diagnostics) -> DiagnosticsView {
    let (verdict, holder) = match &diag.verdict {
        Verdict::NoDevice => ("no_device", None),
        Verdict::NotFileTransferMode => ("not_file_transfer_mode", None),
        Verdict::Ready => ("ready", None),
        Verdict::OccupiedByApp { holder } => ("occupied_by_app", Some(holder.clone())),
        Verdict::DaemonHoldsDevice => ("daemon_holds_device", Some("ptpcamerad".to_string())),
        _ => ("unknown", None),
    };
    DiagnosticsView {
        verdict: verdict.to_string(),
        holder,
        daemon_running: diag.daemon.is_running,
        device_count: diag.devices.len(),
        json: diag.to_json(),
    }
}

pub fn event_to_view(event: Event) -> EventView {
    let mut view = EventView {
        kind: String::new(),
        device_location_id: None,
        device_serial: None,
        session_state: None,
        reason: None,
        transfer_id: None,
        file_index: None,
        file_count: None,
        file_name: None,
        file_bytes: None,
        file_total_bytes: None,
        total_bytes: None,
        grand_total_bytes: None,
        bytes_per_second: None,
        request_id: None,
        conflict_item: None,
        existing_name: None,
        conflict_choice: None,
        transfer_outcome: None,
        payload_json: None,
    };

    match event {
        Event::DevicesChanged { devices } => {
            view.kind = "devices_changed".to_string();
            view.payload_json = serde_json::to_string(&devices).ok();
        }
        Event::SessionChanged { key, state } => {
            view.kind = "session_changed".to_string();
            view.device_location_id = Some(key.location_id.to_string());
            view.device_serial = key.serial;
            match state {
                SessionState::Connecting => view.session_state = Some("connecting".to_string()),
                SessionState::Ready => view.session_state = Some("ready".to_string()),
                SessionState::Disconnected { reason } => {
                    view.session_state = Some("disconnected".to_string());
                    view.reason = Some(reason);
                }
                _ => view.session_state = Some("unknown".to_string()),
            }
        }
        Event::StoragesChanged { key } => {
            view.kind = "storages_changed".to_string();
            view.device_location_id = Some(key.location_id.to_string());
            view.device_serial = key.serial;
        }
        Event::DirectoryChanged { key } => {
            view.kind = "directory_changed".to_string();
            view.device_location_id = Some(key.location_id.to_string());
            view.device_serial = key.serial;
        }
        Event::TransferProgress(p) => {
            view.kind = "transfer_progress".to_string();
            view.transfer_id = Some(p.transfer_id);
            view.file_index = Some(p.file_index);
            view.file_count = Some(p.file_count);
            view.file_name = Some(p.file_name);
            view.file_bytes = Some(p.file_bytes);
            view.file_total_bytes = Some(p.file_total_bytes);
            view.total_bytes = Some(p.total_bytes);
            view.grand_total_bytes = Some(p.grand_total_bytes);
            view.bytes_per_second = Some(p.bytes_per_second);
        }
        Event::ConflictRaised {
            request_id,
            item,
            existing_name,
        } => {
            view.kind = "conflict_raised".to_string();
            view.request_id = Some(request_id);
            view.conflict_item = Some(item);
            view.existing_name = Some(existing_name);
        }
        Event::ConflictResolved { request_id, choice } => {
            view.kind = "conflict_resolved".to_string();
            view.request_id = Some(request_id);
            view.conflict_choice = Some(conflict_choice_str(choice).to_string());
        }
        Event::TransferFinished(report) => {
            view.kind = "transfer_finished".to_string();
            view.transfer_id = Some(report.transfer_id);
            view.transfer_outcome = Some(transfer_outcome_str(report.outcome).to_string());
            view.payload_json = serde_json::to_string(&report).ok();
        }
        _ => {
            view.kind = "unknown".to_string();
        }
    }

    view
}

fn parse_conflict_policy(raw: &str) -> Result<ConflictPolicy, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "ask" | "" => Ok(ConflictPolicy::Ask),
        "overwrite" => Ok(ConflictPolicy::Overwrite),
        "skip" => Ok(ConflictPolicy::Skip),
        "keep_both" | "keepboth" => Ok(ConflictPolicy::KeepBoth),
        other => Err(format!("未知冲突策略：{other}")),
    }
}

fn parse_conflict_choice(raw: &str) -> Result<ConflictChoice, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "overwrite" => Ok(ConflictChoice::Overwrite),
        "skip" => Ok(ConflictChoice::Skip),
        "keep_both" | "keepboth" => Ok(ConflictChoice::KeepBoth),
        other => Err(format!("未知冲突选择：{other}")),
    }
}

fn conflict_choice_str(choice: ConflictChoice) -> &'static str {
    match choice {
        ConflictChoice::Overwrite => "overwrite",
        ConflictChoice::Skip => "skip",
        ConflictChoice::KeepBoth => "keep_both",
        _ => "unknown",
    }
}

fn transfer_outcome_str(outcome: TransferOutcome) -> &'static str {
    match outcome {
        TransferOutcome::Completed => "completed",
        TransferOutcome::Cancelled => "cancelled",
        TransferOutcome::Failed => "failed",
        TransferOutcome::Disconnected => "disconnected",
        _ => "unknown",
    }
}

fn move_route_str(route: MoveRoute) -> &'static str {
    match route {
        MoveRoute::SameStorage => "same_storage",
        MoveRoute::DeviceMove => "device_move",
        MoveRoute::DeviceCopy => "device_copy",
        MoveRoute::HostRelay => "host_relay",
        _ => "unknown",
    }
}

fn copy_route_str(route: CopyRoute) -> &'static str {
    match route {
        CopyRoute::DeviceCopy => "device_copy",
        CopyRoute::HostRelay => "host_relay",
        _ => "unknown",
    }
}

fn sniff_image_mime(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(b"\xFF\xD8\xFF") {
        "image/jpeg"
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        "image/gif"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else {
        "image/jpeg"
    }
}

fn encode_base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] =
        b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0];
        let b1 = chunk.get(1).copied().unwrap_or(0);
        let b2 = chunk.get(2).copied().unwrap_or(0);
        let n = (u32::from(b0) << 16) | (u32::from(b1) << 8) | u32::from(b2);
        out.push(ALPHABET[((n >> 18) & 63) as usize] as char);
        out.push(ALPHABET[((n >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(ALPHABET[((n >> 6) & 63) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(ALPHABET[(n & 63) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}
