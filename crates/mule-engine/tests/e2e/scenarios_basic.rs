//! AE1 设备事件、AE2 连接、AE3 列目录、AE5 大文件、AE8 设备端操作与移动。

use std::path::Path;
use std::time::{Duration, Instant};

use mule_engine::{
    ConflictPolicy, DeviceKey, Engine, ListOptions, MoveOutcome, MoveRoute, ObjectRef,
};
use std::io::{Seek, SeekFrom, Write};

use crate::harness::Recorder;
use crate::support::{FakeProbe, Fixture, is_devices_changed, is_ready, wait_for};

pub async fn ae1(run_dir: &Path) -> crate::harness::Scenario {
    let mut rec = Recorder::new("AE1", "设备到达和离开的事件");
    let mut fixture = Fixture::new(run_dir, "ae1", "ae1-serial");
    let engine = Engine::with_probe(FakeProbe::quiet());
    let mut events = engine.subscribe();
    let key = fixture.register();
    let started = Instant::now();
    let _ = engine.rescan_devices().await;
    let arrived = wait_for(&mut events, Duration::from_secs(2), is_devices_changed).await;
    let arrived_has = matches!(&arrived, Some(mule_engine::Event::DevicesChanged { devices }) if devices.iter().any(|device| device.key == key));
    rec.check_true(
        "1.1",
        "注册后 2 秒内收到到达事件，列表里有这台设备",
        arrived_has,
        format!("用时 {:?}", started.elapsed()),
    );
    fixture.unregister();
    let _ = engine.rescan_devices().await;
    let left = wait_for(&mut events, Duration::from_secs(2), is_devices_changed).await;
    let left_lacks = matches!(&left, Some(mule_engine::Event::DevicesChanged { devices }) if devices.iter().all(|device| device.key != key));
    rec.check_true(
        "1.2",
        "注销后 2 秒内收到离开事件，列表里没有这台设备",
        left_lacks,
        "ok",
    );
    rec.finish()
}

pub async fn ae2(run_dir: &Path) -> crate::harness::Scenario {
    let mut rec = Recorder::new("AE2", "连接与存储");
    let mut fixture = Fixture::new(run_dir, "ae2", "ae2-serial");
    let engine = Engine::with_probe(FakeProbe::quiet());
    let key = fixture.register();
    let _ = engine.rescan_devices().await;
    let mut events = engine.subscribe();
    let session = engine.connect(key.clone()).await;
    match &session {
        Ok(session) => {
            rec.check_eq("2.1", "连接得到两个存储", 2, session.storages.len());
            let capacities: Vec<u64> = session
                .storages
                .iter()
                .map(|storage| storage.total_bytes)
                .collect();
            rec.check_eq(
                "2.2",
                "存储容量与配置一致",
                vec![64 * 1024 * 1024, 128 * 1024 * 1024],
                capacities,
            );
            let descriptions: Vec<&str> = session
                .storages
                .iter()
                .map(|storage| storage.description.as_str())
                .collect();
            rec.check_eq(
                "2.3",
                "存储名称与配置一致",
                vec!["Internal", "Card"],
                descriptions,
            );
        }
        Err(failure) => {
            rec.check_true("2.1", "连接成功", false, failure.to_string());
        }
    }
    let ready = wait_for(&mut events, Duration::from_secs(2), is_ready).await;
    rec.check_true("2.4", "收到会话就绪事件", ready.is_some(), "ok");
    let missing = DeviceKey {
        location_id: 999_999_999,
        serial: None,
    };
    let error = engine.connect(missing).await;
    let kind = error.err().map(|failure| failure.kind);
    rec.check_eq(
        "2.5",
        "连不存在的设备得到“设备消失”",
        Some(mule_engine::FailureKind::DeviceAbsent),
        kind,
    );
    rec.finish()
}

