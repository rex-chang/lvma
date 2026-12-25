//! Mac 本地文件系统辅助：目录列举、新建、重命名、删除、系统默认应用打开与 Finder 定位。

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::UNIX_EPOCH;

use crate::bridge::{DeleteReportView, FileEntryView, LocalDirView, LocalVolumeView};

const OPEN_BIN: &str = "/usr/bin/open";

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
        if let Ok(target) = fs::read_link(&path) {
            if target == Path::new("/") {
                continue;
            }
        }
        if !path.is_dir() {
            continue;
        }
        out.push(LocalVolumeView {
            name,
            path: path.to_string_lossy().into_owned(),
        });
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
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
    if target.exists() {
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
    if dst.exists() {
        return Err(format!("目标名称已存在：{valid_name}"));
    }
    fs::rename(&src, &dst).map_err(|e| format!("重命名失败：{e}"))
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
        let res = if path.is_dir() {
            fs::remove_dir_all(&path)
        } else {
            fs::remove_file(&path)
        };
        match res {
            Ok(()) => deleted.push(label),
            Err(e) => {
                error = Some(format!("删除 {label} 失败：{e}"));
                for rest in &paths[index..] {
                    let rest_name = Path::new(rest)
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

pub fn move_local_items(paths: &[String], dst_dir: &str) -> Result<usize, String> {
    let dest_root = expand_path(dst_dir);
    if !dest_root.is_dir() {
        return Err(format!("目标目录不存在：{}", dest_root.display()));
    }
    let mut moved = 0usize;
    for raw in paths {
        let src = expand_path(raw);
        let Some(file_name) = src.file_name() else {
            continue;
        };
        let dst = dest_root.join(file_name);
        if src == dst || dst.starts_with(&src) {
            continue;
        }
        if fs::rename(&src, &dst).is_err() {
            // 跨卷（如 Macintosh HD <-> /Volumes/HALFDAY）回退到复制再删除
            copy_recursive(&src, &dst)?;
            if src.is_dir() {
                fs::remove_dir_all(&src).map_err(|e| format!("清理源目录失败：{e}"))?;
            } else {
                fs::remove_file(&src).map_err(|e| format!("清理源文件失败：{e}"))?;
            }
        }
        moved += 1;
    }
    Ok(moved)
}

fn copy_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    if src.is_dir() {
        fs::create_dir_all(dst).map_err(|e| format!("创建目标目录失败：{e}"))?;
        let entries = fs::read_dir(src).map_err(|e| format!("读取源目录失败：{e}"))?;
        for entry in entries.flatten() {
            copy_recursive(&entry.path(), &dst.join(entry.file_name()))?;
        }
        Ok(())
    } else {
        fs::copy(src, dst)
            .map(|_| ())
            .map_err(|e| format!("复制文件失败：{e}"))
    }
}

pub fn open_path_in_system(path: &str) -> Result<(), String> {
    let expanded = expand_path(path);
    let status = Command::new(OPEN_BIN)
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
        .arg(&expanded)
        .status()
        .map_err(|e| format!("在 Finder 中显示失败：{e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("Finder 定位返回退出码：{}", status))
    }
}

/// 将 Unix 秒数格式化为 `YYYY-MM-DD HH:MM`（UTC），不引入额外日期库依赖。
fn format_unix_secs(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let hour = rem / 3_600;
    let minute = (rem % 3_600) / 60;
    let (year, month, day) = civil_from_days(days);
    format!("{year:04}-{month:02}-{day:02} {hour:02}:{minute:02}")
}

/// Howard Hinnant 的 civil_from_days 算法（自 1970-01-01 起的天数转公历年月日）。
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    (year, m as u32, d as u32)
}
