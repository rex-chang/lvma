//! AE4 文件夹树往返、AE6 取消、AE7 冲突、AE13 混合结果。

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use lvma_engine::{
    ConflictChoice, ConflictPolicy, Engine, Event, ItemResult, ListOptions, ObjectRef,
    TransferOptions, TransferOutcome, TransferProgress,
};

use crate::harness::{Recorder, Scenario};
use crate::support::{FakeProbe, Fixture, local_wall_clock, sha256_file, wait_for};

fn pattern_bytes(seed: usize, len: usize) -> Vec<u8> {
    (0..len)
        .map(|index| ((index * 31 + seed * 7) % 251) as u8)
        .collect()
}

fn is_finished_for(id: u64) -> impl Fn(&Event) -> bool {
    move |event| matches!(event, Event::TransferFinished(report) if report.transfer_id == id)
}

fn is_progress_for(id: u64) -> impl Fn(&Event) -> bool {
    move |event| matches!(event, Event::TransferProgress(progress) if progress.transfer_id == id)
}

/// 收进度事件，直到这个传输结束。
async fn collect_until_finished(
    events: &mut lvma_engine::EventReceiver,
    id: u64,
    timeout: Duration,
) -> (Option<lvma_engine::TransferReport>, Vec<TransferProgress>) {
    let mut progress = Vec::new();
    let deadline = Instant::now() + timeout;
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return (None, progress);
        }
        match tokio::time::timeout(remaining, events.recv()).await {
            Ok(Some(Event::TransferProgress(item))) if item.transfer_id == id => {
                progress.push(item)
            }
            Ok(Some(Event::TransferFinished(report))) if report.transfer_id == id => {
                return (Some(report), progress);
            }
            Ok(Some(_)) => continue,
            _ => return (None, progress),
        }
    }
}

