//! 一台设备上的具体操作。上层（引擎）负责“现在该不该做、做完发什么事件”，这里只做事。
//!
//! 对设备的互斥由调用方保证：同一个会话同时只有一件事在用设备（见引擎的会话锁）。

use std::time::Duration;

use mtp_rs::{DeviceEvent, MtpDevice, NewObjectInfo, ObjectHandle, ObjectInfo, Storage, StorageId};

use crate::error::{Failure, FailureKind, classify};
use crate::model::{
    DeviceKey, Entry, ListOptions, MoveRoute, ObjectRef, StorageInfo, handle_number,
};
use crate::sort::compare_entries;

/// 打开设备、读设备信息这类短操作等的上限。
pub(crate) const DEVICE_TIMEOUT: Duration = Duration::from_secs(10);
/// 没有缩略图时读文件开头这么多字节，给界面当预览。
pub(crate) const PREVIEW_HEAD_BYTES: u32 = 64 * 1024;
/// 设备文件名允许的最长字符数（MTP 协议的限制，mtp-rs 也会查）。
pub(crate) const MAX_NAME_CHARS: usize = 254;
/// 隐藏条目的前缀。
const HIDDEN_PREFIX: char = '.';
/// 路径分隔符：文件名里不能出现。
const PATH_SEPARATOR: char = '/';
/// 设备事件循环每次等事件的时间。到了就回头看一眼要不要停。
pub(crate) const EVENT_POLL_TIMEOUT: Duration = Duration::from_millis(500);
/// 保留两者时的序号从 2 开始：`名字 (2)`。
const COPY_INDEX_START: u32 = 2;

/// 一台打开的设备，以及会话里要一直带着的存储列表。
pub(crate) struct Opened {
    pub device: MtpDevice,
    pub storages: Vec<StorageInfo>,
}

pub(crate) async fn open(key: &DeviceKey) -> Result<Opened, Failure> {
    let device = MtpDevice::builder()
        .timeout(DEVICE_TIMEOUT)
        .open_by_location(key.location_id)
        .await
        .map_err(|e| classify(&e))?;
    let storages = read_storages(&device).await?;
    Ok(Opened { device, storages })
}

pub(crate) async fn read_storages(device: &MtpDevice) -> Result<Vec<StorageInfo>, Failure> {
    let storages = device.storages().await.map_err(|e| classify(&e))?;
    Ok(storages
        .iter()
        .map(|storage| StorageInfo::from_mtp(storage.info()))
        .collect())
}

pub(crate) async fn storage_of(device: &MtpDevice, id: u32) -> Result<Storage, Failure> {
    device
        .storage(StorageId(u64::from(id)))
        .await
        .map_err(|e| classify(&e))
}

fn is_hidden(name: &str) -> bool {
    name.starts_with(HIDDEN_PREFIX) && name != "." && name != ".."
}

pub(crate) async fn list_children(
    device: &MtpDevice,
    folder: ObjectRef,
    options: ListOptions,
) -> Result<Vec<Entry>, Failure> {
    let storage = storage_of(device, folder.storage_id).await?;
    let objects = storage
        .list_objects(folder.parent_handle())
        .await
        .map_err(|e| classify(&e))?;
    let mut entries: Vec<Entry> = objects
        .iter()
        .map(Entry::from_mtp)
        .filter(|entry| options.include_hidden || !is_hidden(&entry.name))
        .collect();
    entries.sort_by(compare_entries);
    Ok(entries)
}

/// 取一张图片的预览：设备有缩略图就用缩略图；没有就读文件开头一段，界面自己决定怎么显示。
pub(crate) async fn preview(
    device: &MtpDevice,
    object: ObjectRef,
) -> Result<Option<(Vec<u8>, bool)>, Failure> {
    let storage = storage_of(device, object.storage_id).await?;
    match storage.thumbnail(object.handle()).await {
        Ok(bytes) if !bytes.is_empty() => return Ok(Some((bytes, true))),
        Ok(_) => {}
        Err(error) => {
            let failure = classify(&error);
            if failure.is_disconnected() {
                return Err(failure);
            }
        }
    }
    match storage
        .read_range(object.handle(), 0, PREVIEW_HEAD_BYTES)
        .await
    {
        Ok(bytes) if !bytes.is_empty() => Ok(Some((bytes, false))),
        Ok(_) => Ok(None),
        Err(error) => Err(classify(&error)),
    }
}

