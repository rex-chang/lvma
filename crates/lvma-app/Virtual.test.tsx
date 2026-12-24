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
  await app.press("text:lvma-test");
  await settle();
  await app.keyboard.press("F2");
  await app.waitFor("id:dialog-input");
  await app.clear("id:dialog-input");
  await app.type("id:dialog-input", "lvma-renamed");
  await app.press("id:dialog-confirm");
  expect(await waitUntil(() => app.texts("id:pane-1").join("").includes("lvma-renamed"))).toBe(true);

  // 4) 删除（内联确认）
  await app.press("text:lvma-renamed");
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