pub async fn ae4(run_dir: &Path) -> Scenario {
    let mut rec = Recorder::new("AE4", "文件夹树上传再下载");
    let mut fixture = Fixture::new(run_dir, "ae4", "ae4-serial");
    let local_tree = run_dir.join("data/ae4/local-tree");
    let mut local_files: Vec<(String, String, PathBuf)> = Vec::new();
    for index in 0..20usize {
        let sub = match index % 3 {
            0 => "",
            1 => "docs",
            _ => "docs/sub",
        };
        let dir = if sub.is_empty() {
            local_tree.clone()
        } else {
            local_tree.join(sub)
        };
        let _ = std::fs::create_dir_all(&dir);
        let name = format!("file-{index:02}.bin");
        let path = dir.join(&name);
        let _ = std::fs::write(&path, pattern_bytes(index, 4096 + index * 100));
        local_files.push((sub.to_string(), name, path));
    }
    let total_bytes: u64 = local_files
        .iter()
        .filter_map(|(_, _, path)| std::fs::metadata(path).ok().map(|metadata| metadata.len()))
        .sum();
    let engine = Engine::with_probe(FakeProbe::quiet());
    let key = fixture.register();
    let _ = engine.rescan_devices().await;
    let session = match engine.connect(key.clone()).await {
        Ok(session) => session,
        Err(failure) => {
            rec.check_true("4.0", "连接成功", false, failure.to_string());
            return rec.finish();
        }
    };
    let root = ObjectRef::root_of(session.storages[0].id);
    let mut events = engine.subscribe();
    let id = match engine
        .upload(
            key.clone(),
            vec![local_tree.clone()],
            root,
            TransferOptions::default(),
        )
        .await
    {
        Ok(id) => id,
        Err(failure) => {
            rec.check_true("4.0", "开始上传", false, failure.to_string());
            return rec.finish();
        }
    };
    let (report, progress) = collect_until_finished(&mut events, id, Duration::from_secs(30)).await;
    let Some(report) = report else {
        rec.check_true("4.0", "上传结束", false, "超时没有收到 TransferFinished");
        return rec.finish();
    };
    rec.check_eq(
        "4.1",
        "上传结果",
        TransferOutcome::Completed,
        report.outcome,
    );
    rec.check_eq("4.2", "上传项数", 20, report.items.len());
    let mut same_hash = true;
    for (sub, name, path) in &local_files {
        let remote = fixture.internal().join("local-tree").join(sub).join(name);
        if sha256_file(path) != sha256_file(&remote) {
            same_hash = false;
        }
    }
    rec.check_true(
        "4.3",
        "设备上 20 个文件与本机逐个 SHA-256 一致",
        same_hash,
        "20 个文件",
    );
    let monotonic = progress
        .windows(2)
        .all(|pair| pair[0].total_bytes <= pair[1].total_bytes);
    let grand_total_ok = progress
        .iter()
        .all(|item| item.grand_total_bytes == total_bytes && item.file_count == 20);
    let last_total = progress
        .last()
        .map(|item| item.total_bytes)
        .unwrap_or_default();
    rec.check_true(
        "4.4",
        "进度单调不回退，总数和文件数正确",
        monotonic && grand_total_ok && last_total == total_bytes,
        format!(
            "{} 个进度事件，最后 {} / {}",
            progress.len(),
            last_total,
            total_bytes
        ),
    );

    // 修改时间：取 docs/file-01.bin
    let docs = engine
        .list(key.clone(), root, ListOptions::default())
        .await
        .unwrap_or_default()
        .into_iter()
        .find(|entry| entry.name == "local-tree")
        .map(|entry| entry.object);
    let local_time = local_files
        .iter()
        .find(|(_, name, _)| name == "file-01.bin")
        .and_then(|(_, _, path)| {
            std::fs::metadata(path)
                .ok()
                .and_then(|metadata| metadata.modified().ok())
        })
        .map(local_wall_clock);
    let remote_time = match docs {
        Some(folder) => {
            let entries = engine
                .list(key.clone(), folder, ListOptions::default())
                .await
                .unwrap_or_default();
            let docs_obj = entries
                .into_iter()
                .find(|entry| entry.name == "docs")
                .map(|entry| entry.object);
            match docs_obj {
                Some(docs_obj) => {
                    let entries = engine
                        .list(key.clone(), docs_obj, ListOptions::default())
                        .await
                        .unwrap_or_default();
                    entries
                        .into_iter()
                        .find(|entry| entry.name == "file-01.bin")
                        .and_then(|entry| entry.modified)
                        .map(|time| {
                            (
                                time.year,
                                time.month,
                                time.day,
                                time.hour,
                                time.minute,
                                time.second,
                                time.offset_minutes,
                            )
                        })
                }
                None => None,
            }
        }
        None => None,
    };
    let time_ok = match (local_time, remote_time) {
        (
            Some((year, month, day, hour, minute, second)),
            Some((ry, rm, rd, rh, rmin, rs, offset)),
        ) => {
            (year, month, day, hour, minute, second) == (ry, rm, rd, rh, rmin, rs)
                && offset.is_none()
        }
        _ => false,
    };
    rec.check_true(
        "4.5",
        "上传后设备上的修改时间与本机文件的墙上时间一致",
        time_ok,
        format!("本机 {local_time:?}，设备 {remote_time:?}"),
    );

    // 下载回另一个本机目录
    let out_dir = run_dir.join("data/ae4/downloaded");
    let tree_object = engine
        .list(key.clone(), root, ListOptions::default())
        .await
        .unwrap_or_default()
        .into_iter()
        .find(|entry| entry.name == "local-tree")
        .map(|entry| entry.object);
    let Some(tree_object) = tree_object else {
        rec.check_true("4.6", "找到设备上的文件夹", false, "没有 local-tree");
        return rec.finish();
    };
    let download_id = match engine
        .download(
            key.clone(),
            vec![tree_object],
            out_dir.clone(),
            TransferOptions::default(),
        )
        .await
    {
        Ok(id) => id,
        Err(failure) => {
            rec.check_true("4.6", "开始下载", false, failure.to_string());
            return rec.finish();
        }
    };
    let (download_report, _) =
        collect_until_finished(&mut events, download_id, Duration::from_secs(30)).await;
    let Some(download_report) = download_report else {
        rec.check_true("4.6", "下载结束", false, "超时");
        return rec.finish();
    };
    rec.check_eq(
        "4.6",
        "下载结果",
        TransferOutcome::Completed,
        download_report.outcome,
    );
    let mut round_trip_ok = true;
    for (sub, name, path) in &local_files {
        let back = out_dir.join("local-tree").join(sub).join(name);
        if !back.is_file() || sha256_file(&back) != sha256_file(path) {
            round_trip_ok = false;
        }
    }
    rec.check_true(
        "4.7",
        "下载回来后目录结构和 20 个文件内容都一致",
        round_trip_ok,
        "20 个文件",
    );
    rec.finish()
}

