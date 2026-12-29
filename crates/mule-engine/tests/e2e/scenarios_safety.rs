//! 覆盖安全、自包含目标、符号链接环、冲突等待取消的回归场景。

use std::path::Path;
use std::time::Duration;

use mule_engine::{
    ConflictPolicy, Engine, Event, FailureKind, ItemResult, ListOptions, MoveOutcome, ObjectRef,
    TransferOptions, TransferOutcome,
};

use crate::harness::{Recorder, Scenario};
use crate::support::{FakeProbe, Fixture, wait_for};

fn is_finished_for(id: u64) -> impl Fn(&Event) -> bool {
    move |event| matches!(event, Event::TransferFinished(report) if report.transfer_id == id)
}

fn is_progress_for(id: u64) -> impl Fn(&Event) -> bool {
    move |event| matches!(event, Event::TransferProgress(progress) if progress.transfer_id == id)
}

fn is_conflict_raised() -> impl Fn(&Event) -> bool {
    move |event| matches!(event, Event::ConflictRaised { .. })
}

fn has_backup_entry(dir: &Path) -> bool {
    std::fs::read_dir(dir)
        .map(|entries| {
            entries.flatten().any(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with(".mule-backup-")
            })
        })
        .unwrap_or(false)
}

fn big_pattern(seed: usize, len: usize) -> Vec<u8> {
    (0..len)
        .map(|index| ((index * 17 + seed * 13) % 251) as u8)
        .collect()
}

