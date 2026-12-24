//! 真机写入最小验收（需用户单独授权后手动运行）。
//!
//! 只在 `boox` 存储根目录下新建的 `/lvma-spike/` 里写一个 1 MiB 的随机文件，依次验证：
//! 新建文件夹、上传（引擎读回校验）、下载后逐字节比对、建子文件夹并移入、重命名、删除；
//! 结束时删掉 `/lvma-spike/`，并确认存储根目录与运行前一致。
//!
//! 运行：`LVMA_DEVICE_SERIAL=<DEVICE_SERIAL> cargo run -p lvma-engine --example real-device-write`
//!
//! 安全约束：必须显式给出设备序列号；根目录已存在 `lvma-spike` 时拒绝运行，不改任何东西。

#![allow(clippy::print_stdout, clippy::print_stderr)]

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use lvma_engine::{
    ConflictPolicy, DeviceKey, Engine, Entry, Event, Failure, ItemResult, ListOptions, MoveOutcome,
    ObjectRef, SessionState, TransferOptions, TransferOutcome, TransferReport,
};

const BASE_NAME: &str = "lvma-spike";
const INSIDE_NAME: &str = "inside";
const FILE_NAME: &str = "lvma-one.bin";
const RENAMED_NAME: &str = "lvma-renamed.bin";
const ONE_BYTES: usize = 1024 * 1024;
const STORAGE_NAME: &str = "boox";

#[tokio::main]
async fn main() {
    let serial = match std::env::var("LVMA_DEVICE_SERIAL") {
        Ok(value) if !value.trim().is_empty() => value,
        _ => {
            eprintln!("必须显式设置 LVMA_DEVICE_SERIAL（真机写入需要授权）");
            std::process::exit(2);
        }
    };
    match run(&serial).await {
        Ok(()) => println!("RESULT: PASS"),
        Err(failure) => {
            eprintln!("RESULT: FAIL {failure}");
            std::process::exit(3);
        }
    }
}

/// 已创建的对象，清理时按 文件 → 子文件夹 → 根文件夹 的顺序删。
#[derive(Default)]
struct Created {
    base: Option<ObjectRef>,
    inside: Option<ObjectRef>,
    file: Option<ObjectRef>,
}

fn step(step: usize, name: &str, started: Instant) {
    println!(
        "第 {step} 步 {name:<34} 通过（{} ms）",
        started.elapsed().as_millis()
    );
}

async fn run(serial: &str) -> Result<(), Failure> {
    let engine = Engine::new();
    let mut events = engine.subscribe();
    let devices = engine.list_devices().await?;
    let Some(device) = devices
        .iter()
        .find(|device| device.key.serial.as_deref() == Some(serial))
        .cloned()
    else {
        return Err(Failure::internal(format!(
            "没有找到序列号 {serial} 的 MTP 设备"
        )));
    };
    let key = device.key.clone();
    let session = engine.connect(key.clone()).await?;
    let _ = tokio::time::timeout(Duration::from_secs(2), async {
        while let Some(event) = events.recv().await {
            if matches!(
                event,
                Event::SessionChanged {
                    state: SessionState::Ready,
                    ..
                }
            ) {
                break;
            }
        }
    })
    .await;
    println!("已连接：{:?} {:?}", device.manufacturer, device.model);

    let Some(storage) = session
        .storages
        .iter()
        .find(|storage| storage.description.eq_ignore_ascii_case(STORAGE_NAME))
    else {
        return Err(Failure::internal(format!("没有叫 {STORAGE_NAME} 的存储")));
    };
    let storage_id = storage.id;
    let root = ObjectRef::root_of(storage_id);
    let before = snapshot(
        &engine
            .list(key.clone(), root, ListOptions::default())
            .await?,
    );
    if before.iter().any(|entry| entry.0 == BASE_NAME) {
        return Err(Failure::internal(format!(
            "根目录已存在 {BASE_NAME}，拒绝运行（请先人工确认它的来源）"
        )));
    }
    println!(
        "存储 {} 根目录：{} 项，快照已记录；{BASE_NAME} 不存在",
        storage.description,
        before.len()
    );

    let local_dir = std::env::temp_dir().join(format!("lvma-write-{}", std::process::id()));
    let local_file = prepare_local_file(&local_dir)?;

    let mut created = Created::default();
    let outcome = do_steps(&engine, &mut events, &key, root, &local_file, &mut created).await;
    cleanup(&engine, &key, &created).await;

    let after = snapshot(
        &engine
            .list(key.clone(), root, ListOptions::default())
            .await?,
    );
    let _ = std::fs::remove_dir_all(&local_dir);

    outcome?;
    if after != before {
        eprintln!(
            "根目录快照不一致：之前 {} 项，之后 {} 项",
            before.len(),
            after.len()
        );
        for (old, new) in before.iter().zip(after.iter()) {
            if old != new {
                eprintln!("  之前 {old:?} / 之后 {new:?}");
            }
        }
        return Err(Failure::internal("根目录在清理后与之前不一致"));
    }
    println!(
        "根目录 {} 项与快照逐一一致；{BASE_NAME} 不存在：{}",
        after.len(),
        !after.iter().any(|entry| entry.0 == BASE_NAME)
    );
    let _ = engine.disconnect(key).await;
    Ok(())
}