pub(crate) fn validate_name(name: &str) -> Result<(), Failure> {
    let is_valid = !name.is_empty()
        && name.chars().count() <= MAX_NAME_CHARS
        && !name.contains(PATH_SEPARATOR)
        && !name.contains('\0')
        && name != "."
        && name != "..";
    if is_valid {
        return Ok(());
    }
    Err(Failure::new(
        FailureKind::InvalidName,
        format!("名字不合法：{name:?}（1–{MAX_NAME_CHARS} 个字符，不能含 / 和空字符）"),
    ))
}

pub(crate) async fn create_folder(
    device: &MtpDevice,
    parent: ObjectRef,
    name: &str,
) -> Result<ObjectRef, Failure> {
    validate_name(name)?;
    let storage = storage_of(device, parent.storage_id).await?;
    let handle = storage
        .create_folder(parent.parent_handle(), name)
        .await
        .map_err(|e| classify(&e))?;
    Ok(ObjectRef {
        storage_id: parent.storage_id,
        handle: handle_number(handle),
    })
}

pub(crate) async fn rename(
    device: &MtpDevice,
    object: ObjectRef,
    new_name: &str,
) -> Result<(), Failure> {
    validate_name(new_name)?;
    let storage = storage_of(device, object.storage_id).await?;
    storage
        .rename(object.handle(), new_name)
        .await
        .map_err(|e| classify(&e))
}

pub(crate) async fn object_info(
    device: &MtpDevice,
    object: ObjectRef,
) -> Result<ObjectInfo, Failure> {
    let storage = storage_of(device, object.storage_id).await?;
    storage
        .get_object_info(object.handle())
        .await
        .map_err(|e| classify(&e))
}

pub(crate) async fn delete_one(device: &MtpDevice, object: ObjectRef) -> Result<(), Failure> {
    let storage = storage_of(device, object.storage_id).await?;
    storage
        .delete(object.handle())
        .await
        .map_err(|e| classify(&e))
}

/// 删除一组对象：文件夹连内容一起删。中途失败就停，报告里说明删了什么、还剩什么。
pub(crate) async fn delete_objects(
    device: &MtpDevice,
    objects: &[ObjectRef],
) -> crate::model::DeleteReport {
    let mut report = crate::model::DeleteReport::default();
    for (index, object) in objects.iter().enumerate() {
        if let Err(failure) = delete_tree(device, *object, &mut report).await {
            report.failure = Some(failure);
            report.remaining = names_remaining(device, &objects[index..]).await;
            break;
        }
    }
    report
}

/// 用显式栈做后序删除，不递归：设备上的文件夹多深都能删，也不会把栈打爆。
async fn delete_tree(
    device: &MtpDevice,
    object: ObjectRef,
    report: &mut crate::model::DeleteReport,
) -> Result<(), Failure> {
    let mut stack = vec![(object, false)];
    while let Some((current, is_expanded)) = stack.pop() {
        let storage = storage_of(device, current.storage_id).await?;
        let info = storage
            .get_object_info(current.handle())
            .await
            .map_err(|e| classify(&e))?;
        if info.is_folder() && !is_expanded {
            stack.push((current, true));
            let children = storage
                .list_objects(Some(current.handle()))
                .await
                .map_err(|e| classify(&e))?;
            for child in children {
                let child_ref = ObjectRef {
                    storage_id: current.storage_id,
                    handle: handle_number(child.handle),
                };
                stack.push((child_ref, false));
            }
            continue;
        }
        storage
            .delete(current.handle())
            .await
            .map_err(|e| classify(&e))?;
        report.deleted.push(info.filename.clone());
    }
    Ok(())
}

/// 没删掉的，按名字列出来。
async fn names_remaining(device: &MtpDevice, objects: &[ObjectRef]) -> Vec<String> {
    let mut names = Vec::new();
    for object in objects {
        if let Ok(info) = object_info(device, *object).await {
            names.push(info.filename.clone());
        }
    }
    names
}

