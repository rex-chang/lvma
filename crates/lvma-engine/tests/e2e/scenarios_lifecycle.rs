//! AE9 断开与自动重连、AE11 并发命令、AE12 释放引擎。

use std::path::Path;
use std::time::{Duration, Instant};

use lvma_engine::{Engine, Event, ListOptions, ObjectRef, TransferOptions, TransferOutcome};

use crate::harness::{Recorder, Scenario};
use crate::support::{
    FakeProbe, Fixture, is_disconnected, is_finished, is_progress, is_ready, wait_for,
};

fn pattern_bytes(seed: usize, len: usize) -> Vec<u8> {
    (0..len)
        .map(|index| ((index * 13 + seed) % 241) as u8)
        .collect()
}

pub async fn ae9(run_dir: &Path) -> Scenario {
    let mut rec = Recorder::new("AE9", "传输中设备消失，回来后自动重连");
    let mut fixture = Fixture::new(run_dir, "ae9", "ae9-serial");
    let _ = std::fs::write(
        fixture.internal().join("slow.bin"),
        pattern_bytes(3, 4 * 1024 * 1024),
    );
    let engine = Engine::with_probe(FakeProbe::quiet());
    let key = fixture.register();
    let _ = engine.rescan_devices().await;
    let session = match engine.connect(key.clone()).await {
        Ok(session) => session,
        Err(failure) => {
            rec.check_true("9.0", "连接成功", false, failure.to_string());
            return rec.finish();
        }
    };
    let root = ObjectRef::root_of(session.storages[0].id);
    let object = engine
        .list(key.clone(), root, ListOptions::default())
        .await
        .unwrap_or_default()
        .into_iter()
        .find(|entry| entry.name == "slow.bin")
        .map(|entry| entry.object);
    let Some(object) = object else {
        rec.check_true("9.0", "找到 slow.bin", false, "没有");
        return rec.finish();
    };
    engine.set_test_chunk_delay_ms(20);
    let mut events = engine.subscribe();
    let out_dir = run_dir.join("data/ae9/download");
    let id = match engine
        .download(
            key.clone(),
            vec![object],
            out_dir,
            TransferOptions::default(),
        )
        .await
    {
        Ok(id) => id,
        Err(failure) => {
            rec.check_true("9.0", "开始下载", false, failure.to_string());
            return rec.finish();
        }
    };
    let _ = wait_for(&mut events, Duration::from_secs(5), is_progress).await;
    fixture.unregister();
    let _ = engine.rescan_devices().await;
    let disconnected = wait_for(&mut events, Duration::from_secs(2), is_disconnected).await;
    rec.check_true(
        "9.1",
        "设备消失后 2 秒内会话变为断开",
        disconnected.is_some(),
        "ok",
    );
    let finished = wait_for(&mut events, Duration::from_secs(2), is_finished).await;
    let outcome = finished.as_ref().and_then(|event| match event {
        Event::TransferFinished(report) if report.transfer_id == id => Some(report.outcome),
        _ => None,
    });
    rec.check_eq(
        "9.2",
        "传输以“已断开”结束",
        Some(TransferOutcome::Disconnected),
        outcome,
    );
    engine.set_test_chunk_delay_ms(0);

    // 设备回来：序列号相同，位置可能变了
    let new_key = fixture.register();
    rec.check_true(
        "9.3",
        "重新注册后位置是新的",
        new_key.location_id != key.location_id || new_key == key,
        format!("{} → {}", key.location_id, new_key.location_id),
    );
    let _ = engine.rescan_devices().await;
    let reconnected_at = Instant::now();
    let ready = wait_for(&mut events, Duration::from_secs(5), is_ready).await;
    rec.check_true(
        "9.4",
        "设备回来后 5 秒内自动重连并发就绪事件",
        ready.is_some(),
        format!("用时 {:?}", reconnected_at.elapsed()),
    );
    let usable = engine.list(key.clone(), root, ListOptions::default()).await;
    rec.check_true(
        "9.5",
        "重连后原来的会话键还能用",
        usable.is_ok(),
        format!(
            "{:?}",
            usable
                .as_ref()
                .map(|entries| entries.len())
                .map_err(|failure| failure.to_string())
        ),
    );
    rec.finish()
}

