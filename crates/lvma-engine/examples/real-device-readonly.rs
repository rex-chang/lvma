//! 真机只读流程（AE14）：连接、看存储、列 `/Books`、下载一个小文件到临时目录并删掉、取诊断。
//!
//! 不写设备。运行：`cargo run -p lvma-engine --example real-device-readonly`

#![allow(clippy::print_stdout)]

use std::time::Duration;

use lvma_engine::{Engine, Event, Failure, ListOptions, ObjectRef, SessionState};

#[tokio::main]
async fn main() {
    if let Err(failure) = run().await {
        println!("失败：{failure}");
        std::process::exit(1);
    }
}

async fn run() -> Result<(), Failure> {
    let engine = Engine::new();
    let mut events = engine.subscribe();
    let devices = engine.list_devices().await?;
    println!("设备数：{}", devices.len());
    for device in &devices {
        println!(
            "  {:?} {:?} {:?}",
            device.key, device.manufacturer, device.model
        );
    }
    let wanted = std::env::var("LVMA_DEVICE_SERIAL").ok();
    let Some(device) = devices
        .iter()
        .find(|device| {
            wanted
                .as_ref()
                .is_none_or(|serial| device.key.serial.as_deref() == Some(serial.as_str()))
        })
        .cloned()
    else {
        return Err(Failure::internal("没有找到 MTP 设备"));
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
    for storage in &session.storages {
        println!(
            "存储 {} {}：可用 {:.1} GB / 总共 {:.1} GB，可写：{}",
            storage.id,
            storage.description,
            storage.free_bytes as f64 / 1e9,
            storage.total_bytes as f64 / 1e9,
            storage.is_writable
        );
    }

    let Some(boox_storage) = session
        .storages
        .iter()
        .find(|storage| storage.description.eq_ignore_ascii_case("boox"))
    else {
        println!("没有叫 boox 的存储，跳过列 /Books");
        return diagnose(&engine).await;
    };
    let storage_id = boox_storage.id;
    let root = ObjectRef::root_of(storage_id);
    let root_entries = engine
        .list(key.clone(), root, ListOptions::default())
        .await?;
    println!(
        "{} 根目录：{} 项",
        boox_storage.description,
        root_entries.len()
    );
    let Some(books) = root_entries
        .iter()
        .find(|entry| entry.name == "Books" && entry.is_folder)
    else {
        println!("没有 /Books 文件夹");
        return diagnose(&engine).await;
    };
    let started = std::time::Instant::now();
    let entries = engine
        .list(key.clone(), books.object, ListOptions::default())
        .await?;
    println!(
        "/Books：{} 项，列目录用时 {:?}",
        entries.len(),
        started.elapsed()
    );
    let smallest = entries
        .iter()
        .filter(|entry| !entry.is_folder && entry.size > 0)
        .min_by_key(|entry| entry.size)
        .cloned();
    let Some(file) = smallest else {
        println!("/Books 里没有文件");
        return diagnose(&engine).await;
    };
    println!("下载最小的一个文件：{}（{} 字节）", file.name, file.size);
    let out_dir = std::env::temp_dir().join(format!("lvma-readonly-{}", std::process::id()));
    let transfer_id = engine
        .download(
            key.clone(),
            vec![file.object],
            out_dir.clone(),
            Default::default(),
        )
        .await?;
    let finished = wait_finished(&mut events, transfer_id).await;
    match finished {
        Some(report) => println!("下载结果：{:?}，{} 项", report.outcome, report.items.len()),
        None => println!("下载超时"),
    }
    let downloaded = std::fs::read_dir(&out_dir)
        .map(|entries| {
            entries
                .flatten()
                .map(|entry| entry.path())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    for path in &downloaded {
        println!(
            "  本机文件：{}（{:?} 字节）",
            path.display(),
            std::fs::metadata(path).map(|metadata| metadata.len()).ok()
        );
    }
    let _ = std::fs::remove_dir_all(&out_dir);
    println!("临时目录已删除：{}", !out_dir.exists());
    diagnose(&engine).await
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

async fn diagnose(engine: &Engine) -> Result<(), Failure> {
    let diagnostics = engine.diagnose().await?;
    println!("诊断结论：{:?}", diagnostics.verdict);
    println!("接口占用者：{:?}", diagnostics.mtp_interface_owner);
    println!("守护进程：{:?}", diagnostics.daemon);
    println!("{}", diagnostics.to_json());
    Ok(())
}
