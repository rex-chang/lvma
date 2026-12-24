//! AE10 诊断：五种结论，结论完全来自注入的探针。

use std::path::Path;
use std::sync::Arc;

use lvma_engine::{Engine, SystemSnapshot, Verdict};

use crate::harness::{Recorder, Scenario};
use crate::support::{FakeProbe, Fixture, daemon_running, owner, snapshot_with_android};

async fn diagnose_with(probe: Arc<FakeProbe>) -> (Verdict, usize, String) {
    let engine = Engine::with_devices(probe.clone(), Vec::new());
    let diagnostics = engine.diagnose().await;
    match diagnostics {
        Ok(diagnostics) => (
            diagnostics.verdict.clone(),
            probe.calls(),
            diagnostics.to_json(),
        ),
        Err(failure) => (Verdict::NoDevice, probe.calls(), failure.to_string()),
    }
}

pub async fn ae10(run_dir: &Path) -> Scenario {
    let mut rec = Recorder::new("AE10", "诊断的五种结论");
    let _ = SystemSnapshot::default();

    // 1. 没有设备
    let probe = FakeProbe::quiet();
    let (verdict, calls, _) = diagnose_with(probe).await;
    rec.check_true(
        "10.1",
        "没有设备时结论是 NoDevice",
        verdict == Verdict::NoDevice,
        format!("{verdict:?}"),
    );
    rec.check_true(
        "10.2",
        "诊断只问了探针一次，没有别的东西",
        calls == 1,
        format!("探针被调用 {calls} 次"),
    );

    // 2. 安卓设备接着但没开文件传输
    let probe = FakeProbe::new(snapshot_with_android());
    let (verdict, _, _) = diagnose_with(probe).await;
    rec.check_true(
        "10.3",
        "有 ADB 设备、没有 MTP 设备时结论是 NotFileTransferMode",
        verdict == Verdict::NotFileTransferMode,
        format!("{verdict:?}"),
    );

    // 3. 可以连接
    let mut fixture = Fixture::new(run_dir, "ae10", "ae10-serial");
    fixture.register();
    let probe = FakeProbe::quiet();
    let engine = Engine::with_probe(probe.clone());
    let _ = engine.rescan_devices().await;
    let diagnostics = engine.diagnose().await;
    let verdict = diagnostics
        .as_ref()
        .map(|diagnostics| diagnostics.verdict.clone());
    rec.check_true(
        "10.4",
        "有设备且接口没被占时结论是 Ready",
        matches!(verdict, Ok(Verdict::Ready)),
        format!("{verdict:?}"),
    );

    // 4. 别的程序占着
    let probe = FakeProbe::new(owner("pid 123, OpenMTP"));
    let (verdict, _, _) = diagnose_with(probe).await;
    rec.check_true(
        "10.5",
        "接口被别的程序占着时结论是 OccupiedByApp 并给出占用者",
        matches!(&verdict, Verdict::OccupiedByApp { holder } if holder == "pid 123, OpenMTP"),
        format!("{verdict:?}"),
    );

    // 5. 守护进程占着
    let mut snapshot = owner("pid 9, ptpcamerad");
    snapshot.daemon = daemon_running();
    let probe = FakeProbe::new(snapshot);
    let (verdict, _, json) = diagnose_with(probe).await;
    rec.check_true(
        "10.6",
        "守护进程占着时结论是 DaemonHoldsDevice",
        verdict == Verdict::DaemonHoldsDevice,
        format!("{verdict:?}"),
    );
    rec.check_true(
        "10.7",
        "诊断能导出成 JSON，里面有结论字段",
        json.contains("verdict") && json.contains("DaemonHoldsDevice"),
        format!("{} 字节", json.len()),
    );
    fixture.unregister();
    rec.finish()
}
