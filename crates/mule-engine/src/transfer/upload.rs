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
use crate::transfer::with_note;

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

/// 上传完成后设备上的对象。
pub(crate) struct UploadedFile {
    pub bytes: u64,
    pub object: ObjectRef,
}

/// 上传一个文件，返回写了多少字节和设备上的对象。`on_bytes` 在每个数据块写完后被调用。
///
/// 任何失败/取消都会尽力删掉设备上的残片；删不掉时在失败详情里说明。
pub(crate) async fn upload_file<F: FnMut(u64) + Send>(
    core: &Arc<Core>,
    key: &DeviceKey,
    spec: UploadSpec,
    cancel: &AtomicBool,
    on_bytes: &mut F,
) -> Result<UploadedFile, Failure> {
    session::validate_name(spec.name.as_str())?;
    let mut file = tokio::fs::File::open(&spec.local_path)
        .await
        .map_err(|e| io_failure(&e))?;
    let mut upload = start(core, key, &spec).await?;
    let mut hasher = spec.verify.then(Sha256::new);
    let mut buffer = vec![0u8; CHUNK_BYTES];
    let mut sent = 0u64;
    loop {
        if cancel.load(Ordering::Relaxed) {
            let cleanup = cancel_upload(core, key, &spec.parent, upload).await;
            return Err(merge_cleanup(
                Failure::new(FailureKind::Cancelled, "上传已取消"),
                cleanup,
            ));
        }
        let read = match file.read(&mut buffer).await {
            Ok(read) => read,
            Err(error) => {
                // 本地读取失败也必须把设备上的残片清掉。
                let base = io_failure(&error);
                let cleanup = cancel_upload(core, key, &spec.parent, upload).await;
                return Err(merge_cleanup(base, cleanup));
            }
        };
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
    if cancel.load(Ordering::Relaxed) {
        let cleanup = cancel_upload(core, key, &spec.parent, upload).await;
        return Err(merge_cleanup(
            Failure::new(FailureKind::Cancelled, "上传已取消"),
            cleanup,
        ));
    }
    let handle = match upload.finish().await {
        Ok(handle) => handle,
        Err(error) => return Err(fail_upload(core, key, &spec.parent, error).await),
    };
    let uploaded = ObjectRef {
        storage_id: spec.parent.storage_id,
        handle: handle_number(handle),
    };
    if cancel.load(Ordering::Relaxed) {
        let cleanup = delete_uploaded(core, key, uploaded).await;
        let failure = Failure::new(FailureKind::Cancelled, "上传已取消");
        return Err(merge_cleanup(failure, cleanup));
    }
    verify_size(core, key, uploaded, &spec).await?;
    if let Some(hasher) = hasher {
        verify_hash(core, key, uploaded, &spec, &hasher.finalize(), cancel).await?;
    }
    if cancel.load(Ordering::Relaxed) {
        let cleanup = delete_uploaded(core, key, uploaded).await;
        let failure = Failure::new(FailureKind::Cancelled, "上传已取消");
        return Err(merge_cleanup(failure, cleanup));
    }
    Ok(UploadedFile {
        bytes: sent,
        object: uploaded,
    })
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

/// 取消上传：拿回设备上残片的句柄并尽力删掉它。
async fn cancel_upload(
    core: &Arc<Core>,
    key: &DeviceKey,
    parent: &ObjectRef,
    upload: FileUpload,
) -> Result<(), Failure> {
    match upload.cancel().await {
        Some(handle) => {
            let object = ObjectRef {
                storage_id: parent.storage_id,
                handle: handle_number(handle),
            };
            delete_uploaded(core, key, object).await
        }
        None => Ok(()),
    }
}

/// 上传出错：设备上留下残片就删掉，再返回失败。
async fn fail_upload(
    core: &Arc<Core>,
    key: &DeviceKey,
    parent: &ObjectRef,
    error: UploadError,
) -> Failure {
    let source = classify(&error.source);
    let mut cleanup = Ok(());
    if let Some(handle) = error.partial {
        let object = ObjectRef {
            storage_id: parent.storage_id,
            handle: handle_number(handle),
        };
        cleanup = delete_uploaded(core, key, object).await;
    }
    merge_cleanup(source, cleanup)
}

async fn delete_uploaded(
    core: &Arc<Core>,
    key: &DeviceKey,
    object: ObjectRef,
) -> Result<(), Failure> {
    core.device_op(key, async |device| {
        session::delete_one(device, object).await
    })
    .await
}

fn merge_cleanup(failure: Failure, cleanup: Result<(), Failure>) -> Failure {
    match cleanup {
        Ok(()) => failure,
        Err(error) => with_note(
            failure,
            format!("设备上的残留文件未能删除：{}", error.detail),
        ),
    }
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
    let cleanup = delete_uploaded(core, key, uploaded).await;
    let failure = Failure::new(
        FailureKind::DeviceRefused,
        format!(
            "上传后设备上的大小是 {} 字节，和本机的 {} 字节不一致",
            info.size, spec.size
        ),
    );
    Err(merge_cleanup(failure, cleanup))
}

async fn verify_hash(
    core: &Arc<Core>,
    key: &DeviceKey,
    uploaded: ObjectRef,
    spec: &UploadSpec,
    local_hash: &[u8],
    cancel: &AtomicBool,
) -> Result<(), Failure> {
    let remote_hash = match download::sha256_remote(core, key, uploaded, Some(cancel)).await {
        Ok(hash) => hash,
        Err(failure) => {
            let cleanup = delete_uploaded(core, key, uploaded).await;
            return Err(merge_cleanup(failure, cleanup));
        }
    };
    if remote_hash.as_slice() == local_hash {
        return Ok(());
    }
    let cleanup = delete_uploaded(core, key, uploaded).await;
    let failure = Failure::new(
        FailureKind::DeviceRefused,
        format!("读回校验不一致（{}）", spec.name),
    );
    Err(merge_cleanup(failure, cleanup))
}
