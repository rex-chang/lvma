//! 端到端测试的工件记录：每个场景登记检查项，运行结束写成 `report.json` 和 `report.md`。

use std::fmt::Debug;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct Check {
    pub id: String,
    pub description: String,
    pub expected: String,
    pub actual: String,
    pub passed: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Scenario {
    pub id: String,
    pub title: String,
    pub checks: Vec<Check>,
}

impl Scenario {
    pub fn passed(&self) -> bool {
        self.checks.iter().all(|check| check.passed)
    }
}

#[derive(Debug, Serialize)]
pub struct Report {
    pub run_id: String,
    pub started_unix_ms: u64,
    pub scenarios: Vec<Scenario>,
}

impl Report {
    pub fn failures(&self) -> Vec<String> {
        let mut lines = Vec::new();
        for scenario in &self.scenarios {
            for check in &scenario.checks {
                if !check.passed {
                    lines.push(format!(
                        "{}/{} {}：期望 {}，实际 {}",
                        scenario.id, check.id, check.description, check.expected, check.actual
                    ));
                }
            }
        }
        lines
    }
}

/// 一个场景的检查项收集器。
pub struct Recorder {
    id: String,
    title: String,
    checks: Vec<Check>,
}

impl Recorder {
    pub fn new(id: &str, title: &str) -> Self {
        Self {
            id: id.to_string(),
            title: title.to_string(),
            checks: Vec::new(),
        }
    }

    pub fn check(
        &mut self,
        id: &str,
        description: &str,
        expected: &str,
        passed: bool,
        actual: impl Into<String>,
    ) {
        self.checks.push(Check {
            id: id.to_string(),
            description: description.to_string(),
            expected: expected.to_string(),
            actual: actual.into(),
            passed,
        });
    }

    pub fn check_eq<T: PartialEq + Debug>(
        &mut self,
        id: &str,
        description: &str,
        expected: T,
        actual: T,
    ) {
        let passed = expected == actual;
        let expected_text = format!("{expected:?}");
        let actual_text = format!("{actual:?}");
        self.check(id, description, &expected_text, passed, actual_text);
    }

    pub fn check_true(
        &mut self,
        id: &str,
        description: &str,
        passed: bool,
        actual: impl Into<String>,
    ) {
        self.check(id, description, "成立", passed, actual);
    }

    pub fn finish(self) -> Scenario {
        Scenario {
            id: self.id,
            title: self.title,
            checks: self.checks,
        }
    }
}

pub fn unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or_default()
}

/// 建这次运行的目录：`target/e2e/<run-id>/`。夹具放 `data/`，工件是 `report.json` 和 `report.md`。
pub fn prepare_run_dir() -> PathBuf {
    let run_id = format!("run-{}", unix_ms());
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../target/e2e")
        .join(run_id);
    let _ = std::fs::create_dir_all(root.join("data"));
    root
}

pub fn write_report(root: &Path, report: &Report) {
    let json = serde_json::to_string_pretty(report).unwrap_or_else(|_| "{}".to_string());
    let _ = std::fs::write(root.join("report.json"), json);
    let mut markdown = String::new();
    markdown.push_str(&format!("# 端到端工件 {}\n\n", report.run_id));
    markdown.push_str(&format!(
        "开始时间（unix 毫秒）：{}\n\n",
        report.started_unix_ms
    ));
    for scenario in &report.scenarios {
        let status = if scenario.passed() {
            "通过"
        } else {
            "未通过"
        };
        markdown.push_str(&format!(
            "## {} {} — {status}\n\n",
            scenario.id, scenario.title
        ));
        markdown.push_str("| 检查 | 说明 | 期望 | 实际 | 结果 |\n|---|---|---|---|---|\n");
        for check in &scenario.checks {
            let result = if check.passed { "通过" } else { "未通过" };
            markdown.push_str(&format!(
                "| {} | {} | {} | {} | {} |\n",
                check.id,
                check.description,
                escape(&check.expected),
                escape(&check.actual),
                result
            ));
        }
        markdown.push('\n');
    }
    let _ = std::fs::write(root.join("report.md"), markdown);
}

fn escape(text: &str) -> String {
    text.replace('|', "\\|").replace('\n', " ")
}