pub async fn ae3(run_dir: &Path) -> crate::harness::Scenario {
    let mut rec = Recorder::new("AE3", "2000 项目录的排序和隐藏项");
    let mut fixture = Fixture::new(run_dir, "ae3", "ae3-serial").watching();
    let internal = fixture.internal().to_path_buf();
    for dir in ["dir2", "dir10", "Dir1"] {
        let _ = std::fs::create_dir_all(internal.join(dir));
    }
    for index in (1..=2000).rev() {
        let _ = std::fs::write(internal.join(format!("book{index}.txt")), b"");
    }
    let _ = std::fs::write(internal.join(".hidden-1.txt"), b"");
    let engine = Engine::with_probe(FakeProbe::quiet());
    let key = fixture.register();
    let _ = engine.rescan_devices().await;
    let session = engine.connect(key.clone()).await;
    let storage_id = session
        .as_ref()
        .map(|session| session.storages[0].id)
        .unwrap_or(0);
    let root = ObjectRef::root_of(storage_id);
    let started = Instant::now();
    let entries = engine.list(key.clone(), root, ListOptions::default()).await;
    let elapsed = started.elapsed();
    match entries {
        Ok(entries) => {
            let names: Vec<&str> = entries.iter().map(|entry| entry.name.as_str()).collect();
            rec.check_eq(
                "3.1",
                "条目数（2000 个文件加 3 个文件夹，隐藏项不出现）",
                2003,
                names.len(),
            );
            rec.check_eq(
                "3.2",
                "文件夹在前，名称按自然顺序、不分大小写",
                vec!["Dir1", "dir2", "dir10"],
                names[..3].to_vec(),
            );
            let book2 = names.iter().position(|name| *name == "book2.txt");
            let book10 = names.iter().position(|name| *name == "book10.txt");
            rec.check_true(
                "3.3",
                "book2 排在 book10 前面",
                book2 < book10,
                format!("{book2:?} < {book10:?}"),
            );
            rec.check_true("3.4", "列 2003 项用时", true, format!("{elapsed:?}"));
            let again = engine.list(key.clone(), root, ListOptions::default()).await;
            let again_names: Vec<String> = again
                .unwrap_or_default()
                .into_iter()
                .map(|entry| entry.name)
                .collect();
            rec.check_true(
                "3.5",
                "两次列出的顺序相同",
                again_names == names.iter().map(|n| n.to_string()).collect::<Vec<_>>(),
                "ok",
            );
            let mut with_hidden = ListOptions::default();
            with_hidden.include_hidden = true;
            let hidden = engine.list(key.clone(), root, with_hidden).await;
            let hidden_names: Vec<String> = hidden
                .unwrap_or_default()
                .into_iter()
                .map(|entry| entry.name)
                .collect();
            rec.check_true(
                "3.6",
                "打开选项后隐藏项出现，排在文件最前面",
                hidden_names.len() == 2004
                    && hidden_names.get(3).map(String::as_str) == Some(".hidden-1.txt"),
                format!("{} 项", hidden_names.len()),
            );
            let mut events = engine.subscribe();
            let _ = std::fs::write(internal.join("new-file.txt"), b"hello");
            let changed = wait_for(&mut events, Duration::from_secs(3), |event| {
                matches!(event, mule_engine::Event::DirectoryChanged { .. })
            })
            .await;
            rec.check_true(
                "3.7",
                "设备报告目录变化时收到 DirectoryChanged",
                changed.is_some(),
                "ok",
            );
        }
        Err(failure) => {
            rec.check_true("3.1", "列目录成功", false, failure.to_string());
        }
    }
    rec.finish()
}

pub async fn ae5(run_dir: &Path) -> crate::harness::Scenario {
    let mut rec = Recorder::new("AE5", "4.1 GB 稀疏文件的大小和越过 4 GB 的读取");
    let mut fixture = Fixture::new(run_dir, "ae5", "ae5-serial");
    const SIZE: u64 = 4_100_000_000;
    const TAIL: [u8; 16] = *b"mule-tail-bytes!";
    let path = fixture.internal().join("huge.bin");
    let made = std::fs::File::create(&path).and_then(|mut file| {
        file.set_len(SIZE)?;
        file.seek(SeekFrom::Start(SIZE - TAIL.len() as u64))?;
        file.write_all(&TAIL)
    });
    rec.check_true(
        "5.0",
        "夹具：建出 4.1 GB 的稀疏文件",
        made.is_ok(),
        format!("{made:?}"),
    );
    let engine = Engine::with_probe(FakeProbe::quiet());
    let key = fixture.register();
    let _ = engine.rescan_devices().await;
    let session = engine.connect(key.clone()).await;
    let storage_id = session
        .as_ref()
        .map(|session| session.storages[0].id)
        .unwrap_or(0);
    let root = ObjectRef::root_of(storage_id);
    let entries = engine
        .list(key.clone(), root, ListOptions::default())
        .await
        .unwrap_or_default();
    let huge = entries
        .iter()
        .find(|entry| entry.name == "huge.bin")
        .cloned();
    match &huge {
        Some(entry) => rec.check_eq("5.1", "列目录报出的大小", SIZE, entry.size),
        None => rec.check_true("5.1", "列目录里找到 huge.bin", false, "没有找到"),
    }
    if let Some(entry) = huge {
        let read = engine
            .read_range(
                key.clone(),
                entry.object,
                SIZE - TAIL.len() as u64,
                TAIL.len() as u32,
            )
            .await;
        match read {
            Ok(bytes) => rec.check_true(
                "5.2",
                "从 4 GB 之后的偏移读到的内容正确",
                bytes == TAIL,
                format!("{} 字节", bytes.len()),
            ),
            Err(failure) => rec.check_true(
                "5.2",
                "从 4 GB 之后的偏移读取成功",
                false,
                failure.to_string(),
            ),
        }
    }
    rec.finish()
}

