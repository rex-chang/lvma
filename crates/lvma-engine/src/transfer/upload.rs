//! 单个文件的上传：带修改时间、大小核对、可选读回校验、取消后清掉残片。

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use bytes::Bytes;
use mtp_rs::{DateTime, FileUpload, UploadError, UploadPacing};
use sha2::{Digest, Sha256};
use tokio::io::AsyncReadExt;

use crate::engine::Core;
use crate::error::{Failure, FailureKind, classify, io_failure};
use crate::model::{DeviceKey, ObjectRef, handle_number};
use crate::session;
use crate::transfer::download;

/// 一次读多少字节写给设备。和 USB 的一笔传输对齐。
pub(crate) const CHUNK_BYTES: usize = 64 * 1024;

pub(crate) struct UploadSpec {
    pub local_path: PathBuf,
    pub parent: ObjectRef,
    pub name: String,
    pub size: u64,
    pub modified: Option<DateTime>,
    pub verify: bool,
}

/// 上传一个文件，返回写了多少字节。`on_bytes` 在每个数据块写完后被调用。
pub(crate) async fn upload_file<F: FnMut(u64) + Send>(
    core: &Arc<Core>,
    key: &DeviceKey,
    spec: UploadSpec,
    cancel: &AtomicBool,
    on_bytes: &mut F,
) -> Result<u64, Failure> {
    let mut file = tokio::fs::File::open(&spec.local_path)
        .await
        .map_err(|e| io_failure(&e))?;
    let mut upload = start(core, key, &spec).await?;
    let mut hasher = spec.verify.then(Sha256::new);
    let mut buffer = vec![0u8; CHUNK_BYTES];
    let mut sent = 0u64;
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err(cancel_upload(core, key, &spec.parent, upload).await);
        }
        let read = file.read(&mut buffer).await.map_err(|e| io_failure(&e))?;
        if read == 0 {
            break;
        }
        core.hooks().before_chunk().await;
        if let Some(hasher) = &mut hasher {
            hasher.update(&buffer[..read]);
        }
        if let Err(error) = upload
            .write_chunk(Bytes::copy_from_slice(&buffer[..read]))
            .await
        {
            return Err(fail_upload(core, key, &spec.parent, error).await);
        }
        sent += read as u64;
        on_bytes(read as u64);
    }
    let handle = match upload.finish().await {
        Ok(handle) => handle,
        Err(error) => return Err(fail_upload(core, key, &spec.parent, error).await),
    };
    let uploaded = ObjectRef {
        storage_id: spec.parent.storage_id,
        handle: handle_number(handle),
    };
    verify_size(core, key, uploaded, &spec).await?;
    if let Some(hasher) = hasher {
        verify_hash(core, key, uploaded, &spec, &hasher.finalize()).await?;
    }
    Ok(sent)
}

async fn start(
    core: &Arc<Core>,
    key: &DeviceKey,
    spec: &UploadSpec,
) -> Result<FileUpload, Failure> {
    let info = session::new_file_info(&spec.name, spec.size, spec.modified);
    let parent = spec.parent;
    core.device_op(key, async |device| {
        let storage = session::storage_of(device, parent.storage_id).await?;
        storage
            .start_upload(parent.parent_handle(), info, UploadPacing::default())
            .await
            .map_err(|error| classify(&error.source))
    })
    .await
}

/// 取消上传：拿回设备上残片的句柄，删掉它。
async fn cancel_upload(
    core: &Arc<Core>,
    key: &DeviceKey,
    parent: &ObjectRef,
    upload: FileUpload,
) -> Failure {
    if let Some(handle) = upload.cancel().await {
        delete_partial(core, key, *parent, handle).await;
    }
    Failure::new(FailureKind::Cancelled, "上传已取消")
}

/// 上传出错：设备上留下残片就删掉，再返回失败。
async fn fail_upload(
    core: &Arc<Core>,
    key: &DeviceKey,
    parent: &ObjectRef,
    error: UploadError,
) -> Failure {
    if let Some(handle) = error.partial {
        delete_partial(core, key, *parent, handle).await;
    }
    classify(&error.source)
}

async fn delete_partial(
    core: &Arc<Core>,
    key: &DeviceKey,
    parent: ObjectRef,
    handle: mtp_rs::ObjectHandle,
) {
    let object = ObjectRef {
        storage_id: parent.storage_id,
        handle: handle_number(handle),
    };
    let _ = core
        .device_op(key, async |device| {
            session::delete_one(device, object).await
        })
        .await;
}

async fn verify_size(
    core: &Arc<Core>,
    key: &DeviceKey,
    uploaded: ObjectRef,
    spec: &UploadSpec,
) -> Result<(), Failure> {
    let info = core
        .device_op(key, async |device| {
            session::object_info(device, uploaded).await
        })
        .await?;
    if info.size == spec.size {
        return Ok(());
    }
    let _ = core
        .device_op(key, async |device| {
            session::delete_one(device, uploaded).await
        })
        .await;
    Err(Failure::new(
        FailureKind::DeviceRefused,
        format!(
            "上传后设备上的大小是 {} 字节，和本机的 {} 字节不一致；已删除设备上的那份",
            info.size, spec.size
        ),
    ))
}

async fn verify_hash(
    core: &Arc<Core>,
    key: &DeviceKey,
    uploaded: ObjectRef,
    spec: &UploadSpec,
    local_hash: &[u8],
) -> Result<(), Failure> {
    let remote_hash = download::sha256_remote(core, key, uploaded).await?;
    if remote_hash.as_slice() == local_hash {
        return Ok(());
    }
    let _ = core
        .device_op(key, async |device| {
            session::delete_one(device, uploaded).await
        })
        .await;
    Err(Failure::new(
        FailureKind::DeviceRefused,
        format!("读回校验不一致（{}）；已删除设备上的那份", spec.name),
    ))
}