/// 目标文件夹里叫这个名字的条目（不分大小写）。
pub(crate) async fn find_conflict(
    device: &MtpDevice,
    folder: ObjectRef,
    name: &str,
) -> Result<Option<Entry>, Failure> {
    let entries = list_children(
        device,
        folder,
        ListOptions {
            include_hidden: true,
        },
    )
    .await?;
    let lowered = name.to_lowercase();
    Ok(entries
        .into_iter()
        .find(|entry| entry.name.to_lowercase() == lowered))
}

/// 保留两者时的新名字：`名字 (2).扩展名`，从 2 起取第一个没用过的；文件夹同样。
pub(crate) async fn unique_name(
    device: &MtpDevice,
    folder: ObjectRef,
    name: &str,
    is_folder: bool,
) -> Result<String, Failure> {
    let taken: Vec<String> = list_children(
        device,
        folder,
        ListOptions {
            include_hidden: true,
        },
    )
    .await?
    .into_iter()
    .map(|entry| entry.name.to_lowercase())
    .collect();
    for index in COPY_INDEX_START.. {
        let candidate = numbered_name(name, is_folder, index);
        if !taken.contains(&candidate.to_lowercase()) {
            return Ok(candidate);
        }
    }
    Err(Failure::internal("找不到可用的新名字"))
}

/// 保留两者时第 `index` 个候选名字：`名字 (2).扩展名`，文件夹没有扩展名。
pub(crate) fn numbered_name(name: &str, is_folder: bool, index: u32) -> String {
    let (stem, extension) = split_name(name, is_folder);
    match extension {
        Some(extension) => format!("{stem} ({index}).{extension}"),
        None => format!("{stem} ({index})"),
    }
}

fn split_name(name: &str, is_folder: bool) -> (&str, Option<&str>) {
    if is_folder {
        return (name, None);
    }
    match name.rsplit_once('.') {
        Some((stem, extension)) if !stem.is_empty() => (stem, Some(extension)),
        _ => (name, None),
    }
}

/// 把对象挪到目标文件夹，返回走的路径和挪过去之后的句柄。
///
/// 三级路径：同存储直接移；跨存储先交设备移，不支持就设备端复制、核对大小、删源；
/// 设备连复制也不支持时，由上层用“经本机中转”兜底（那一步要用到传输，在引擎里）。
/// 移动时人为制造的故障，只给端到端测试用；产品里三个都是假。
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct PlaceHooks {
    /// 跳过“交给设备移动”这一步，直接走复制。
    pub skip_move: bool,
    /// 连设备端复制也不做，直接告诉上层“设备不支持”。
    pub skip_copy: bool,
    /// 复制之后不删源，模拟删源失败。
    pub fail_source_delete: bool,
}

pub(crate) async fn place_object(
    device: &MtpDevice,
    object: ObjectRef,
    destination: ObjectRef,
    hooks: PlaceHooks,
) -> Result<(ObjectHandle, MoveRoute), PlaceFailure> {
    let storage = storage_of(device, object.storage_id)
        .await
        .map_err(PlaceFailure::Failed)?;
    let is_cross_storage = object.storage_id != destination.storage_id;
    if !hooks.skip_move {
        let new_storage = is_cross_storage.then_some(destination.storage());
        let move_error = match storage
            .move_object(object.handle(), destination.handle(), new_storage)
            .await
        {
            Ok(()) => {
                let route = if is_cross_storage {
                    MoveRoute::DeviceMove
                } else {
                    MoveRoute::SameStorage
                };
                return Ok((object.handle(), route));
            }
            Err(error) => error,
        };
        if !is_unsupported(&move_error) {
            return Err(PlaceFailure::Failed(classify(&move_error)));
        }
    }
    if hooks.skip_copy {
        return Err(PlaceFailure::Unsupported);
    }
    device_copy_then_delete(device, object, destination, hooks).await
}

/// 把对象复制到目标文件夹，返回新副本的句柄。目标里已有同名条目时由上层先处理掉。
pub(crate) async fn copy_object(
    device: &MtpDevice,
    object: ObjectRef,
    destination: ObjectRef,
    hooks: PlaceHooks,
) -> Result<ObjectHandle, PlaceFailure> {
    if hooks.skip_copy {
        return Err(PlaceFailure::Unsupported);
    }
    let storage = storage_of(device, object.storage_id)
        .await
        .map_err(PlaceFailure::Failed)?;
    let new_storage =
        (object.storage_id != destination.storage_id).then_some(destination.storage());
    match storage
        .copy_object(object.handle(), destination.handle(), new_storage)
        .await
    {
        Ok(handle) => Ok(handle),
        Err(error) if is_unsupported(&error) => Err(PlaceFailure::Unsupported),
        Err(error) => Err(PlaceFailure::Failed(classify(&error))),
    }
}

