//! 经本机中转：设备既挪不动也复制不了时，以及“保留两者”时按新名字复制。
//! 移动模式下先把整棵树复制到目标并逐项核对，全部成功之后才删除源树。

use std::collections::HashSet;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use crate::engine::Core;
use crate::error::{Failure, FailureKind, io_failure};
use crate::model::{DeviceKey, ListOptions, ObjectRef};
use crate::session;
use crate::transfer::{download, unique_suffix, upload};

pub(crate) async fn relay_move(
    core: &Arc<Core>,
    key: &DeviceKey,
    object: ObjectRef,
    destination: ObjectRef,
    final_name: &str,
) -> Result<(), Failure> {
    relay_tree(core, key, object, destination, final_name).await?;
    let result = core
        .device_op(key, async |device| {
            let report = session::delete_objects(device, &[object]).await;
            match report.failure {
                Some(failure) => Err(failure),
                None => Ok(()),
            }
        })
        .await;
    result.map_err(|failure| Failure {
        kind: failure.kind,
        detail: format!("已复制到目标，但删除源失败：{}", failure.detail),
    })
}

pub(crate) async fn relay_copy(
    core: &Arc<Core>,
    key: &DeviceKey,
    object: ObjectRef,
    destination: ObjectRef,
    final_name: &str,
) -> Result<(), Failure> {
    relay_tree(core, key, object, destination, final_name).await
}

async fn relay_tree(
    core: &Arc<Core>,
    key: &DeviceKey,
    object: ObjectRef,
    destination: ObjectRef,
    final_name: &str,
) -> Result<(), Failure> {
    let temp_dir: PathBuf = std::env::temp_dir().join(format!(
        "lvma-relay-{}-{}",
        std::process::id(),
        unique_suffix()
    ));
    tokio::fs::create_dir_all(&temp_dir)
        .await
        .map_err(|e| io_failure(&e))?;
    let mut visited = HashSet::new();
    let result = relay_into(
        core,
        key,
        object,
        destination,
        final_name,
        &temp_dir,
        &mut visited,
    )
    .await;
    let _ = tokio::fs::remove_dir_all(&temp_dir).await;
    result
}

#[allow(clippy::too_many_arguments)]
fn relay_into<'a>(
    core: &'a Arc<Core>,
    key: &'a DeviceKey,
    object: ObjectRef,
    destination: ObjectRef,
    final_name: &'a str,
    temp_dir: &'a Path,
    visited: &'a mut HashSet<ObjectRef>,
) -> Pin<Box<dyn Future<Output = Result<(), Failure>> + Send + 'a>> {
    Box::pin(async move {
        if !visited.insert(object) {
            return Err(Failure::new(
                FailureKind::DeviceRefused,
                "设备目录结构存在环或重复条目",
            ));
        }
        let info = core
            .device_op(key, async |device| {
                session::object_info(device, object).await
            })
            .await?;
        if info.is_folder() {
            return relay_folder(
                core,
                key,
                object,
                destination,
                final_name,
                temp_dir,
                visited,
            )
            .await;
        }
        // 临时文件名只用唯一名，不使用设备返回的文件名，避免路径越界与重名覆盖。
        let temp_path = temp_dir.join(format!("f-{}", unique_suffix()));
        let never = AtomicBool::new(false);
        let spec = download::DownloadSpec {
            object,
            target: temp_path.clone(),
            expected_size: info.size,
        };
        download::download_file(core, key, &spec, &never, &mut |_| {}).await?;
        let spec = upload::UploadSpec {
            local_path: temp_path.clone(),
            parent: destination,
            name: final_name.to_string(),
            size: info.size,
            modified: info.modified,
            verify: true,
        };
        let uploaded = upload::upload_file(core, key, spec, &never, &mut |_| {}).await;
        let _ = tokio::fs::remove_file(&temp_path).await;
        uploaded.map(|_| ())
    })
}

#[allow(clippy::too_many_arguments)]
async fn relay_folder(
    core: &Arc<Core>,
    key: &DeviceKey,
    object: ObjectRef,
    destination: ObjectRef,
    final_name: &str,
    temp_dir: &Path,
    visited: &mut HashSet<ObjectRef>,
) -> Result<(), Failure> {
    let created = core
        .device_op(key, async |device| {
            session::create_folder(device, destination, final_name).await
        })
        .await?;
    let result = relay_folder_children(core, key, object, created, temp_dir, visited).await;
    if result.is_err() {
        // 中途失败：清掉目标处已经复制出来的半成品，避免残留同名目录。
        let _ = core
            .device_op(key, async |device| {
                let _ = session::delete_objects(device, &[created]).await;
                Ok::<(), Failure>(())
            })
            .await;
    }
    result
}

async fn relay_folder_children(
    core: &Arc<Core>,
    key: &DeviceKey,
    object: ObjectRef,
    created: ObjectRef,
    temp_dir: &Path,
    visited: &mut HashSet<ObjectRef>,
) -> Result<(), Failure> {
    let children = core
        .device_op(key, async |device| {
            session::list_children(
                device,
                object,
                ListOptions {
                    include_hidden: true,
                },
            )
            .await
        })
        .await?;
    for child in children {
        relay_into(
            core,
            key,
            child.object,
            created,
            &child.name,
            temp_dir,
            visited,
        )
        .await?;
    }
    Ok(())
}
