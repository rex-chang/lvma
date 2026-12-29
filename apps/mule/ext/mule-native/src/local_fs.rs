//! Mac 本地文件系统辅助：目录列举、新建、重命名、删除、系统默认应用打开与 Finder 定位。

use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use jiff::tz::TimeZone;

use crate::bridge::{DeleteReportView, FileEntryView, LocalDirView, LocalVolumeView};

const OPEN_BIN: &str = "/usr/bin/open";
/// 任何情况下都不允许被本地删除入口直接删除的系统/挂载根。
const PROTECTED_ROOTS: &[&str] = &[
    "/System",
    "/usr",
    "/bin",
    "/sbin",
    "/private",
    "/dev",
    "/Library",
    "/Applications",
    "/Volumes",
    "/Users",
    "/Network",
    "/cores",
];

/// 展开路径中的 `~`；空路径默认指向用户主目录。
pub fn expand_path(raw: &str) -> PathBuf {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "~" {
        return home_dir();
    }
    if let Some(rest) = trimmed.strip_prefix("~/") {
        return home_dir().join(rest);
    }
    PathBuf::from(trimmed)
}

pub fn home_dir() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/"))
}

pub fn desktop_dir() -> PathBuf {
    let desktop = home_dir().join("Desktop");
    if desktop.is_dir() {
        desktop
    } else {
        home_dir()
    }
}

pub fn validate_entry_name(name: &str) -> Result<&str, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("名称不能为空".to_string());
    }
    if trimmed == "." || trimmed == ".." {
        return Err("名称不能为 . 或 ..".to_string());
    }
    if trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains('\0') {
        return Err("名称不能包含路径分隔符".to_string());
    }
    Ok(trimmed)
}

pub fn list_local_volumes() -> Result<Vec<LocalVolumeView>, String> {
    let volumes_root = Path::new("/Volumes");
    let Ok(read_dir) = fs::read_dir(volumes_root) else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for item in read_dir.flatten() {
        let path = item.path();
        let name = item.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        if matches!(
            name.as_str(),
            "Recovery" | "Preboot" | "VM" | "Update" | "Macintosh HD" | "Macintosh HD - Data"
        ) {
            continue;
        }
        // 跳过指向系统根目录 `/` 的启动盘软链（如 Macintosh HD）
        if let Ok(target) = fs::read_link(&path)
            && target == Path::new("/")
        {
            continue;
        }
        if !path.is_dir() {
            continue;
        }
        out.push(LocalVolumeView {
            name,
            path: path.to_string_lossy().into_owned(),
        });
    }
    out.sort_by_key(|a| a.name.to_lowercase());
    Ok(out)
}

pub fn list_local_dir(raw_path: &str, include_hidden: bool) -> Result<LocalDirView, String> {
    let target = expand_path(raw_path);
    let canonical = fs::canonicalize(&target).unwrap_or(target);
    let read_dir = fs::read_dir(&canonical)
        .map_err(|e| format!("无法读取目录 {}：{e}", canonical.display()))?;

    let mut entries = Vec::new();
    for item in read_dir {
        let Ok(entry) = item else {
            continue;
        };
        let file_name = entry.file_name();
        let name = file_name.to_string_lossy().into_owned();
        if !include_hidden && name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let is_folder = meta.is_dir();
        let size = if is_folder { 0 } else { meta.len() };
        let modified = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| format_unix_secs(d.as_secs()));

        entries.push(FileEntryView {
            name,
            path: path.to_string_lossy().into_owned(),
            storage_id: 0,
            handle: 0,
            is_folder,
            size,
            modified,
        });
    }

    entries.sort_by(|a, b| {
        b.is_folder
            .cmp(&a.is_folder)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });

    Ok(LocalDirView {
        path: canonical.to_string_lossy().into_owned(),
        entries,
    })
}

pub fn create_local_folder(parent: &str, name: &str) -> Result<(), String> {
    let valid_name = validate_entry_name(name)?;
    let parent_dir = expand_path(parent);
    let target = parent_dir.join(valid_name);
    if fs::symlink_metadata(&target).is_ok() {
        return Err(format!("目录或文件已存在：{valid_name}"));
    }
    fs::create_dir(&target).map_err(|e| format!("创建文件夹失败：{e}"))
}