/// 设备既不支持移动也不支持复制：上层要改用“经本机中转”。
#[derive(Debug)]
pub(crate) enum PlaceFailure {
    Unsupported,
    Failed(Failure),
}

pub(crate) fn is_unsupported(error: &mtp_rs::Error) -> bool {
    matches!(error, mtp_rs::Error::Unsupported)
}

/// 设备端复制到目标，核对大小，再删源。复制失败时源文件不动。
pub(crate) async fn device_copy_then_delete(
    device: &MtpDevice,
    object: ObjectRef,
    destination: ObjectRef,
    hooks: PlaceHooks,
) -> Result<(ObjectHandle, MoveRoute), PlaceFailure> {
    let storage = storage_of(device, object.storage_id)
        .await
        .map_err(PlaceFailure::Failed)?;
    let source_info = storage
        .get_object_info(object.handle())
        .await
        .map_err(|e| PlaceFailure::Failed(classify(&e)))?;
    let new_storage =
        (object.storage_id != destination.storage_id).then_some(destination.storage());
    let new_handle = match storage
        .copy_object(object.handle(), destination.handle(), new_storage)
        .await
    {
        Ok(handle) => handle,
        Err(error) if is_unsupported(&error) => return Err(PlaceFailure::Unsupported),
        Err(error) => return Err(PlaceFailure::Failed(classify(&error))),
    };
    let copied = storage_of(device, destination.storage_id)
        .await
        .map_err(PlaceFailure::Failed)?
        .get_object_info(new_handle)
        .await
        .map_err(|e| PlaceFailure::Failed(classify(&e)))?;
    if copied.size != source_info.size {
        return Err(PlaceFailure::Failed(Failure::new(
            FailureKind::DeviceRefused,
            format!(
                "复制后大小不一致：源 {} 字节，副本 {} 字节；源文件没动",
                source_info.size, copied.size
            ),
        )));
    }
    if hooks.fail_source_delete {
        return Err(PlaceFailure::Failed(Failure::new(
            FailureKind::DeviceRefused,
            "注入的失败：复制完成后没能删除源文件".to_string(),
        )));
    }
    storage
        .delete(object.handle())
        .await
        .map_err(|e| PlaceFailure::Failed(classify(&e)))?;
    Ok((new_handle, MoveRoute::DeviceCopy))
}

/// 读一个文件的一段：预览、流式播放和核对用。
pub(crate) async fn read_range(
    device: &MtpDevice,
    object: ObjectRef,
    offset: u64,
    len: u32,
) -> Result<Vec<u8>, Failure> {
    let storage = storage_of(device, object.storage_id).await?;
    storage
        .read_range(object.handle(), offset, len)
        .await
        .map_err(|e| classify(&e))
}

/// 设备事件循环：等一个事件，最多等 [`EVENT_POLL_TIMEOUT`]。这一轮没有事件返回 `Ok(None)`，断开返回 `Err`。
pub(crate) async fn next_device_event(device: &MtpDevice) -> Result<Option<DeviceEvent>, Failure> {
    match tokio::time::timeout(EVENT_POLL_TIMEOUT, device.next_event()).await {
        Ok(Ok(event)) => Ok(Some(event)),
        // 设备这一轮没有事件（USB 后端用 Timeout 表示），不是断开。
        Ok(Err(mtp_rs::Error::Timeout)) | Err(_) => Ok(None),
        Ok(Err(error)) => Err(classify(&error)),
    }
}

/// 上传用的对象描述：文件名、大小，可带修改时间。
pub(crate) fn new_file_info(
    name: &str,
    size: u64,
    modified: Option<mtp_rs::DateTime>,
) -> NewObjectInfo {
    let base = NewObjectInfo::file(name, size);
    match modified {
        Some(time) => base.with_modified(time),
        None => base,
    }
}