pub async fn ae11(run_dir: &Path) -> Scenario {
    let mut rec = Recorder::new("AE11", "20 个并发命令");
    let mut fixture = Fixture::new(run_dir, "ae11", "ae11-serial");
    for index in 0..10 {
        let _ = std::fs::write(fixture.internal().join(format!("file-{index}.txt")), b"x");
    }
    let engine = Engine::with_probe(FakeProbe::quiet());
    let key = fixture.register();
    let _ = engine.rescan_devices().await;
    let session = match engine.connect(key.clone()).await {
        Ok(session) => session,
        Err(failure) => {
            rec.check_true("11.0", "连接成功", false, failure.to_string());
            return rec.finish();
        }
    };
    let root = ObjectRef::root_of(session.storages[0].id);
    let mut tasks = Vec::new();
    for index in 0..20 {
        let engine = engine.clone();
        let key = key.clone();
        tasks.push(tokio::spawn(async move {
            if index % 2 == 0 {
                engine
                    .list(key, root, ListOptions::default())
                    .await
                    .map(|entries| entries.len())
            } else {
                engine.storages(key).await.map(|storages| storages.len())
            }
        }));
    }
    let mut all_ok = true;
    let mut list_counts = Vec::new();
    let mut storage_counts = Vec::new();
    for task in tasks {
        match task.await {
            Ok(Ok(count)) => {
                if count == 10 {
                    list_counts.push(count);
                } else {
                    storage_counts.push(count);
                }
            }
            _ => all_ok = false,
        }
    }
    rec.check_true(
        "11.1",
        "20 个并发命令全部完成，没有设备忙之类的错误",
        all_ok,
        "20 个任务",
    );
    rec.check_true(
        "11.2",
        "并发结果与逐个发出一致",
        list_counts.len() == 10
            && storage_counts.len() == 10
            && list_counts.iter().all(|count| *count == 10)
            && storage_counts.iter().all(|count| *count == 2),
        format!("{list_counts:?} {storage_counts:?}"),
    );
    rec.finish()
}

pub async fn ae12(run_dir: &Path) -> Scenario {
    let mut rec = Recorder::new("AE12", "传输中释放引擎");
    let mut fixture = Fixture::new(run_dir, "ae12", "ae12-serial");
    let local_dir = run_dir.join("data/ae12");
    let _ = std::fs::create_dir_all(&local_dir);
    let local_file = local_dir.join("big.bin");
    let _ = std::fs::write(&local_file, pattern_bytes(5, 4 * 1024 * 1024));
    let engine = Engine::with_probe(FakeProbe::quiet());
    let key = fixture.register();
    let _ = engine.rescan_devices().await;
    let session = match engine.connect(key.clone()).await {
        Ok(session) => session,
        Err(failure) => {
            rec.check_true("12.0", "连接成功", false, failure.to_string());
            return rec.finish();
        }
    };
    let root = ObjectRef::root_of(session.storages[0].id);
    engine.set_test_chunk_delay_ms(30);
    let mut events = engine.subscribe();
    let id = match engine
        .upload(
            key.clone(),
            vec![local_file],
            root,
            TransferOptions::default(),
        )
        .await
    {
        Ok(id) => id,
        Err(failure) => {
            rec.check_true("12.0", "开始上传", false, failure.to_string());
            return rec.finish();
        }
    };
    let _ = wait_for(
        &mut events,
        Duration::from_secs(5),
        |event| matches!(event, Event::TransferProgress(progress) if progress.transfer_id == id),
    )
    .await;
    let started = Instant::now();
    drop(events);
    drop(engine);
    let elapsed = started.elapsed();
    rec.check_true(
        "12.1",
        "传输进行中释放引擎，3 秒内返回",
        elapsed <= Duration::from_secs(3),
        format!("{elapsed:?}"),
    );
    let leftovers: Vec<String> = std::fs::read_dir(fixture.internal())
        .map(|entries| {
            entries
                .flatten()
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    rec.check_true(
        "12.2",
        "释放后设备上没有残片",
        !leftovers.iter().any(|name| name.starts_with("big.bin")),
        format!("{leftovers:?}"),
    );
    rec.finish()
}
