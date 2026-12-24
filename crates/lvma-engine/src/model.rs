//! 对外的数据类型。这里不出现 mtp-rs 的类型，设备数据在进来的地方转换一次。

use mtp_rs::{
    DateTime as MtpDateTime, MtpDeviceInfo, ObjectHandle, ObjectInfo, StorageId,
    StorageInfo as MtpStorageInfo, UtcOffset,
};

use crate::error::Failure;

/// 设备存储根目录的句柄。
pub const ROOT_HANDLE: u32 = 0;

/// 认一台设备的依据：USB 上的位置，加上序列号。
#[derive(Debug, Clone, PartialEq, Eq, Hash, serde::Serialize)]
pub struct DeviceKey {
    pub location_id: u64,
    pub serial: Option<String>,
}

impl DeviceKey {
    /// 是不是同一台设备：USB 位置相同，或者序列号相同。换了个口插的同一台设备算同一台。
    pub fn same_device(&self, other: &Self) -> bool {
        self.location_id == other.location_id
            || (self.serial.is_some() && self.serial == other.serial)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub struct DeviceInfo {
    pub key: DeviceKey,
    pub manufacturer: Option<String>,
    pub model: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub struct StorageInfo {
    pub id: u32,
    pub description: String,
    pub free_bytes: u64,
    pub total_bytes: u64,
    pub is_writable: bool,
}

/// 设备上的一个对象：文件或文件夹。句柄只在当前会话里有效，会话断开后作废。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize)]
pub struct ObjectRef {
    pub storage_id: u32,
    pub handle: u32,
}

/// 设备写出来的时间，原样透传。多数设备不带时区，`offset_minutes` 就是 `None`。
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub struct DeviceTimestamp {
    pub year: u16,
    pub month: u8,
    pub day: u8,
    pub hour: u8,
    pub minute: u8,
    pub second: u8,
    pub offset_minutes: Option<i16>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub struct Entry {
    pub object: ObjectRef,
    pub name: String,
    pub is_folder: bool,
    pub size: u64,
    pub modified: Option<DeviceTimestamp>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize)]
#[non_exhaustive]
pub struct ListOptions {
    /// 是否列出以 `.` 开头的条目。
    pub include_hidden: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize)]
#[non_exhaustive]
pub enum ConflictPolicy {
    #[default]
    Ask,
    Overwrite,
    Skip,
    KeepBoth,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub enum ConflictChoice {
    Overwrite,
    Skip,
    KeepBoth,
}

impl ConflictChoice {
    pub fn policy(self) -> ConflictPolicy {
        match self {
            Self::Overwrite => ConflictPolicy::Overwrite,
            Self::Skip => ConflictPolicy::Skip,
            Self::KeepBoth => ConflictPolicy::KeepBoth,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub struct TransferOptions {
    pub conflict: ConflictPolicy,
    /// 上传后读回算哈希比对。默认关：多花一倍时间。
    pub verify: bool,
}

impl TransferOptions {
    pub fn new(conflict: ConflictPolicy, verify: bool) -> Self {
        Self { conflict, verify }
    }
}

impl Default for TransferOptions {
    fn default() -> Self {
        Self::new(ConflictPolicy::Ask, false)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub struct SessionInfo {
    pub key: DeviceKey,
    pub storages: Vec<StorageInfo>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Serialize)]
#[non_exhaustive]
pub struct DeleteReport {
    /// 已经删掉的，按删除顺序。
    pub deleted: Vec<String>,
    /// 没删掉的。中途失败时才有。
    pub remaining: Vec<String>,
    pub failure: Option<Failure>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub enum MoveRoute {
    SameStorage,
    DeviceMove,
    DeviceCopy,
    HostRelay,
}

/// 一张图片的预览。`is_full_image` 为假时，它是设备没有缩略图时读到的文件开头一段。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub struct Thumbnail {
    pub bytes: Vec<u8>,
    pub is_full_image: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub enum MoveOutcome {
    /// 挪过去了：走了哪条路，落地的名字（保留两者时会和原名不同）。
    Moved {
        route: MoveRoute,
        name: String,
    },
    /// 目标已有同名条目，按策略跳过。
    Skipped,
    Failed(Failure),
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub struct MoveItem {
    pub name: String,
    pub outcome: MoveOutcome,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Serialize)]
#[non_exhaustive]
pub struct MoveReport {
    pub items: Vec<MoveItem>,
}

/// 复制走了哪条路：设备自己复制，还是经本机中转。
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub enum CopyRoute {
    DeviceCopy,
    HostRelay,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub enum CopyOutcome {
    /// 复制完了：走了哪条路，副本落地的名字（保留两者时会和原名不同）。
    Copied {
        route: CopyRoute,
        name: String,
    },
    /// 目标已有同名条目，按策略跳过。
    Skipped,
    Failed(Failure),
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub struct CopyItem {
    pub name: String,
    pub outcome: CopyOutcome,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Serialize)]
#[non_exhaustive]
pub struct CopyReport {
    pub items: Vec<CopyItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub struct TransferProgress {
    pub transfer_id: u64,
    pub file_index: usize,
    pub file_count: usize,
    pub file_name: String,
    pub file_bytes: u64,
    pub file_total_bytes: u64,
    pub total_bytes: u64,
    pub grand_total_bytes: u64,
    pub bytes_per_second: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub enum SkipReason {
    /// 目标已有同名条目，策略是跳过。
    Conflict,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub enum ItemResult {
    Copied { bytes: u64 },
    Skipped { reason: SkipReason },
    Failed(Failure),
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub struct TransferItem {
    pub name: String,
    pub result: ItemResult,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub enum TransferOutcome {
    Completed,
    Cancelled,
    Failed,
    Disconnected,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[non_exhaustive]
pub struct TransferReport {
    pub transfer_id: u64,
    pub outcome: TransferOutcome,
    pub items: Vec<TransferItem>,
}

impl DeviceInfo {
    /// 由已知信息构造：测试的固定设备列表、离线演示用。
    pub fn new(key: DeviceKey, manufacturer: Option<String>, model: Option<String>) -> Self {
        Self {
            key,
            manufacturer,
            model,
        }
    }

    pub(crate) fn from_mtp(info: &MtpDeviceInfo) -> Self {
        Self {
            key: DeviceKey {
                location_id: info.location_id,
                serial: info.serial_number.clone(),
            },
            manufacturer: info.manufacturer.clone(),
            model: info.product.clone(),
        }
    }
}

impl StorageInfo {
    pub(crate) fn from_mtp(info: &MtpStorageInfo) -> Self {
        Self {
            id: storage_number(info.id),
            description: info.description.clone(),
            free_bytes: info.free_space,
            total_bytes: info.total_capacity,
            is_writable: info.is_writable,
        }
    }
}

impl DeviceTimestamp {
    pub(crate) fn from_mtp(time: &MtpDateTime) -> Self {
        Self {
            year: time.year,
            month: time.month,
            day: time.day,
            hour: time.hour,
            minute: time.minute,
            second: time.second,
            offset_minutes: time.offset.map(UtcOffset::minutes),
        }
    }
}

impl Entry {
    pub(crate) fn from_mtp(info: &ObjectInfo) -> Self {
        Self {
            object: ObjectRef {
                storage_id: storage_number(info.storage_id),
                handle: handle_number(info.handle),
            },
            name: info.filename.clone(),
            is_folder: info.is_folder(),
            size: info.size,
            modified: info.modified.as_ref().map(DeviceTimestamp::from_mtp),
        }
    }
}

impl ObjectRef {
    /// 某个存储的根目录。
    pub const fn root_of(storage_id: u32) -> Self {
        Self {
            storage_id,
            handle: ROOT_HANDLE,
        }
    }

    pub fn is_root(self) -> bool {
        self.handle == ROOT_HANDLE
    }

    pub(crate) fn handle(self) -> ObjectHandle {
        ObjectHandle(u64::from(self.handle))
    }

    /// mtp-rs 用 `None` 表示存储的根目录。
    pub(crate) fn parent_handle(self) -> Option<ObjectHandle> {
        (!self.is_root()).then_some(self.handle())
    }

    pub(crate) fn storage(self) -> StorageId {
        StorageId(u64::from(self.storage_id))
    }
}

pub(crate) fn storage_number(id: StorageId) -> u32 {
    u32::try_from(id.0).unwrap_or(u32::MAX)
}

pub(crate) fn handle_number(handle: ObjectHandle) -> u32 {
    u32::try_from(handle.0).unwrap_or(u32::MAX)
}
