//! AE16 设备内复制：同存储、跨存储、文件夹、覆盖/跳过/保留两者、设备不支持时经本机中转。

use std::path::Path;
use std::time::Duration;

use mule_engine::{
    ConflictPolicy, CopyOutcome, CopyRoute, Engine, Event, ListOptions, ObjectRef, TransferOptions,
};

use crate::harness::{Recorder, Scenario};
use crate::support::{FakeProbe, Fixture, wait_for};

pub async fn ae16(run_dir: &Path) -> Scenario {
    let mut rec = Recorder::new("AE16", "设备内复制");
    let mut fixture = Fixture::new(run_dir, "ae16", "ae16-serial");
    std::fs::create_dir_all(fixture.internal().join("backup")).unwrap();
    std::fs::create_dir_all(fixture.internal().join("srcdir/nested")).unwrap();
    std::fs::write(fixture.internal().join("copy-me.txt"), b"copy source").unwrap();
    std::fs::write(fixture.internal().join("srcdir/nested/inner.txt"), b"inner").unwrap();

    let engine = Engine::with_probe(FakeProbe::quiet());
    let key = fixture.register();
    engine.rescan_devices().await.unwrap();
    let session = engine.connect(key.clone()).await.unwrap();
    let root0 = ObjectRef::root_of(session.storages[0].id);
    let root1 = ObjectRef::root_of(session.storages[1].id);
    let entries = engine
        .list(key.clone(), root0, ListOptions::default())
        .await
        .unwrap();
    let find = |name: &str| {
        entries
            .iter()
            .find(|entry| entry.name == name)
            .unwrap()
            .object
    };
    let file = find("copy-me.txt");
    let dir = find("srcdir");
    let backup = find("backup");

    // 同存储复制进子文件夹
    let report = engine
        .copy_objects(key.clone(), vec![file], backup, ConflictPolicy::Overwrite)
        .await
        .unwrap();
    let same_ok = matches!(
        report.items[0].outcome,
        CopyOutcome::Copied {
            route: CopyRoute::DeviceCopy,
            ..
        }
    ) && fixture.internal().join("backup/copy-me.txt").is_file()
        && fixture.internal().join("copy-me.txt").is_file();
    rec.check_true(
        "16.1",
        "同存储复制到文件夹：走设备复制，源和副本都在",
        same_ok,
        format!("{:?}", report.items[0].outcome),
    );

    // 跨存储复制文件
    let report = engine
        .copy_objects(key.clone(), vec![file], root1, ConflictPolicy::Overwrite)
        .await
        .unwrap();
    let cross_ok = matches!(
        report.items[0].outcome,
        CopyOutcome::Copied {
            route: CopyRoute::DeviceCopy,
            ..
        }
    ) && fixture.card().join("copy-me.txt").is_file()
        && fixture.internal().join("copy-me.txt").is_file();
    rec.check_true(
        "16.2",
        "跨存储复制文件到 card 根：走设备复制，两边都在",
        cross_ok,
        format!("{:?}", report.items[0].outcome),
    );

    // 跨存储复制文件夹
    let report = engine
        .copy_objects(key.clone(), vec![dir], root1, ConflictPolicy::Overwrite)
        .await
        .unwrap();
    let folder_ok = matches!(
        report.items[0].outcome,
        CopyOutcome::Copied {
            route: CopyRoute::DeviceCopy,
            ..
        }
    ) && fixture.card().join("srcdir/nested/inner.txt").is_file()
        && fixture.internal().join("srcdir/nested/inner.txt").is_file();
    rec.check_true(
        "16.3",
        "文件夹跨存储复制：整棵树都在，源不动",
        folder_ok,
        format!("{:?}", report.items[0].outcome),
    );

    // 覆盖：目标里的同名文件被替换（用上传把目标里的内容换成 old，避免直接改设备目录与虚拟设备监听竞争）
    let old_dir = run_dir.join("data/ae16/old");
    std::fs::create_dir_all(&old_dir).unwrap();
    let old_file = old_dir.join("copy-me.txt");
    std::fs::write(&old_file, b"old").unwrap();
    let mut overwrite_options = TransferOptions::default();
    overwrite_options.conflict = ConflictPolicy::Overwrite;
    let upload_id = engine
        .upload(key.clone(), vec![old_file], root1, overwrite_options)
        .await
        .unwrap();
    let mut events = engine.subscribe();
    let finished = wait_for(
        &mut events,
        Duration::from_secs(10),
        |event| matches!(event, Event::TransferFinished(report) if report.transfer_id == upload_id),
    )
    .await;
    assert!(finished.is_some(), "上传 old 内容没有结束");
    let report = engine
        .copy_objects(key.clone(), vec![file], root1, ConflictPolicy::Overwrite)
        .await
        .unwrap();
    let overwrite_ok = matches!(report.items[0].outcome, CopyOutcome::Copied { .. })
        && std::fs::read(fixture.card().join("copy-me.txt")).unwrap() == b"copy source"
        && std::fs::read(fixture.internal().join("copy-me.txt")).unwrap() == b"copy source";
    rec.check_true(
        "16.4",
        "覆盖：目标先删再复制，源文件不动",
        overwrite_ok,
        format!("{:?}", report.items[0].outcome),
    );

    // 跳过
    let report = engine
        .copy_objects(key.clone(), vec![file], root1, ConflictPolicy::Skip)
        .await
        .unwrap();
    rec.check_true(
        "16.5",
        "跳过：目标已有同名条目时不复制",
        matches!(report.items[0].outcome, CopyOutcome::Skipped),
        format!("{:?}", report.items[0].outcome),
    );

    // 保留两者：按新名字落地，源不动
    let report = engine
        .copy_objects(key.clone(), vec![file], root1, ConflictPolicy::KeepBoth)
        .await
        .unwrap();
    let keep_ok = matches!(
        report.items[0].outcome,
        CopyOutcome::Copied {
            route: CopyRoute::HostRelay,
            ..
        }
    ) && fixture.card().join("copy-me (2).txt").is_file()
        && std::fs::read(fixture.card().join("copy-me (2).txt")).unwrap() == b"copy source"
        && fixture.card().join("copy-me.txt").is_file();
    rec.check_true(
        "16.6",
        "保留两者：副本按新名字经本机中转落地，原副本和源都在",
        keep_ok,
        format!("{:?}", report.items[0].outcome),
    );

    // 设备不支持复制时经本机中转
    engine.set_test_place_faults(false, true, false);
    let report = engine
        .copy_objects(key.clone(), vec![file], backup, ConflictPolicy::Overwrite)
        .await
        .unwrap();
    engine.set_test_place_faults(false, false, false);
    let relay_ok = matches!(
        report.items[0].outcome,
        CopyOutcome::Copied {
            route: CopyRoute::HostRelay,
            ..
        }
    ) && std::fs::read(fixture.internal().join("backup/copy-me.txt")).unwrap()
        == b"copy source"
        && fixture.internal().join("copy-me.txt").is_file();
    rec.check_true(
        "16.7",
        "设备不支持复制时经本机中转，源文件不动",
        relay_ok,
        format!("{:?}", report.items[0].outcome),
    );

    rec.finish()
}