pub async fn ae8(run_dir: &Path) -> crate::harness::Scenario {
    let mut rec = Recorder::new("AE8", "设备端操作：新建、重命名、删除、同存储与跨存储移动");
    let mut fixture = Fixture::new(run_dir, "ae8", "ae8-serial");
    let internal = fixture.internal().to_path_buf();
    let card = fixture.card().to_path_buf();
    let _ = std::fs::create_dir_all(internal.join("dir/sub"));
    let _ = std::fs::write(internal.join("dir/top.txt"), b"top");
    let _ = std::fs::write(internal.join("dir/sub/nested.txt"), b"nested");
    let _ = std::fs::write(internal.join("move-me.txt"), b"move me");
    let _ = std::fs::write(internal.join("cross-me.txt"), b"cross me");
    let _ = std::fs::write(internal.join("f1.txt"), b"f1");
    let _ = std::fs::write(internal.join("f2.txt"), b"f2");
    let _ = std::fs::write(internal.join("f3.txt"), b"f3");
    let _ = std::fs::create_dir_all(internal.join("target"));
    let _ = std::fs::write(internal.join("conflict.txt"), b"new content");
    let _ = std::fs::write(card.join("conflict.txt"), b"old content");
    let engine = Engine::with_probe(FakeProbe::quiet());
    let key = fixture.register();
    let _ = engine.rescan_devices().await;
    let session = engine.connect(key.clone()).await;
    let (Some(storage0), Some(storage1)) = (
        session.as_ref().ok().map(|session| session.storages[0].id),
        session.as_ref().ok().map(|session| session.storages[1].id),
    ) else {
        rec.check_true("8.0", "连接得到两个存储", false, "连接失败");
        return rec.finish();
    };
    let root0 = ObjectRef::root_of(storage0);
    let root1 = ObjectRef::root_of(storage1);
    let find = |entries: &[mule_engine::Entry], name: &str| {
        entries.iter().find(|entry| entry.name == name).cloned()
    };
    let list = |folder: ObjectRef| {
        let engine = &engine;
        let key = &key;
        async move {
            engine
                .list(key.clone(), folder, ListOptions::default())
                .await
                .unwrap_or_default()
        }
    };

    // 新建、重命名、删除
    let made = engine
        .create_folder(key.clone(), root0, "made".to_string())
        .await;
    rec.check_true(
        "8.1",
        "新建文件夹",
        made.is_ok() && internal.join("made").is_dir(),
        format!("{made:?}"),
    );
    let renamed = match &made {
        Ok(folder) => {
            engine
                .rename(key.clone(), *folder, "renamed".to_string())
                .await
        }
        Err(failure) => Err(failure.clone()),
    };
    rec.check_true(
        "8.2",
        "重命名",
        renamed.is_ok() && internal.join("renamed").is_dir() && !internal.join("made").exists(),
        format!("{renamed:?}"),
    );
    let entries = list(root0).await;
    let dir_object = find(&entries, "dir").map(|entry| entry.object);
    let deleted = match dir_object {
        Some(object) => engine.delete(key.clone(), vec![object]).await,
        None => Err(mule_engine::Failure::internal("没找到 dir")),
    };
    match deleted {
        Ok(report) => {
            let gone = !internal.join("dir").exists();
            rec.check_true(
                "8.3",
                "删除非空文件夹连内容一起删掉",
                gone && report.failure.is_none(),
                format!("已删 {:?}，还剩 {:?}", report.deleted, report.remaining),
            );
            rec.check_true(
                "8.4",
                "删除报告里列出了删掉的名字",
                report.deleted.iter().any(|name| name == "nested.txt")
                    && report.deleted.iter().any(|name| name == "top.txt"),
                format!("{:?}", report.deleted),
            );
        }
        Err(failure) => rec.check_true("8.3", "删除非空文件夹", false, failure.to_string()),
    }

    // 同存储移动
    let entries = list(root0).await;
    let target = find(&entries, "target").map(|entry| entry.object);
    let move_me = find(&entries, "move-me.txt").map(|entry| entry.object);
    if let (Some(target), Some(move_me)) = (target, move_me) {
        let report = engine
            .move_objects(
                key.clone(),
                vec![move_me],
                target,
                ConflictPolicy::Overwrite,
            )
            .await;
        let moved = report
            .as_ref()
            .ok()
            .and_then(|report| report.items.first().cloned());
        let ok = matches!(
            moved.as_ref().map(|item| &item.outcome),
            Some(MoveOutcome::Moved {
                route: MoveRoute::SameStorage,
                ..
            })
        ) && internal.join("target/move-me.txt").is_file();
        rec.check_true("8.5", "同存储移入文件夹", ok, format!("{moved:?}"));
    } else {
        rec.check_true("8.5", "同存储移入文件夹", false, "没找到对象");
    }

    // 跨存储移动（设备支持时一步完成）
    let entries = list(root0).await;
    if let Some(object) = find(&entries, "cross-me.txt").map(|entry| entry.object) {
        let report = engine
            .move_objects(key.clone(), vec![object], root1, ConflictPolicy::Overwrite)
            .await;
        let outcome = report
            .ok()
            .and_then(|report| report.items.first().cloned())
            .map(|item| item.outcome);
        let ok = matches!(
            &outcome,
            Some(MoveOutcome::Moved {
                route: MoveRoute::DeviceMove | MoveRoute::DeviceCopy,
                ..
            })
        ) && card.join("cross-me.txt").is_file()
            && !internal.join("cross-me.txt").exists();
        rec.check_true(
            "8.6",
            "跨存储移动成功且源文件已不在原处",
            ok,
            format!("{outcome:?}"),
        );
    } else {
        rec.check_true("8.6", "跨存储移动", false, "没找到 cross-me.txt");
    }

    // 故障注入：跳过设备端移动 → 设备端复制
    engine.set_test_place_faults(true, false, false);
    let moved = move_named(&engine, &key, root0, root1, "f1.txt").await;
    let ok = matches!(
        &moved,
        Some(MoveOutcome::Moved {
            route: MoveRoute::DeviceCopy,
            ..
        })
    ) && card.join("f1.txt").is_file()
        && !internal.join("f1.txt").exists();
    rec.check_true(
        "8.7",
        "设备不支持移动时走设备端复制、核对、删源",
        ok,
        format!("{moved:?}"),
    );

    // 跳过移动和复制 → 经本机中转
    engine.set_test_place_faults(true, true, false);
    let moved = move_named(&engine, &key, root0, root1, "f2.txt").await;
    let ok = matches!(
        &moved,
        Some(MoveOutcome::Moved {
            route: MoveRoute::HostRelay,
            ..
        })
    ) && card.join("f2.txt").is_file()
        && !internal.join("f2.txt").exists();
    rec.check_true(
        "8.8",
        "设备既不支持移动也不支持复制时经本机中转",
        ok,
        format!("{moved:?}"),
    );

    // 复制之后删源失败 → 源文件还在
    engine.set_test_place_faults(true, false, true);
    let moved = move_named(&engine, &key, root0, root1, "f3.txt").await;
    let ok = matches!(&moved, Some(MoveOutcome::Failed(_))) && internal.join("f3.txt").is_file();
    rec.check_true("8.9", "中途失败时源文件仍在", ok, format!("{moved:?}"));
    engine.set_test_place_faults(false, false, false);

    // 冲突：保留两者和跳过
    let entries = list(root0).await;
    if let Some(object) = find(&entries, "conflict.txt").map(|entry| entry.object) {
        let report = engine
            .move_objects(key.clone(), vec![object], root1, ConflictPolicy::KeepBoth)
            .await;
        let outcome = report
            .ok()
            .and_then(|report| report.items.first().cloned())
            .map(|item| item.outcome);
        let ok = matches!(&outcome, Some(MoveOutcome::Moved { name, .. }) if name == "conflict (2).txt")
            && card.join("conflict.txt").is_file()
            && card.join("conflict (2).txt").is_file();
        rec.check_true(
            "8.10",
            "保留两者：目标已有同名时改成“名字 (2)”",
            ok,
            format!("{outcome:?}"),
        );
        let _ = std::fs::write(internal.join("skip-me.txt"), b"skip");
        let _ = std::fs::write(card.join("skip-me.txt"), b"old");
        let entries = list(root0).await;
        if let Some(object) = find(&entries, "skip-me.txt").map(|entry| entry.object) {
            let report = engine
                .move_objects(key.clone(), vec![object], root1, ConflictPolicy::Skip)
                .await;
            let outcome = report
                .ok()
                .and_then(|report| report.items.first().cloned())
                .map(|item| item.outcome);
            let ok = matches!(outcome, Some(MoveOutcome::Skipped))
                && internal.join("skip-me.txt").is_file();
            rec.check_true(
                "8.11",
                "跳过：目标已有同名时不动",
                ok,
                format!("{outcome:?}"),
            );
        }
    }
    rec.finish()
}

async fn move_named(
    engine: &Engine,
    key: &DeviceKey,
    root0: ObjectRef,
    root1: ObjectRef,
    name: &str,
) -> Option<MoveOutcome> {
    let entries = engine
        .list(key.clone(), root0, ListOptions::default())
        .await
        .ok()?;
    let object = entries.iter().find(|entry| entry.name == name)?.object;
    let report = engine
        .move_objects(key.clone(), vec![object], root1, ConflictPolicy::Overwrite)
        .await
        .ok()?;
    report.items.first().map(|item| item.outcome.clone())
}