pub fn rename_local(path: &str, new_name: &str) -> Result<(), String> {
    let valid_name = validate_entry_name(new_name)?;
    let src = expand_path(path);
    let parent = src
        .parent()
        .ok_or_else(|| format!("无法获取父目录：{}", src.display()))?;
    let dst = parent.join(valid_name);
    if dst == src {
        return Ok(());
    }
    if let Ok(dst_meta) = fs::symlink_metadata(&dst) {
        // 大小写不敏感卷上只改大小写（Foo → foo）时 src 与 dst 指向同一个 inode，允许改名。
        let same_file = fs::symlink_metadata(&src)
            .map(|src_meta| src_meta.dev() == dst_meta.dev() && src_meta.ino() == dst_meta.ino())
            .unwrap_or(false);
        if !same_file {
            return Err(format!("目标名称已存在：{valid_name}"));
        }
    }
    fs::rename(&src, &dst).map_err(|e| format!("重命名失败：{e}"))
}

/// 删除前检查：拒绝删除根目录、系统/挂载根、用户主目录及其上级目录。
fn validate_delete_target(path: &Path) -> Result<(), String> {
    if path.parent().is_none() {
        return Err("拒绝删除根目录".to_string());
    }
    let home = fs::canonicalize(home_dir()).unwrap_or_else(|_| home_dir());
    let canonical = path
        .parent()
        .and_then(|parent| fs::canonicalize(parent).ok())
        .map(|parent| {
            path.file_name()
                .map(|name| parent.join(name))
                .unwrap_or(parent)
        })
        .unwrap_or_else(|| path.to_path_buf());
    for candidate in [path.to_path_buf(), canonical] {
        if candidate.parent().is_none() {
            return Err("拒绝删除根目录".to_string());
        }
        if home.starts_with(&candidate) {
            return Err(format!(
                "拒绝删除用户主目录或其上级目录：{}",
                candidate.display()
            ));
        }
        for root in PROTECTED_ROOTS {
            if candidate == Path::new(root) {
                return Err(format!("拒绝删除系统或挂载根目录：{root}"));
            }
        }
    }
    Ok(())
}

pub fn delete_local(paths: &[String]) -> DeleteReportView {
    let mut deleted = Vec::new();
    let mut remaining = Vec::new();
    let mut error = None;

    for (index, raw) in paths.iter().enumerate() {
        let path = expand_path(raw);
        let label = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| raw.clone());
        let res = validate_delete_target(&path).and_then(|()| {
            let meta =
                fs::symlink_metadata(&path).map_err(|e| format!("删除 {label} 失败：{e}"))?;
            if meta.is_dir() {
                fs::remove_dir_all(&path)
            } else {
                fs::remove_file(&path)
            }
            .map_err(|e| format!("删除 {label} 失败：{e}"))
        });
        match res {
            Ok(()) => deleted.push(label),
            Err(err) => {
                error = Some(err);
                for rest in &paths[index..] {
                    let rest_path = expand_path(rest);
                    let rest_name = rest_path
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_else(|| rest.clone());
                    remaining.push(rest_name);
                }
                break;
            }
        }
    }

    DeleteReportView {
        deleted,
        remaining,
        error,
    }
}

fn unique_local_suffix() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or_default()
}

