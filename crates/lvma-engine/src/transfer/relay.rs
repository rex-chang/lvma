//! 设备既不支持移动也不支持复制时的兜底：经本机中转。源文件在目标核对成功之后才删。

use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use crate::engine::Core;
use crate::error::{Failure, io_failure};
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
    let temp_dir: PathBuf = std::env::temp_dir().join(format!(
        "lvma-relay-{}-{}",
        std::process::id(),
        unique_suffix()
    ));
    tokio::fs::create_dir_all(&temp_dir)
        .await
        .map_err(|e| io_failure(&e))?;
    let result = relay_into(core, key, object, destination, final_name, &temp_dir).await;
    let _ = tokio::fs::remove_dir_all(&temp_dir).await;
    result
}

fn relay_into<'a>(
    core: &'a Arc<Core>,
    key: &'a DeviceKey,
    object: ObjectRef,
    destination: ObjectRef,
    final_name: &'a str,
    temp_dir: &'a Path,
) -> Pin<Box<dyn Future<Output = Result<(), Failure>> + Send + 'a>> {
    Box::pin(async move {
        let info = core
            .device_op(key, async |device| {
                session::object_info(device, object).await
            })
            .await?;
        if info.is_folder() {
            return relay_folder(core, key, object, destination, final_name, temp_dir).await;
        }
        let size = info.size;
        let modified = info.modified;
        let temp_path = temp_dir.join(&info.filename);
        let never = AtomicBool::new(false);
        let spec = download::DownloadSpec {
            object,
            target: temp_path.clone(),
        };
        download::download_file(core, key, &spec, &never, &mut |_| {}).await?;
        let spec = upload::UploadSpec {
            local_path: temp_path.clone(),
            parent: destination,
            name: final_name.to_string(),
            size,
            modified,
            verify: false,
        };
        upload::upload_file(core, key, spec, &never, &mut |_| {}).await?;
        core.device_op(key, async |device| {
            session::delete_one(device, object).await
        })
        .await?;
        let _ = tokio::fs::remove_file(&temp_path).await;
        Ok(())
    })
}

async fn relay_folder(
    core: &Arc<Core>,
    key: &DeviceKey,
    object: ObjectRef,
    destination: ObjectRef,
    final_name: &str,
    temp_dir: &Path,
) -> Result<(), Failure> {
    let created = core
        .device_op(key, async |device| {
            session::create_folder(device, destination, final_name).await
        })
        .await?;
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
        relay_into(core, key, child.object, created, &child.name, temp_dir).await?;
    }
    core.device_op(key, async |device| {
        session::delete_one(device, object).await
    })
    .await?;
    Ok(())
}