fn prepare_local_file(dir: &Path) -> Result<PathBuf, Failure> {
    std::fs::create_dir_all(dir).map_err(Failure::local_io)?;
    let path = dir.join(FILE_NAME);
    let mut bytes = vec![0u8; ONE_BYTES];
    // 确定性伪随机填充（xorshift），避免引入依赖。
    let mut state: u64 = 0x9e37_79b9_7f4a_7c15;
    let mut i = 0;
    while i + 8 <= bytes.len() {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        bytes[i..i + 8].copy_from_slice(&state.to_le_bytes());
        i += 8;
    }
    while i < bytes.len() {
        bytes[i] = (i as u8).wrapping_mul(31);
        i += 1;
    }
    std::fs::write(&path, &bytes).map_err(Failure::local_io)?;
    println!("本机测试文件：{}（{} 字节）", path.display(), bytes.len());
    Ok(path)
}

async fn do_steps(
    engine: &Engine,
    events: &mut lvma_engine::EventReceiver,
    key: &DeviceKey,
    root: ObjectRef,
    local_file: &Path,
    created: &mut Created,
) -> Result<(), Failure> {
    let started = Instant::now();
    let base = engine
        .create_folder(key.clone(), root, BASE_NAME.to_string())
        .await?;
    created.base = Some(base);
    step(1, "新建 /lvma-spike", started);

    let started = Instant::now();
    let transfer_id = engine
        .upload(
            key.clone(),
            vec![local_file.to_path_buf()],
            base,
            TransferOptions::new(ConflictPolicy::Ask, true),
        )
        .await?;
    let report = wait_finished(events, transfer_id).await;
    check_copy(&report, ONE_BYTES as u64)?;
    step(2, "上传 1 MiB（含读回校验）", started);

    let started = Instant::now();
    let base_entries = engine
        .list(key.clone(), base, ListOptions::default())
        .await?;
    let file = find_entry(&base_entries, FILE_NAME)?;
    if file.size != ONE_BYTES as u64 {
        return Err(Failure::internal(format!(
            "{FILE_NAME} 大小 {} 与上传的不一致",
            file.size
        )));
    }
    created.file = Some(file.object);
    println!("    设备上：{}（{} 字节）", file.name, file.size);
    step(3, "列目录确认设备上的文件", started);

    let started = Instant::now();
    let dl_dir = local_file
        .parent()
        .unwrap_or_else(|| Path::new("/tmp"))
        .join("dl");
    let _ = std::fs::remove_dir_all(&dl_dir);
    let transfer_id = engine
        .download(
            key.clone(),
            vec![file.object],
            dl_dir.clone(),
            TransferOptions::new(ConflictPolicy::Overwrite, false),
        )
        .await?;
    let report = wait_finished(events, transfer_id).await;
    check_copy(&report, ONE_BYTES as u64)?;
    let original = std::fs::read(local_file).map_err(Failure::local_io)?;
    let downloaded = std::fs::read(dl_dir.join(FILE_NAME)).map_err(Failure::local_io)?;
    if original != downloaded {
        return Err(Failure::internal("下载回的文件与上传的逐字节比对不一致"));
    }
    println!("    下载 {} 字节，逐字节一致", downloaded.len());
    step(4, "下载回本机并比对", started);

    let started = Instant::now();
    let inside = engine
        .create_folder(key.clone(), base, INSIDE_NAME.to_string())
        .await?;
    created.inside = Some(inside);
    let report = engine
        .move_objects(key.clone(), vec![file.object], inside, ConflictPolicy::Ask)
        .await?;
    match report.items.as_slice() {
        [item] => match &item.outcome {
            MoveOutcome::Moved { route, name } if name == FILE_NAME => {
                println!("    移动路径：{route:?}，落地名：{name}");
            }
            other => return Err(Failure::internal(format!("移动结果不符合预期：{other:?}"))),
        },
        _ => return Err(Failure::internal("移动结果条目数不是 1")),
    }
    let base_entries = engine
        .list(key.clone(), base, ListOptions::default())
        .await?;
    if base_entries.iter().any(|entry| entry.name == FILE_NAME) {
        return Err(Failure::internal("移动后原位置仍有该文件"));
    }
    step(5, "建子文件夹并移入", started);

    let started = Instant::now();
    engine
        .rename(key.clone(), file.object, RENAMED_NAME.to_string())
        .await?;
    let inside_entries = engine
        .list(key.clone(), inside, ListOptions::default())
        .await?;
    let renamed = find_entry(&inside_entries, RENAMED_NAME)?;
    if inside_entries.iter().any(|entry| entry.name == FILE_NAME) {
        return Err(Failure::internal("重命名后旧名字仍在"));
    }
    created.file = Some(renamed.object);
    println!("    重命名后：{}（{} 字节）", renamed.name, renamed.size);
    step(6, "重命名", started);

    Ok(())
}

