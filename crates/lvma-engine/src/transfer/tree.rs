//! 展开要传的东西：本机目录树和设备目录树。展开完再做，进度才有确定的总数。

use std::collections::HashSet;
use std::fs::Metadata;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::UNIX_EPOCH;

use jiff::tz::TimeZone;
use mtp_rs::{DateTime, MtpDevice};

use crate::error::{Failure, FailureKind};
use crate::model::{ListOptions, ObjectRef};
use crate::session;

/// 本机上的一个任务，按先父文件夹后子项的次序排好。
#[derive(Debug, Clone)]
pub(crate) enum LocalTask {
    Dir {
        parent: Vec<String>,
        name: String,
    },
    File {
        parent: Vec<String>,
        path: PathBuf,
        name: String,
        size: u64,
        modified: Option<DateTime>,
    },
}

/// 设备上的一个任务，按先父文件夹后子项的次序排好。
#[derive(Debug, Clone)]
pub(crate) enum RemoteTask {
    Dir {
        parent: Vec<String>,
        name: String,
    },
    File {
        parent: Vec<String>,
        object: ObjectRef,
        name: String,
        size: u64,
    },
}

fn check_cancel(cancel: &AtomicBool) -> Result<(), Failure> {
    if cancel.load(Ordering::Relaxed) {
        return Err(Failure::new(FailureKind::Cancelled, "目录展开已取消"));
    }
    Ok(())
}

/// 展开本机上要上传的路径。符号链接跟随到目标；不是普通文件和文件夹的（套接字等）跳过。
///
/// 跟随符号链接时记录已访问目录的 `(dev, ino)`：指向祖先/自身的符号链接环会返回
/// `LocalIo` 失败，不会无限递归。
pub(crate) fn expand_local(
    paths: &[PathBuf],
    cancel: &AtomicBool,
) -> Result<(Vec<LocalTask>, u64), Failure> {
    let mut tasks = Vec::new();
    let mut total_bytes = 0;
    let mut visited = HashSet::new();
    for path in paths {
        check_cancel(cancel)?;
        let metadata = std::fs::metadata(path)
            .map_err(|e| Failure::local_io(format!("{}: {e}", path.display())))?;
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .map(str::to_string)
            .ok_or_else(|| {
                Failure::local_io(format!("{}: 名字不是合法的 UTF-8", path.display()))
            })?;
        if metadata.is_dir() {
            if !visited.insert((metadata.dev(), metadata.ino())) {
                return Err(Failure::local_io(format!(
                    "{}: 目录通过符号链接指向了自身或祖先（环）",
                    path.display()
                )));
            }
            tasks.push(LocalTask::Dir {
                parent: Vec::new(),
                name: name.clone(),
            });
            walk_local_dir(
                path,
                vec![name],
                &mut tasks,
                &mut total_bytes,
                &mut visited,
                cancel,
            )?;
        } else if metadata.is_file() {
            total_bytes += metadata.len();
            let file = LocalTask::File {
                parent: Vec::new(),
                path: path.clone(),
                name,
                size: metadata.len(),
                modified: modified_time(&metadata),
            };
            tasks.push(file);
        }
    }
    Ok((tasks, total_bytes))
}