pub async fn ae6(run_dir: &Path) -> Scenario {
    let mut rec = Recorder::new("AE6", "两个方向的中途取消都不留残片");
    let mut fixture = Fixture::new(run_dir, "ae6", "ae6-serial");
    let big = pattern_bytes(1, 4 * 1024 * 1024);
    let _ = std::fs::write(fixture.internal().join("big.bin"), &big);
    let local_dir = run_dir.join("data/ae6");
    let _ = std::fs::create_dir_all(&local_dir);
    let local_big = local_dir.join("big2.bin");
    let _ = std::fs::write(&local_big, &big);
    let engine = Engine::with_probe(FakeProbe::quiet());
    let key = fixture.register();
    let _ = engine.rescan_devices().await;
    let session = match engine.connect(key.clone()).await {
        Ok(session) => session,
        Err(failure) => {
            rec.check_true("6.0", "连接成功", false, failure.to_string());
            return rec.finish();
        }
    };
    let root = ObjectRef::root_of(session.storages[0].id);
    let big_object = engine
        .list(key.clone(), root, ListOptions::default())
        .await
        .unwrap_or_default()
        .into_iter()
        .find(|entry| entry.name == "big.bin")
        .map(|entry| entry.object);
    let Some(big_object) = big_object else {
        rec.check_true("6.0", "找到 big.bin", false, "没有");
        return rec.finish();
    };
    engine.set_test_chunk_delay_ms(20);
    let mut events = engine.subscribe();

    // 下载中途取消
    let out_dir = run_dir.join("data/ae6/download");
    let id = match engine
        .download(
            key.clone(),
            vec![big_object],
            out_dir.clone(),
            TransferOptions::default(),
        )
        .await
    {
        Ok(id) => id,
        Err(failure) => {
            rec.check_true("6.1", "开始下载", false, failure.to_string());
            return rec.finish();
        }
    };
    let _ = wait_for(&mut events, Duration::from_secs(5), is_progress_for(id)).await;
    let cancelled_at = Instant::now();
    let _ = engine.cancel(id).await;
    let finished = wait_for(&mut events, Duration::from_secs(5), is_finished_for(id)).await;
    let elapsed = cancelled_at.elapsed();
    let outcome = finished.as_ref().and_then(|event| match event {
        Event::TransferFinished(report) => Some(report.outcome),
        _ => None,
    });
    rec.check_true(
        "6.1",
        "下载取消后 2 秒内结束",
        elapsed <= Duration::from_secs(2),
        format!("{elapsed:?}"),
    );
    rec.check_eq(
        "6.2",
        "下载取消的结果",
        Some(TransferOutcome::Cancelled),
        outcome,
    );
    let leftovers: Vec<String> = std::fs::read_dir(&out_dir)
        .map(|entries| {
            entries
                .flatten()
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    rec.check_true(
        "6.3",
        "下载取消后本机目录里没有文件，也没有 .lvma-part",
        leftovers.is_empty(),
        format!("{leftovers:?}"),
    );

    // 上传中途取消
    let id = match engine
        .upload(
            key.clone(),
            vec![local_big],
            root,
            TransferOptions::default(),
        )
        .await
    {
        Ok(id) => id,
        Err(failure) => {
            rec.check_true("6.4", "开始上传", false, failure.to_string());
            return rec.finish();
        }
    };
    let _ = wait_for(&mut events, Duration::from_secs(5), is_progress_for(id)).await;
    let cancelled_at = Instant::now();
    let _ = engine.cancel(id).await;
    let finished = wait_for(&mut events, Duration::from_secs(5), is_finished_for(id)).await;
    let elapsed = cancelled_at.elapsed();
    let outcome = finished.as_ref().and_then(|event| match event {
        Event::TransferFinished(report) => Some(report.outcome),
        _ => None,
    });
    rec.check_true(
        "6.4",
        "上传取消后 2 秒内结束",
        elapsed <= Duration::from_secs(2),
        format!("{elapsed:?}"),
    );
    rec.check_eq(
        "6.5",
        "上传取消的结果",
        Some(TransferOutcome::Cancelled),
        outcome,
    );
    let device_leftovers: Vec<String> = std::fs::read_dir(fixture.internal())
        .map(|entries| {
            entries
                .flatten()
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    let has_big2 = device_leftovers
        .iter()
        .any(|name| name.starts_with("big2.bin"));
    rec.check_true(
        "6.6",
        "上传取消后设备上没有 big2.bin 的残片",
        !has_big2,
        format!("{device_leftovers:?}"),
    );
    engine.set_test_chunk_delay_ms(0);
    rec.finish()
}

pub async fn ae7(run_dir: &Path) -> Scenario {
    let mut rec = Recorder::new("AE7", "同名冲突的四种处理");
    let mut fixture = Fixture::new(run_dir, "ae7", "ae7-serial");
    let _ = std::fs::write(fixture.internal().join("dup.txt"), b"old");
    let _ = std::fs::write(fixture.internal().join("a.txt"), b"old-a");
    let _ = std::fs::write(fixture.internal().join("b.txt"), b"old-b");
    let local_dir = run_dir.join("data/ae7/local");
    let _ = std::fs::create_dir_all(&local_dir);
    let _ = std::fs::write(local_dir.join("dup.txt"), b"new");
    let _ = std::fs::write(local_dir.join("a.txt"), b"new-a");
    let _ = std::fs::write(local_dir.join("b.txt"), b"new-b");
    let engine = Engine::with_probe(FakeProbe::quiet());
    let key = fixture.register();
    let _ = engine.rescan_devices().await;
    let session = match engine.connect(key.clone()).await {
        Ok(session) => session,
        Err(failure) => {
            rec.check_true("7.0", "连接成功", false, failure.to_string());
            return rec.finish();
        }
    };
    let root = ObjectRef::root_of(session.storages[0].id);
    let mut events = engine.subscribe();
    let read =
        |name: &str| std::fs::read_to_string(fixture.internal().join(name)).unwrap_or_default();

    // 跳过
    let mut options = TransferOptions::default();
    options.conflict = ConflictPolicy::Skip;
    let id = engine
        .upload(key.clone(), vec![local_dir.join("dup.txt")], root, options)
        .await
        .unwrap_or(0);
    let (report, _) = collect_until_finished(&mut events, id, Duration::from_secs(10)).await;
    let skipped = report
        .as_ref()
        .and_then(|report| report.items.first().cloned());
    rec.check_true(
        "7.1",
        "跳过：设备上的旧内容不变，报告是 Skipped",
        read("dup.txt") == "old"
            && matches!(
                skipped.as_ref().map(|item| &item.result),
                Some(ItemResult::Skipped { .. })
            ),
        format!("{skipped:?}"),
    );

    // 覆盖
    let mut options = TransferOptions::default();
    options.conflict = ConflictPolicy::Overwrite;
    let id = engine
        .upload(key.clone(), vec![local_dir.join("dup.txt")], root, options)
        .await
        .unwrap_or(0);
    let _ = collect_until_finished(&mut events, id, Duration::from_secs(10)).await;
    rec.check_true(
        "7.2",
        "覆盖：设备上的内容换成新的",
        read("dup.txt") == "new",
        format!("{:?}", read("dup.txt")),
    );

    // 保留两者
    let _ = std::fs::write(fixture.internal().join("dup.txt"), b"old");
    let mut options = TransferOptions::default();
    options.conflict = ConflictPolicy::KeepBoth;
    let id = engine
        .upload(key.clone(), vec![local_dir.join("dup.txt")], root, options)
        .await
        .unwrap_or(0);
    let _ = collect_until_finished(&mut events, id, Duration::from_secs(10)).await;
    rec.check_true(
        "7.3",
        "保留两者：旧的不动，新的叫 dup (2).txt",
        read("dup.txt") == "old" && read("dup (2).txt") == "new",
        format!(
            "dup.txt={:?} dup (2).txt={:?}",
            read("dup.txt"),
            read("dup (2).txt")
        ),
    );

    // 先问我：第一个问，回答覆盖并本次全部应用，第二个不再问
    let options = TransferOptions::default();
    let id = engine
        .upload(
            key.clone(),
            vec![local_dir.join("a.txt"), local_dir.join("b.txt")],
            root,
            options,
        )
        .await
        .unwrap_or(0);
    let raised = wait_for(&mut events, Duration::from_secs(5), |event| {
        matches!(event, Event::ConflictRaised { .. })
    })
    .await;
    let request_id = match raised {
        Some(Event::ConflictRaised { request_id, .. }) => Some(request_id),
        _ => None,
    };
    let resolved = match request_id {
        Some(request_id) => {
            engine
                .resolve_conflict(request_id, ConflictChoice::Overwrite, true)
                .await
        }
        None => Err(lvma_engine::Failure::internal("没有收到 ConflictRaised")),
    };
    let (report, _) = collect_until_finished(&mut events, id, Duration::from_secs(10)).await;
    rec.check_true(
        "7.4",
        "先问我：收到询问并回答成功",
        resolved.is_ok(),
        format!("{resolved:?}"),
    );
    rec.check_true(
        "7.5",
        "本次全部应用：两个都被覆盖，结果是 Completed",
        read("a.txt") == "new-a"
            && read("b.txt") == "new-b"
            && report.as_ref().map(|report| report.outcome) == Some(TransferOutcome::Completed),
        format!(
            "a={:?} b={:?} outcome={:?}",
            read("a.txt"),
            read("b.txt"),
            report.as_ref().map(|r| r.outcome)
        ),
    );
    // 不应该再有第二个询问
    let mut extra_conflict = false;
    while let Ok(Some(event)) =
        tokio::time::timeout(Duration::from_millis(300), events.recv()).await
    {
        if matches!(event, Event::ConflictRaised { .. }) {
            extra_conflict = true;
        }
    }
    rec.check_true(
        "7.6",
        "本次全部应用之后没有第二个询问",
        !extra_conflict,
        "ok",
    );
    rec.finish()
}

pub async fn ae13(run_dir: &Path) -> Scenario {
    let mut rec = Recorder::new("AE13", "混合结果的传输报告");
    let mut fixture = Fixture::new(run_dir, "ae13", "ae13-serial");
    let _ = std::fs::write(fixture.internal().join("skip.txt"), b"old");
    let local_dir = run_dir.join("data/ae13/local");
    let _ = std::fs::create_dir_all(&local_dir);
    let _ = std::fs::write(local_dir.join("ok.txt"), b"ok content");
    let _ = std::fs::write(local_dir.join("skip.txt"), b"new");
    let unreadable = local_dir.join("nope.bin");
    let _ = std::fs::write(&unreadable, b"cannot read");
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(&unreadable, std::fs::Permissions::from_mode(0o000));
    let engine = Engine::with_probe(FakeProbe::quiet());
    let key = fixture.register();
    let _ = engine.rescan_devices().await;
    let session = match engine.connect(key.clone()).await {
        Ok(session) => session,
        Err(failure) => {
            rec.check_true("13.0", "连接成功", false, failure.to_string());
            return rec.finish();
        }
    };
    let root = ObjectRef::root_of(session.storages[0].id);
    let mut events = engine.subscribe();
    let mut options = TransferOptions::default();
    options.conflict = ConflictPolicy::Skip;
    let files = vec![
        local_dir.join("ok.txt"),
        local_dir.join("skip.txt"),
        unreadable.clone(),
    ];
    let id = engine
        .upload(key.clone(), files, root, options)
        .await
        .unwrap_or(0);
    let (report, _) = collect_until_finished(&mut events, id, Duration::from_secs(10)).await;
    let _ = std::fs::set_permissions(&unreadable, std::fs::Permissions::from_mode(0o644));
    match report {
        Some(report) => {
            rec.check_eq(
                "13.1",
                "整体结果是 Failed（有失败项）",
                TransferOutcome::Failed,
                report.outcome,
            );
            let by_name = |name: &str| {
                report
                    .items
                    .iter()
                    .find(|item| item.name == name)
                    .map(|item| item.result.clone())
            };
            rec.check_true(
                "13.2",
                "成功的项标为 Copied 并带字节数",
                matches!(by_name("ok.txt"), Some(ItemResult::Copied { bytes }) if bytes == 10),
                format!("{:?}", by_name("ok.txt")),
            );
            rec.check_true(
                "13.3",
                "冲突的项标为 Skipped",
                matches!(by_name("skip.txt"), Some(ItemResult::Skipped { .. })),
                format!("{:?}", by_name("skip.txt")),
            );
            rec.check_true("13.4", "读不了的项标为 Failed(LocalIo)", matches!(by_name("nope.bin"), Some(ItemResult::Failed(failure)) if failure.kind == lvma_engine::FailureKind::LocalIo), format!("{:?}", by_name("nope.bin")));
        }
        None => rec.check_true("13.1", "收到传输报告", false, "超时"),
    }
    rec.finish()
}