pub async fn safety(run_dir: &Path) -> Scenario {
    let mut rec = Recorder::new("SAFETY", "覆盖安全与边界回归");
    let mut fixture = Fixture::new(run_dir, "safety", "safety-serial");
    let engine = Engine::with_probe(FakeProbe::quiet());
    let key = fixture.register();
    let _ = engine.rescan_devices().await;
    let session = match engine.connect(key.clone()).await {
        Ok(session) => session,
        Err(failure) => {
            rec.check_true("S0", "连接成功", false, failure.to_string());
            return rec.finish();
        }
    };
    let root0 = ObjectRef::root_of(session.storages[0].id);
    let root1 = ObjectRef::root_of(session.storages[1].id);
    let local_dir = run_dir.join("data/safety/local");
    let _ = std::fs::create_dir_all(&local_dir);
    let mut events = engine.subscribe();

    // S1: 上传覆盖中途取消：旧目标必须保留，备份不残留
    let _ = std::fs::write(fixture.internal().join("over.txt"), b"old-device");
    let local_over = local_dir.join("over.txt");
    let _ = std::fs::write(&local_over, big_pattern(1, 4 * 1024 * 1024));
    let mut options = TransferOptions::default();
    options.conflict = ConflictPolicy::Overwrite;
    engine.set_test_chunk_delay_ms(10);
    let id = engine
        .upload(key.clone(), vec![local_over.clone()], root0, options)
        .await
        .unwrap_or(0);
    let _ = wait_for(&mut events, Duration::from_secs(5), is_progress_for(id)).await;
    let _ = engine.cancel(id).await;
    let finished = wait_for(&mut events, Duration::from_secs(5), is_finished_for(id)).await;
    engine.set_test_chunk_delay_ms(0);
    let outcome = finished.as_ref().and_then(|event| match event {
        Event::TransferFinished(report) => Some(report.outcome),
        _ => None,
    });
    let old_preserved = std::fs::read(fixture.internal().join("over.txt")).unwrap_or_default();
    rec.check_eq(
        "S1.1",
        "上传覆盖取消的结果",
        Some(TransferOutcome::Cancelled),
        outcome,
    );
    rec.check_true(
        "S1.2",
        "上传覆盖失败/取消后设备上的旧文件仍在",
        old_preserved == b"old-device",
        format!("{:?}", String::from_utf8_lossy(&old_preserved)),
    );
    rec.check_true(
        "S1.3",
        "上传覆盖取消后没有 .mule-backup-* 残留",
        !has_backup_entry(fixture.internal()),
        "发现备份残留",
    );

    // S2: 下载覆盖中途取消：本机旧目标必须保留
    let device_big = fixture.internal().join("down.bin");
    let _ = std::fs::write(&device_big, big_pattern(2, 4 * 1024 * 1024));
    let entries = engine
        .list(key.clone(), root0, ListOptions::default())
        .await
        .unwrap_or_default();
    let down_object = entries
        .iter()
        .find(|entry| entry.name == "down.bin")
        .map(|entry| entry.object);
    if let Some(object) = down_object {
        let out_dir = local_dir.join("download");
        let _ = std::fs::create_dir_all(&out_dir);
        let _ = std::fs::write(out_dir.join("down.bin"), b"old-local");
        let mut options = TransferOptions::default();
        options.conflict = ConflictPolicy::Overwrite;
        engine.set_test_chunk_delay_ms(10);
        let id = engine
            .download(key.clone(), vec![object], out_dir.clone(), options)
            .await
            .unwrap_or(0);
        let _ = wait_for(&mut events, Duration::from_secs(5), is_progress_for(id)).await;
        let _ = engine.cancel(id).await;
        let finished = wait_for(&mut events, Duration::from_secs(5), is_finished_for(id)).await;
        engine.set_test_chunk_delay_ms(0);
        let outcome = finished.as_ref().and_then(|event| match event {
            Event::TransferFinished(report) => Some(report.outcome),
            _ => None,
        });
        let old_local = std::fs::read(out_dir.join("down.bin")).unwrap_or_default();
        let leftovers: Vec<String> = std::fs::read_dir(&out_dir)
            .map(|list| {
                list.flatten()
                    .map(|entry| entry.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        rec.check_eq(
            "S2.1",
            "下载覆盖取消的结果",
            Some(TransferOutcome::Cancelled),
            outcome,
        );
        rec.check_true(
            "S2.2",
            "下载覆盖取消后本机旧文件仍在",
            old_local == b"old-local",
            format!("{:?}", String::from_utf8_lossy(&old_local)),
        );
        rec.check_true(
            "S2.3",
            "下载覆盖取消后目录只剩旧文件（无 .mule-part）",
            leftovers == vec!["down.bin".to_string()],
            format!("{leftovers:?}"),
        );
    } else {
        rec.check_true("S2.0", "找到 down.bin", false, "没有");
    }

    // S3: 移动到源所在文件夹 + 覆盖：不能把源自己删掉
    let _ = std::fs::write(fixture.internal().join("self.txt"), b"self");
    let entries = engine
        .list(key.clone(), root0, ListOptions::default())
        .await
        .unwrap_or_default();
    if let Some(object) = entries
        .iter()
        .find(|entry| entry.name == "self.txt")
        .map(|entry| entry.object)
    {
        let report = engine
            .move_objects(key.clone(), vec![object], root0, ConflictPolicy::Overwrite)
            .await;
        let outcome = report
            .ok()
            .and_then(|report| report.items.first().cloned())
            .map(|item| item.outcome);
        let still_here = std::fs::read(fixture.internal().join("self.txt")).unwrap_or_default();
        rec.check_true(
            "S3.1",
            "移动到所在文件夹被拒绝（源仍在且内容不变）",
            matches!(outcome, Some(MoveOutcome::Failed(_))) && still_here == b"self",
            format!(
                "{outcome:?}, content={:?}",
                String::from_utf8_lossy(&still_here)
            ),
        );
    }

    // S4: 复制文件夹到自身子目录：必须拒绝
    let _ = std::fs::create_dir_all(fixture.internal().join("dirA/sub"));
    let _ = std::fs::write(fixture.internal().join("dirA/sub/file.txt"), b"x");
    let entries = engine
        .list(key.clone(), root0, ListOptions::default())
        .await
        .unwrap_or_default();
    let dir_a = entries
        .iter()
        .find(|entry| entry.name == "dirA")
        .map(|entry| entry.object);
    if let Some(dir_a) = dir_a {
        let children = engine
            .list(key.clone(), dir_a, ListOptions::default())
            .await
            .unwrap_or_default();
        if let Some(sub) = children
            .iter()
            .find(|entry| entry.name == "sub")
            .map(|entry| entry.object)
        {
            let report = engine
                .copy_objects(key.clone(), vec![dir_a], sub, ConflictPolicy::Overwrite)
                .await;
            let failed = report
                .ok()
                .and_then(|report| report.items.first().cloned())
                .map(|item| {
                    matches!(
                        &item.outcome,
                        mule_engine::CopyOutcome::Failed(failure)
                            if failure.kind == FailureKind::InvalidName
                    )
                })
                .unwrap_or(false);
            let no_nested = !fixture.internal().join("dirA/sub/dirA").exists();
            rec.check_true(
                "S4.1",
                "复制文件夹到自身子目录被拒绝且无嵌套",
                failed && no_nested,
                format!("{failed}"),
            );
        }
    }

    // S5: 保留两者移动失败后，源名字还原
    let _ = std::fs::write(fixture.internal().join("src.txt"), b"src");
    let _ = std::fs::write(fixture.card().join("src.txt"), b"old-card");
    let entries = engine
        .list(key.clone(), root0, ListOptions::default())
        .await
        .unwrap_or_default();
    if let Some(object) = entries
        .iter()
        .find(|entry| entry.name == "src.txt")
        .map(|entry| entry.object)
    {
        // 跳过设备端移动 → 设备复制成功后注入删源失败
        engine.set_test_place_faults(true, false, true);
        let report = engine
            .move_objects(key.clone(), vec![object], root1, ConflictPolicy::KeepBoth)
            .await;
        engine.set_test_place_faults(false, false, false);
        let failed = report
            .ok()
            .and_then(|report| report.items.first().cloned())
            .map(|item| matches!(item.outcome, MoveOutcome::Failed(_)))
            .unwrap_or(false);
        let source_original = fixture.internal().join("src.txt").is_file();
        let source_renamed_leftover = fixture.internal().join("src (2).txt").exists();
        rec.check_true(
            "S5.1",
            "保留两者移动失败后源文件保持原名",
            failed && source_original && !source_renamed_leftover,
            format!(
                "{failed} original={source_original} renamed_leftover={source_renamed_leftover}"
            ),
        );
    }

    // S6: 上传含符号链接环的目录：明确失败、不挂起
    let loop_dir = local_dir.join("loop");
    let _ = std::fs::create_dir_all(&loop_dir);
    let _ = std::fs::write(loop_dir.join("a.txt"), b"a");
    let _ = std::os::unix::fs::symlink("..", loop_dir.join("back"));
    let mut options = TransferOptions::default();
    options.conflict = ConflictPolicy::Skip;
    let upload = tokio::time::timeout(
        Duration::from_secs(5),
        engine.upload(key.clone(), vec![loop_dir], root0, options),
    )
    .await;
    let finished = match upload {
        Ok(Ok(id)) => wait_for(&mut events, Duration::from_secs(5), is_finished_for(id)).await,
        _ => None,
    };
    let cycle_refused = finished
        .as_ref()
        .and_then(|event| match event {
            Event::TransferFinished(report) => {
                if report.outcome == TransferOutcome::Failed {
                    report.items.iter().find_map(|item| match &item.result {
                        ItemResult::Failed(failure)
                            if failure.kind == FailureKind::LocalIo
                                && failure.detail.contains('环') =>
                        {
                            Some(true)
                        }
                        _ => None,
                    })
                } else {
                    None
                }
            }
            _ => None,
        })
        .unwrap_or(false);
    rec.check_true(
        "S6.1",
        "符号链接环被识别为 LocalIo 失败并结束",
        cycle_refused,
        "未按预期失败",
    );

    // S7: 冲突 Ask 等待期间断开设备：不挂起、按取消结束
    let mut fixture2 = Fixture::new(run_dir, "safety-ask", "safety-ask-serial");
    let key2 = fixture2.register();
    let _ = engine.rescan_devices().await;
    if let Ok(session2) = engine.connect(key2.clone()).await {
        let root2 = ObjectRef::root_of(session2.storages[0].id);
        let _ = std::fs::write(fixture2.internal().join("ask.txt"), b"old-device");
        let local_ask = local_dir.join("ask.txt");
        let _ = std::fs::write(&local_ask, b"new-device");
        let mut options = TransferOptions::default();
        options.conflict = ConflictPolicy::Ask;
        let id = engine
            .upload(key2.clone(), vec![local_ask], root2, options)
            .await
            .unwrap_or(0);
        let _ = wait_for(&mut events, Duration::from_secs(5), is_conflict_raised()).await;
        let _ = engine.disconnect(key2.clone()).await;
        let finished = wait_for(&mut events, Duration::from_secs(5), is_finished_for(id)).await;
        let ended = finished.is_some();
        rec.check_true(
            "S7.1",
            "冲突等待期间断开设备不会永久挂起",
            ended,
            "未在 5 秒内结束",
        );
    } else {
        rec.check_true("S7.0", "第二台虚拟设备连接成功", false, "连接失败");
    }
    fixture2.unregister();

    rec.finish()
}
