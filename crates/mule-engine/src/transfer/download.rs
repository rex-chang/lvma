//! 单个文件的下载：先写临时文件、成功再改名；中断或失败不留残片。

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use mtp_rs::{ByteRange, DownloadPacing, FileDownload};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

use crate::engine::Core;
use crate::error::{Failure, FailureKind, classify, io_failure};
use crate::model::{DeviceKey, ObjectRef};
use crate::session;
use crate::transfer::backup_path_for;

/// 临时文件的后缀。下载完成后改名去掉它。
pub(crate) const PART_SUFFIX: &str = ".mule-part";
/// 取消下载时，等设备让出的最长时间。
const CANCEL_MAX_DELAY: Duration = Duration::from_millis(500);
/// 取消请求发出后，设备回应的空闲上限。
const CANCEL_IDLE_TIMEOUT: Duration = Duration::from_millis(500);
/// 临时文件名里保留的目标名最长字符数（避免超过文件系统 NAME_MAX）。
const PART_NAME_LIMIT: usize = 120;

pub(crate) struct DownloadSpec {
    pub object: ObjectRef,
    pub target: PathBuf,
    /// 期望的总字节数：传输结束核对，不一致视为失败。
    pub expected_size: u64,
}

/// 临时文件名：`.<目标名>.mule-part-<唯一后缀>`，放同一目录以便原子改名；
/// 名字唯一，不会覆盖用户已有的同名临时文件。
pub(crate) fn part_path(target: &Path, suffix: u128) -> PathBuf {
    let parent = target.parent().unwrap_or_else(|| Path::new("."));
    let name: String = target
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("mule")
        .chars()
        .take(PART_NAME_LIMIT)
        .map(|ch| if ch == '/' || ch == '\0' { '_' } else { ch })
        .collect();
    parent.join(format!(".{name}{PART_SUFFIX}-{suffix}"))
}

/// 下载一个文件到 `spec.target`，返回写了多少字节。`on_bytes` 每收到一块调用一次。
///
/// 已有同名文件时用临时文件写完再原子改名替换；已有同名文件夹时先把文件夹改名搁置、
/// 新文件就位后再删备份，失败则还原。中断或失败不会删掉旧目标。
pub(crate) async fn download_file<F: FnMut(u64) + Send>(
    core: &Arc<Core>,
    key: &DeviceKey,
    spec: &DownloadSpec,
    cancel: &AtomicBool,
    on_bytes: &mut F,
) -> Result<u64, Failure> {
    let part = part_path(&spec.target, super::unique_suffix());
    let mut out = tokio::fs::File::create(&part)
        .await
        .map_err(|e| io_failure(&e))?;
    let result = copy_chunks(
        core,
        key,
        spec.object,
        &mut out,
        cancel,
        spec.expected_size,
        on_bytes,
    )
    .await;
    drop(out);
    let bytes = match result {
        Ok(bytes) => bytes,
        Err(failure) => {
            let _ = tokio::fs::remove_file(&part).await;
            return Err(failure);
        }
    };
    if let Err(failure) = replace_part(&part, &spec.target).await {
        let _ = tokio::fs::remove_file(&part).await;
        return Err(failure);
    }
    Ok(bytes)
}

/// 原子地用临时文件替换目标；目标是文件夹时先改名备份，失败还原。
async fn replace_part(part: &Path, target: &Path) -> Result<(), Failure> {
    let metadata = match tokio::fs::symlink_metadata(target).await {
        Ok(metadata) => Some(metadata),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(io_failure(&error)),
    };
    if let Some(metadata) = metadata
        && metadata.is_dir()
    {
        let backup = backup_path_for(target);
        tokio::fs::rename(target, &backup)
            .await
            .map_err(|e| io_failure(&e))?;
        if let Err(error) = tokio::fs::rename(part, target).await {
            let _ = tokio::fs::rename(&backup, target).await;
            return Err(io_failure(&error));
        }
        let _ = tokio::fs::remove_dir_all(&backup).await;
        return Ok(());
    }
    // 文件/符号链接：Unix rename 原子替换，失败时旧文件原样保留。
    tokio::fs::rename(part, target)
        .await
        .map_err(|e| io_failure(&e))
}

async fn copy_chunks<F: FnMut(u64) + Send>(
    core: &Arc<Core>,
    key: &DeviceKey,
    object: ObjectRef,
    out: &mut tokio::fs::File,
    cancel: &AtomicBool,
    expected_size: u64,
    on_bytes: &mut F,
) -> Result<u64, Failure> {
    let mut download = open(core, key, object, true).await?;
    let mut total = 0u64;
    loop {
        if cancel.load(Ordering::Relaxed) {
            let _ = download.cancel(CANCEL_IDLE_TIMEOUT).await;
            return Err(Failure::new(FailureKind::Cancelled, "下载已取消"));
        }
        match download.next_chunk().await {
            Some(Ok(chunk)) => {
                core.hooks().before_chunk().await;
                out.write_all(&chunk).await.map_err(|e| io_failure(&e))?;
                total += chunk.len() as u64;
                on_bytes(chunk.len() as u64);
            }
            Some(Err(error)) => return Err(classify(&error)),
            None => break,
        }
    }
    if cancel.load(Ordering::Relaxed) {
        let _ = download.cancel(CANCEL_IDLE_TIMEOUT).await;
        return Err(Failure::new(FailureKind::Cancelled, "下载已取消"));
    }
    out.flush().await.map_err(|e| io_failure(&e))?;
    if total != expected_size {
        return Err(Failure::new(
            FailureKind::DeviceRefused,
            format!("下载字节数不一致：设备报告 {expected_size}，实际收到 {total}"),
        ));
    }
    Ok(total)
}

async fn open(
    core: &Arc<Core>,
    key: &DeviceKey,
    object: ObjectRef,
    cancellable: bool,
) -> Result<FileDownload, Failure> {
    let pacing = if cancellable {
        DownloadPacing::MaxCancelDelay(CANCEL_MAX_DELAY)
    } else {
        DownloadPacing::default()
    };
    core.device_op(key, async |device| {
        let storage = session::storage_of(device, object.storage_id).await?;
        storage
            .download_with_pacing(object.handle(), ByteRange::Full, pacing)
            .await
            .map_err(|error| classify(&error))
    })
    .await
}

/// 把设备上的文件读一遍算 SHA-256。上传后的读回校验用。
pub(crate) async fn sha256_remote(
    core: &Arc<Core>,
    key: &DeviceKey,
    object: ObjectRef,
    cancel: Option<&AtomicBool>,
) -> Result<Vec<u8>, Failure> {
    let mut download = open(core, key, object, cancel.is_some()).await?;
    let mut hasher = Sha256::new();
    loop {
        if cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
            let _ = download.cancel(CANCEL_IDLE_TIMEOUT).await;
            return Err(Failure::new(FailureKind::Cancelled, "校验已取消"));
        }
        match download.next_chunk().await {
            Some(Ok(chunk)) => hasher.update(&chunk),
            Some(Err(error)) => return Err(classify(&error)),
            None => break,
        }
    }
    Ok(hasher.finalize().to_vec())
}