pub fn move_local_items(paths: &[String], dst_dir: &str) -> Result<usize, String> {
    let dest_root_raw = expand_path(dst_dir);
    if !dest_root_raw.is_dir() {
        return Err(format!("目标目录不存在：{}", dest_root_raw.display()));
    }
    let dest_root =
        fs::canonicalize(&dest_root_raw).map_err(|e| format!("无法解析目标目录：{e}"))?;
    let mut moved = 0usize;
    for raw in paths {
        let src = expand_path(raw);
        let Some(file_name) = src.file_name() else {
            continue;
        };
        let src_parent = src
            .parent()
            .ok_or_else(|| format!("无法获取源目录：{}", src.display()))?;
        let src_parent = fs::canonicalize(src_parent)
            .map_err(|e| format!("无法解析源目录 {}：{e}", src.display()))?;
        let src_abs = src_parent.join(file_name);
        if fs::symlink_metadata(&src_abs).is_err() {
            return Err(format!("源不存在：{}", src_abs.display()));
        }
        let dst = dest_root.join(file_name);
        if dst == src_abs {
            // 已在目标目录：无事可做。
            continue;
        }
        if dst.starts_with(&src_abs) {
            return Err(format!(
                "不能把文件夹移动到它自己的子目录：{}",
                file_name.to_string_lossy()
            ));
        }
        if fs::symlink_metadata(&dst).is_ok() {
            return Err(format!(
                "目标已存在同名条目：{}",
                file_name.to_string_lossy()
            ));
        }
        match fs::rename(&src_abs, &dst) {
            Ok(()) => {}
            Err(_) => {
                // 跨卷（如 Macintosh HD <-> /Volumes/HALFDAY）：先复制到目标目录内的
                // 临时名，再原子改名；全部成功后才删除源。
                let temp = dest_root.join(format!(
                    ".mule-copy-{}-{}",
                    unique_local_suffix(),
                    file_name.to_string_lossy()
                ));
                if let Err(error) = copy_tree(&src_abs, &temp) {
                    let _ = remove_any(&temp);
                    return Err(format!("跨卷移动复制失败：{error}"));
                }
                if let Err(error) = fs::rename(&temp, &dst) {
                    let _ = remove_any(&temp);
                    return Err(format!("跨卷移动落地失败：{error}"));
                }
                if let Err(error) = remove_any(&src_abs) {
                    return Err(format!(
                        "已复制到目标（{}），但清理源失败：{error}",
                        dst.display()
                    ));
                }
            }
        }
        moved += 1;
    }
    Ok(moved)
}

/// 删除一个文件、符号链接或目录（不跟随符号链接）。
fn remove_any(path: &Path) -> Result<(), String> {
    let meta = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if meta.is_dir() {
        fs::remove_dir_all(path).map_err(|e| e.to_string())
    } else {
        fs::remove_file(path).map_err(|e| e.to_string())
    }
}

/// 递归复制：符号链接按链接本身复制（不跟随，避免环与越界），目标已存在即报错。
fn copy_tree(src: &Path, dst: &Path) -> Result<(), String> {
    let meta = fs::symlink_metadata(src).map_err(|e| e.to_string())?;
    if meta.file_type().is_symlink() {
        let target = fs::read_link(src).map_err(|e| e.to_string())?;
        std::os::unix::fs::symlink(target, dst).map_err(|e| e.to_string())
    } else if meta.is_dir() {
        fs::create_dir(dst).map_err(|e| e.to_string())?;
        let entries = fs::read_dir(src).map_err(|e| e.to_string())?;
        for entry in entries.flatten() {
            copy_tree(&entry.path(), &dst.join(entry.file_name()))?;
        }
        Ok(())
    } else if meta.is_file() {
        fs::copy(src, dst).map(|_| ()).map_err(|e| e.to_string())
    } else {
        Err(format!("不支持的条目类型：{}", src.display()))
    }
}

pub fn open_path_in_system(path: &str) -> Result<(), String> {
    let expanded = expand_path(path);
    let status = Command::new(OPEN_BIN)
        .arg("--")
        .arg(&expanded)
        .status()
        .map_err(|e| format!("调用系统打开失败：{e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("系统打开返回退出码：{}", status))
    }
}

pub fn reveal_in_finder(path: &str) -> Result<(), String> {
    let expanded = expand_path(path);
    let status = Command::new(OPEN_BIN)
        .arg("-R")
        .arg("--")
        .arg(&expanded)
        .status()
        .map_err(|e| format!("在 Finder 中显示失败：{e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("Finder 定位返回退出码：{}", status))
    }
}

/// 将 Unix 秒数格式化为本机时区的 `YYYY-MM-DD HH:MM`。
fn format_unix_secs(secs: u64) -> String {
    let Ok(seconds) = i64::try_from(secs) else {
        return "—".to_string();
    };
    let Ok(timestamp) = jiff::Timestamp::from_second(seconds) else {
        return "—".to_string();
    };
    let zoned = TimeZone::system().to_datetime(timestamp);
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}",
        zoned.year(),
        zoned.month(),
        zoned.day(),
        zoned.hour(),
        zoned.minute()
    )
}
