import { expect, open, test } from "nsh/test";

const WINDOW = { width: 1024, height: 640, platform: "macos" as const };
const SETTLE_MS = 200;

function settle(ms = SETTLE_MS): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil(predicate: () => boolean, timeout: number): Promise<boolean> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await settle(50);
  }
  return predicate();
}

function viewTexts(app: { texts: (selector?: string | null) => string[] }, selector: string): string {
  return app.texts(selector).join("");
}

// 悬停高亮只能靠 dragAndHold 观察（macOS 目标不支持，无头运行支持）。
test("悬停高亮：文件夹行、目录 Tab、整栏与松手提示（dragAndHold）", async () => {
  const app = await open("./App.tsx", WINDOW);
  await settle(900);
  if (!viewTexts(app, "id:device-capsule").includes("Leaf3")) {
    console.log("悬停测试跳过：未设置 LVMA_E2E_VIRTUAL");
    return;
  }
  if (!(await waitUntil(() => viewTexts(app, "id:pane-0").includes("测试目录"), 3000))) {
    console.log("悬停测试跳过：未设置 LVMA_E2E_HOST_DIR");
    return;
  }

  // 在 boox 根目录建目标文件夹，让它成为第二个目录 Tab
  await app.press("id:fn-newfolder");
  await app.waitFor("id:dialog-input");
  await app.clear("id:dialog-input");
  await app.type("id:dialog-input", "dragdest");
  await app.press("id:dialog-confirm");
  expect(await waitUntil(() => viewTexts(app, "id:pane-1").includes("dragdest"), 3000)).toBe(true);

  // 1) 悬停在文件夹行（host a.txt → 设备栏 boox 根的 Download 文件夹行）
  const rowBefore = app.viewStyle("id:row-1-0")?.backgroundColor;
  await app.dragAndHold("id:row-0-0", "id:row-1-0");
  await settle();
  const rowDuring = app.viewStyle("id:row-1-0")?.backgroundColor;
  const paneHintWhileOverRow = viewTexts(app, "id:pane-1").includes("松手放到");
  const shot1 = await app.screenshot("/Users/<user>/rexob/gits/lvma/.trellis/tasks/12-24-lvma-ui/e2e/drag-hover-folder-row.png").then((b) => b.length).catch((e) => String(e).slice(0, 80));
  console.log("shot1", shot1);
  expect(rowDuring).not.toBe(rowBefore);
  expect(paneHintWhileOverRow).toBe(false);
  await app.drop();
  await settle(600);
  expect(await waitUntil(() => viewTexts(app, "id:toast").includes("拖入 1 项"), 4000)).toBe(true);
  // 打开 Download 目录 Tab，确认 a.txt 已在里面
  await app.press("id:dirtab-1-0");
  expect(await waitUntil(() => viewTexts(app, "id:pane-1").includes("a.txt"), 3000)).toBe(true);

  // 2) 悬停在目录 Tab（host a.txt → 设备栏 dragdest 目录 Tab）
  const tabBefore = app.viewStyle("id:dirtab-1-1")?.backgroundColor;
  await app.dragAndHold("id:row-0-0", "id:dirtab-1-1");
  await settle();
  const tabDuring = app.viewStyle("id:dirtab-1-1")?.backgroundColor;
  const shot2 = await app.screenshot("/Users/<user>/rexob/gits/lvma/.trellis/tasks/12-24-lvma-ui/e2e/drag-hover-dir-tab.png").then((b) => b.length).catch((e) => String(e).slice(0, 80));
  console.log("shot2", shot2);
  expect(tabDuring).not.toBe(tabBefore);
  await app.drop();
  await settle(600);
  expect(await waitUntil(() => viewTexts(app, "id:toast").includes("拖入 1 项"), 4000)).toBe(true);
  await app.press("id:dirtab-1-1");
  expect(await waitUntil(() => viewTexts(app, "id:pane-1").includes("a.txt"), 3000)).toBe(true);

  // 3) 悬停在另一栏空白处（host b.txt → 设备栏 dragdest 当前目录）
  const paneBefore = app.viewStyle("id:pane-1")?.backgroundColor;
  await app.dragAndHold("id:row-0-1", "id:pane-1");
  await settle();
  const paneDuring = app.viewStyle("id:pane-1")?.backgroundColor;
  const hintShown = app.texts("id:drop-hint-1").length > 0 && viewTexts(app, "id:drop-hint-1").includes("松手放到");
  const shot3 = await app.screenshot("/Users/<user>/rexob/gits/lvma/.trellis/tasks/12-24-lvma-ui/e2e/drag-hover-pane.png").then((b) => b.length).catch((e) => String(e).slice(0, 80));
  console.log("shot3", shot3);
  expect(paneDuring).not.toBe(paneBefore);
  expect(hintShown).toBe(true);
  await app.drop();
  await settle(600);
  expect(await waitUntil(() => viewTexts(app, "id:toast").includes("拖入 1 项"), 4000)).toBe(true);
  expect(await waitUntil(() => viewTexts(app, "id:pane-1").includes("b.txt"), 3000)).toBe(true);

  console.log("hover ok");
});
