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

/// 临时文件的后缀。下载完成后改名去掉它。
pub(crate) const PART_SUFFIX: &str = ".lvma-part";
/// 取消下载时，等设备让出的最长时间。
const CANCEL_MAX_DELAY: Duration = Duration::from_millis(500);
/// 取消请求发出后，设备回应的空闲上限。
const CANCEL_IDLE_TIMEOUT: Duration = Duration::from_millis(500);

pub(crate) struct DownloadSpec {
    pub object: ObjectRef,
    pub target: PathBuf,
}

pub(crate) fn part_path(target: &Path) -> PathBuf {
    let mut name = target
        .file_name()
        .map(|name| name.to_os_string())
        .unwrap_or_default();
    name.push(PART_SUFFIX);
    target.with_file_name(name)
}

/// 下载一个文件到 `spec.target`，返回写了多少字节。`on_bytes` 每收到一块调用一次。
pub(crate) async fn download_file<F: FnMut(u64) + Send>(
    core: &Arc<Core>,
    key: &DeviceKey,
    spec: &DownloadSpec,
    cancel: &AtomicBool,
    on_bytes: &mut F,
) -> Result<u64, Failure> {
    let part = part_path(&spec.target);
    let mut out = tokio::fs::File::create(&part)
        .await
        .map_err(|e| io_failure(&e))?;
    let result = copy_chunks(core, key, spec.object, &mut out, Some(cancel), on_bytes).await;
    drop(out);
    match result {
        Ok(bytes) => {
            tokio::fs::rename(&part, &spec.target)
                .await
                .map_err(|e| io_failure(&e))?;
            Ok(bytes)
        }
        Err(failure) => {
            let _ = tokio::fs::remove_file(&part).await;
            Err(failure)
        }
    }
}

async fn copy_chunks<F: FnMut(u64) + Send>(
    core: &Arc<Core>,
    key: &DeviceKey,
    object: ObjectRef,
    out: &mut tokio::fs::File,
    cancel: Option<&AtomicBool>,
    on_bytes: &mut F,
) -> Result<u64, Failure> {
    let mut download = open(core, key, object, cancel.is_some()).await?;
    let mut total = 0u64;
    loop {
        if cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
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
    out.flush().await.map_err(|e| io_failure(&e))?;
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
) -> Result<Vec<u8>, Failure> {
    let mut download = open(core, key, object, false).await?;
    let mut hasher = Sha256::new();
    while let Some(chunk) = download.next_chunk().await {
        let chunk = chunk.map_err(|error| classify(&error))?;
        hasher.update(&chunk);
    }
    Ok(hasher.finalize().to_vec())
}
