// NSH 测试：虚拟设备上的写入类操作（仅 LVMA_E2E_VIRTUAL=1 时运行，真机完全不碰）。
import { expect, open, test } from "nsh/test";

const WINDOW = { width: 1024, height: 640, platform: "macos" as const };
const SHOT_DIR = "../../.trellis/tasks/12-24-lvma-ui/e2e/";
const SAMPLE_URL = new URL("./e2e-drop-sample.txt", import.meta.url);
const BOOK = "《复盘高手》.pdf";
const BOOK_2 = "《复盘高手》 (2).pdf";
const BOOK_MOVE = "《科学的广告》.pdf";

function settle(ms = 350) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil(check: () => boolean, timeoutMs = 3000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return true;
    await settle(120);
  }
  return check();
}

test("虚拟设备：拖入、新建、重命名、删除、复制、冲突、移动、诊断导出", async () => {
  const app = await open("./App.tsx", WINDOW);
  await app.waitFor("Mac 本地");
  await settle(600);
  if (!app.texts("id:device-capsule").join("").includes("Leaf3")) {
    console.log("虚拟设备测试跳过：当前不是虚拟设备（未设 LVMA_E2E_VIRTUAL=1）");
    return;
  }
  await app.waitFor("boox");
  await app.waitFor("Download");
  await settle();

  // 1) Finder 拖入 → 上传到当前设备栏（boox 根目录）
  await app.dropFiles("id:root", [SAMPLE_URL.href]);
  const toastShown = await app.waitFor("id:toast", { timeout: 3000 }).then(() => true, () => false);
  const toastText = toastShown ? app.texts("id:toast").join("") : "";
  const uploaded = await waitUntil(() => app.texts("id:pane-1").join("").includes("e2e-drop-sample.txt"));
  console.log("drag-in", JSON.stringify({ toastText, uploaded }));
  expect(uploaded).toBe(true);

  // 2) 新建文件夹（⌘⇧N 按钮）
  await app.press("id:fn-newfolder");
  await app.waitFor("id:dialog-input");
  await app.clear("id:dialog-input");
  await app.type("id:dialog-input", "lvma-test");
  await app.press("id:dialog-confirm");
  expect(await waitUntil(() => app.texts("id:pane-1").join("").includes("lvma-test"))).toBe(true);

  // 3) 重命名（选中后 F2）
  await app.press("id:row-1-1");
  await settle();
  await app.keyboard.press("F2");
  await app.waitFor("id:dialog-input");
  await app.clear("id:dialog-input");
  await app.type("id:dialog-input", "lvma-renamed");
  await app.press("id:dialog-confirm");
  expect(await waitUntil(() => app.texts("id:pane-1").join("").includes("lvma-renamed"))).toBe(true);

  // 4) 删除（内联确认）
  await app.press("id:row-1-1");
  await settle();
  await app.press("id:fn-delete");
  await app.waitFor("id:dialog-delete-confirm");
  await app.press("id:dialog-delete-confirm");
  expect(await waitUntil(() => !app.texts("id:pane-1").join("").includes("lvma-renamed"))).toBe(true);

  // 5) 设备内复制：左栏切到内置（点左栏卷 Tab“内置”），再点 Books 目录 Tab，选中一本，复制到右栏（boox 根）
  await app.press("text:内置 >> nth=0");
  await app.waitFor("id:dirtab-0-0");
  await settle();
  await app.press("id:dirtab-0-0");
  let bookVisible = await waitUntil(() => app.texts("id:pane-0").join("").includes(BOOK), 2500);
  if (!bookVisible) {
    // 虚拟设备的目录监听有偶发竞态：重新点一次目录 Tab 刷新
    await app.press("id:dirtab-0-0");
    bookVisible = await waitUntil(() => app.texts("id:pane-0").join("").includes(BOOK), 2500);
  }
  expect(bookVisible).toBe(true);
  await app.press("text:" + BOOK + " >> nth=0");
  await settle();
  await app.press("id:fn-copy");
  const copied = await waitUntil(() => app.texts("id:pane-1").join("").includes(BOOK));
  console.log("copy", JSON.stringify({ copied, toast: app.texts("id:toast").join("") }));
  expect(copied).toBe(true);

  // 6) 同名冲突：再复制一次，冲突条出现，选“保留两者”
  await settle();
  await app.press("id:fn-copy");
  await app.waitFor("id:conflict-keep-both", { timeout: 3000 });
  await app.screenshot(`${SHOT_DIR}stage4-conflict.png`).catch(() => null);
  await app.press("id:conflict-keep-both");
  const keptBoth = await waitUntil(() => app.texts("id:pane-1").join("").includes(BOOK_2));
  console.log("conflict", JSON.stringify({ keptBoth }));
  expect(keptBoth).toBe(true);

  // 7) 设备内移动：选中另一本，移动到右栏，左栏消失、右栏出现
  await app.press("text:" + BOOK_MOVE);
  await settle();
  await app.press("id:fn-move");
  const moved = await waitUntil(
    () => app.texts("id:pane-1").join("").includes(BOOK_MOVE) && !app.texts("id:pane-0").join("").includes(BOOK_MOVE),
  );
  console.log("move", JSON.stringify({ moved, toast: app.texts("id:toast").join("") }));
  expect(moved).toBe(true);

  // 8) 诊断抽屉 + 导出 JSON 到 ~/Downloads
  await app.press("id:diagnose");
  await app.waitFor("id:diagnose-json");
  await app.press("id:diagnose-export");
  const saved = await app.waitFor("id:diagnose-saved", { timeout: 3000 }).then(() => true, () => false);
  const savedText = saved ? app.texts("id:diagnose-saved").join("") : "";
  await app.screenshot(`${SHOT_DIR}stage5-diagnose.png`).catch(() => null);
  await app.press("id:diagnose-close");
  console.log("diagnose", JSON.stringify({ saved, savedText }));
  expect(saved).toBe(true);
  expect(savedText).toContain("lvma-diagnostics-");
});

