//! 骡子（lvma）引擎的端到端测试：只通过公开的命令和事件使用引擎，设备用虚拟设备。
//!
//! 运行：`cargo test -p lvma-engine --test e2e -- --nocapture`
//! 工件在 `target/e2e/<run-id>/`：`report.md`、`report.json`，夹具在 `data/`。

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::print_stdout
)]

mod harness;
mod scenarios_basic;
mod scenarios_copy;
mod scenarios_diag;
mod scenarios_lifecycle;
mod scenarios_safety;
mod scenarios_transfer;
mod support;

#[test]
fn end_to_end() {
    let run_dir = harness::prepare_run_dir();
    let started = harness::unix_ms();
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap();
    let scenarios = runtime.block_on(async {
        vec![
            scenarios_basic::ae1(&run_dir).await,
            scenarios_basic::ae2(&run_dir).await,
            scenarios_basic::ae3(&run_dir).await,
            scenarios_basic::ae5(&run_dir).await,
            scenarios_basic::ae8(&run_dir).await,
            scenarios_transfer::ae4(&run_dir).await,
            scenarios_transfer::ae6(&run_dir).await,
            scenarios_transfer::ae7(&run_dir).await,
            scenarios_transfer::ae13(&run_dir).await,
            scenarios_copy::ae16(&run_dir).await,
            scenarios_lifecycle::ae9(&run_dir).await,
            scenarios_lifecycle::ae11(&run_dir).await,
            scenarios_lifecycle::ae12(&run_dir).await,
            scenarios_diag::ae10(&run_dir).await,
            scenarios_safety::safety(&run_dir).await,
        ]
    });
    let run_id = run_dir
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let report = harness::Report {
        run_id,
        started_unix_ms: started,
        scenarios,
    };
    harness::write_report(&run_dir, &report);
    println!("工件目录：{}", run_dir.display());
    let failures = report.failures();
    assert!(
        failures.is_empty(),
        "端到端未通过：\n{}",
        failures.join("\n")
    );
}
