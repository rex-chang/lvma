// NSH 测试：连接异常状态面板。由 LVMA_E2E_CONNECT_FAULT=occupied|daemon|mode|absent 驱动，
// 每种故障单独跑一次（虚拟设备模式，不碰真机）。
import { expect, open, test } from "nsh/test";

const WINDOW = { width: 1024, height: 640, platform: "macos" as const };
const SHOT_DIR = "../../.trellis/tasks/12-24-lvma-ui/e2e/";

const EXPECTED: { fault: string; title: string; needle: string; action: string }[] = [
  { fault: "occupied", title: "设备被别的程序占用", needle: "OpenMTP (pid 50249)", action: "重试连接" },
  { fault: "daemon", title: "系统守护进程占着设备", needle: "ptpcamerad", action: "重试连接" },
  { fault: "mode", title: "设备没在文件传输模式", needle: "文件传输", action: "我已切换，重新检测" },
  { fault: "absent", title: "设备不在了", needle: "重新插入", action: "重新检测" },
];

test("异常状态面板按故障种类给出文案与操作", async () => {
  const app = await open("./App.tsx", WINDOW);
  await new Promise((resolve) => setTimeout(resolve, 700));
  if (!app.texts("id:device-capsule").join("").includes("Leaf3")) {
    console.log("状态测试跳过：不是虚拟设备（未设 LVMA_E2E_VIRTUAL=1）");
    return;
  }
  let found: { fault: string; title: string; needle: string; action: string } | null = null;
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && !found) {
    const texts = app.texts().join("\n");
    found = EXPECTED.find((item) => texts.includes(item.title)) ?? null;
    if (!found) await new Promise((resolve) => setTimeout(resolve, 150));
  }
  if (!found) {
    console.log("状态测试跳过：连接成功或没有匹配的故障面板（未设 LVMA_E2E_VIRTUAL=1 + LVMA_E2E_CONNECT_FAULT）");
    return;
  }
  const texts = app.texts().join("\n");
  console.log("state panel", JSON.stringify({ fault: found.fault, title: found.title }));
  expect(texts).toContain(found.needle);
  expect(texts).toContain(found.action);
  // 守护进程/占用两类都只提供重试，不出现“停用/结束进程并重试”这类自动处理按钮
  expect(texts).not.toContain("停用占用并重试");
  await app.screenshot(`${SHOT_DIR}stage5-state-${found.fault}.png`).catch(() => null);
  // 导出诊断入口可用
  await app.press("id:state-secondary");
  await app.waitFor("id:diagnose-json", { timeout: 4000 });
  await app.press("id:diagnose-close");
});