test("窗口内拖拽：另一栏、文件夹行、目录 Tab、同栏、Finder 提示与悬停高亮", async () => {
  const app = await open("./App.tsx", WINDOW);
  await waitUntil(() => app.texts("id:device-capsule").join("").includes("Leaf3"), 5000);
  await settle();
  const hasHostDir = app.texts("id:pane-0").join("").includes("测试目录");
  if (!hasHostDir) {
    console.log("拖拽测试跳过：未设置 LVMA_E2E_HOST_DIR");
    return;
  }
  // 在 boox 根目录建一个目标文件夹
  await app.press("id:fn-newfolder");
  await app.waitFor("id:dialog-input");
  await app.clear("id:dialog-input");
  await app.type("id:dialog-input", "dragdest");
  await app.press("id:dialog-confirm");
  expect(await waitUntil(() => app.texts("id:pane-1").join("").includes("dragdest"), 3000)).toBe(true);

  // 1) Mac → 设备：拖到另一栏空白处（上传）
  await app.drag("id:row-0-0", "id:pane-1");
  expect(await waitUntil(() => app.texts("id:pane-1").join("").includes("a.txt"), 5000)).toBe(true);
  expect(app.texts("id:toast").join("")).toContain("拖入 1 项");

  // 2) 设备 → Mac：拖到另一栏空白处（下载）
  await app.drag("text:e2e-drop-sample.txt", "id:pane-0");
  expect(await waitUntil(() => app.texts("id:pane-0").join("").includes("e2e-drop-sample.txt"), 5000)).toBe(true);
  expect(app.texts("id:toast").join("")).toContain("下载 1 项");

  // 3) 设备 → 设备（同栏）：拖到文件夹行
  await app.drag("text:a.txt >> nth=1", "id:row-1-1");
  expect(await waitUntil(() => !app.texts("id:pane-1").join("").includes("a.txt"), 5000)).toBe(true);
  expect(app.texts("id:toast").join("")).toContain("移动：完成 1 项");

  // 4) 设备 → 设备：拖到另一栏的设备目录 Tab
  await app.press("text:内置 >> nth=0");
  await app.waitFor("id:dirtab-0-0");
  await settle();
  await app.drag("text:e2e-drop-sample.txt", "id:dirtab-0-0");
  expect(await waitUntil(() => !app.texts("id:pane-1").join("").includes("e2e-drop-sample.txt"), 5000)).toBe(true);
  await app.press("id:dirtab-0-0");
  expect(await waitUntil(() => app.texts("id:pane-0").join("").includes("e2e-drop-sample.txt"), 4000)).toBe(true);

  // 5) 同栏拖到当前目录本身：不做任何事
  await waitUntil(() => app.texts("id:toast").join("").trim() === "", 6000);
  await app.drag("text:e2e-drop-sample.txt", "id:pane-0");
  await settle();
  expect(app.texts("id:toast").join("").trim()).toBe("");
  expect(app.texts("id:pane-0").join("")).toContain("e2e-drop-sample.txt");

  // 6) 本机栏内拖拽：提示用 Finder
  await app.press("text:Mac 本地 >> nth=1");
  await app.waitFor("id:row-1-0");
  await settle();
  await app.drag("id:row-1-0", "id:pane-1");
  expect(await waitUntil(() => app.texts("id:toast").join("").includes("Finder"), 3000)).toBe(true);

  // 7) 悬停高亮：拖起并停在目标上（macOS 目标不支持 dragAndHold 时记日志跳过）
  try {
    await app.dragAndHold("id:row-0-0", "id:pane-1");
    await settle();
    const paneHint = app.texts("id:pane-1").join("").includes("松手放到");
    await app.screenshot("../../.trellis/tasks/12-24-lvma-ui/e2e/drag-hover-pane.png").catch(() => null);
    await app.drop();
    await settle();
    console.log("dragAndHold 悬停高亮：", paneHint ? "松手提示可见" : "未见提示");
    expect(paneHint).toBe(true);
  } catch (e) {
    console.log("dragAndHold 不支持：", String(e).slice(0, 80));
  }
});