async fn cleanup(engine: &Engine, key: &DeviceKey, created: &Created) {
    let targets = [
        ("文件", created.file),
        ("子文件夹", created.inside),
        ("/lvma-spike", created.base),
    ];
    for (label, object) in targets {
        let Some(object) = object else { continue };
        match engine.delete(key.clone(), vec![object]).await {
            Ok(report) if report.remaining.is_empty() && report.failure.is_none() => {
                println!("清理：已删除 {label}（{}）", report.deleted.join(", "));
            }
            Ok(report) => {
                eprintln!(
                    "清理：{label} 未删干净：{:?} {:?}",
                    report.remaining, report.failure
                );
            }
            Err(failure) => eprintln!("清理：删除 {label} 失败：{failure}"),
        }
    }
}

fn find_entry(entries: &[Entry], name: &str) -> Result<Entry, Failure> {
    entries
        .iter()
        .find(|entry| entry.name == name)
        .cloned()
        .ok_or_else(|| Failure::internal(format!("列表里没有 {name}")))
}

fn check_copy(report: &Option<TransferReport>, expected_bytes: u64) -> Result<(), Failure> {
    let Some(report) = report else {
        return Err(Failure::internal("传输超时（60 秒）"));
    };
    if report.outcome != TransferOutcome::Completed {
        return Err(Failure::internal(format!(
            "传输结果不是 Completed：{:?}",
            report.outcome
        )));
    }
    match report.items.as_slice() {
        [item] => match &item.result {
            ItemResult::Copied { bytes } if *bytes == expected_bytes => Ok(()),
            other => Err(Failure::internal(format!(
                "传输条目结果不符合预期：{:?}",
                other
            ))),
        },
        _ => Err(Failure::internal("传输结果条目数不是 1")),
    }
}

async fn wait_finished(
    events: &mut lvma_engine::EventReceiver,
    transfer_id: u64,
) -> Option<lvma_engine::TransferReport> {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(60);
    loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        match tokio::time::timeout(remaining, events.recv()).await {
            Ok(Some(Event::TransferFinished(report))) if report.transfer_id == transfer_id => {
                return Some(report);
            }
            Ok(Some(_)) => continue,
            _ => return None,
        }
    }
}

/// 根目录快照只比较名称、类型、大小，不带句柄（句柄每次删除/新建后会变）。
fn snapshot(entries: &[Entry]) -> Vec<(String, bool, u64)> {
    let mut snapshot: Vec<_> = entries
        .iter()
        .map(|entry| (entry.name.clone(), entry.is_folder, entry.size))
        .collect();
    snapshot.sort_by(|a, b| a.0.cmp(&b.0));
    snapshot
}