fn walk_local_dir(
    dir: &Path,
    parent: Vec<String>,
    tasks: &mut Vec<LocalTask>,
    total_bytes: &mut u64,
    visited: &mut HashSet<(u64, u64)>,
    cancel: &AtomicBool,
) -> Result<(), Failure> {
    let mut entries: Vec<_> = std::fs::read_dir(dir)
        .map_err(|e| Failure::local_io(format!("{}: {e}", dir.display())))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| Failure::local_io(format!("{}: {e}", dir.display())))?;
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries {
        check_cancel(cancel)?;
        let path = entry.path();
        let metadata = std::fs::metadata(&path)
            .map_err(|e| Failure::local_io(format!("{}: {e}", path.display())))?;
        let Some(name) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        if metadata.is_dir() {
            if !visited.insert((metadata.dev(), metadata.ino())) {
                return Err(Failure::local_io(format!(
                    "{}: 目录通过符号链接指向了自身或祖先（环）",
                    path.display()
                )));
            }
            tasks.push(LocalTask::Dir {
                parent: parent.clone(),
                name: name.clone(),
            });
            let mut child_parent = parent.clone();
            child_parent.push(name);
            walk_local_dir(&path, child_parent, tasks, total_bytes, visited, cancel)?;
        } else if metadata.is_file() {
            *total_bytes += metadata.len();
            tasks.push(LocalTask::File {
                parent: parent.clone(),
                path,
                name,
                size: metadata.len(),
                modified: modified_time(&metadata),
            });
        }
    }
    Ok(())
}

/// 本机文件的修改时间，换成本机时区的墙上时间（设备多半不认时区，只认墙上时间）。
pub(crate) fn modified_time(metadata: &Metadata) -> Option<DateTime> {
    let secs = i64::try_from(
        metadata
            .modified()
            .ok()?
            .duration_since(UNIX_EPOCH)
            .ok()?
            .as_secs(),
    )
    .ok()?;
    let timestamp = jiff::Timestamp::from_second(secs).ok()?;
    let zoned = TimeZone::system().to_datetime(timestamp);
    let year = u16::try_from(zoned.year()).ok()?;
    let to_u8 = |value: i8| u8::try_from(value).ok();
    DateTime::new(
        year,
        to_u8(zoned.month())?,
        to_u8(zoned.day())?,
        to_u8(zoned.hour())?,
        to_u8(zoned.minute())?,
        to_u8(zoned.second())?,
    )
}

/// 展开设备上要下载的对象（文件夹按内容展开）。父文件夹一定排在它的子项前面。
///
/// 记下已访问对象句柄：设备如果报告环形目录结构，直接以设备拒绝失败，不会无限展开。
pub(crate) async fn expand_remote(
    device: &MtpDevice,
    objects: &[ObjectRef],
    cancel: &AtomicBool,
) -> Result<(Vec<RemoteTask>, u64), Failure> {
    let mut tasks = Vec::new();
    let mut total_bytes = 0;
    let mut visited: HashSet<ObjectRef> = HashSet::new();
    let mut stack: Vec<(ObjectRef, Vec<String>)> = objects
        .iter()
        .rev()
        .map(|object| (*object, Vec::new()))
        .collect();
    while let Some((object, parent)) = stack.pop() {
        check_cancel(cancel)?;
        if !visited.insert(object) {
            return Err(Failure::new(
                FailureKind::DeviceRefused,
                "设备目录结构存在环或重复条目，已中止展开",
            ));
        }
        let info = session::object_info(device, object).await?;
        let name = info.filename.clone();
        if !info.is_folder() {
            total_bytes += info.size;
            tasks.push(RemoteTask::File {
                parent,
                object,
                name,
                size: info.size,
            });
            continue;
        }
        tasks.push(RemoteTask::Dir {
            parent: parent.clone(),
            name: name.clone(),
        });
        let mut child_parent = parent;
        child_parent.push(name);
        let children = session::list_children(
            device,
            object,
            ListOptions {
                include_hidden: true,
            },
        )
        .await?;
        for child in children.into_iter().rev() {
            stack.push((child.object, child_parent.clone()));
        }
    }
    Ok((tasks, total_bytes))
}

/// 设备上的文件名是否可以作为本机的文件名。
pub(crate) fn safe_local_name(name: &str) -> Result<&str, Failure> {
    let is_safe = !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains('/')
        && !name.contains('\0');
    if is_safe {
        return Ok(name);
    }
    Err(Failure::new(
        FailureKind::DeviceRefused,
        format!("设备给的文件名不能在本机使用：{name:?}"),
    ))
}
