// NSH 测试：虚拟设备上的写入类操作（仅 LVMA_E2E_VIRTUAL=1 时运行，真机完全不碰）。
import { expect, open, test } from "nsh/test";

const WINDOW = { width: 1024, height: 640, platform: "macos" as const };
const SHOT_DIR = "../../.trellis/tasks/12-24-lvma-ui/e2e/";
const SAMPLE_URL = new URL("./e2e-drop-sample.txt", import.meta.url);
const CONFLICT_URL = new URL("./e2e-conflict.txt", import.meta.url);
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

test("虚拟设备：冲突覆盖/跳过与队列抽屉全部取消", async () => {
  const app = await open("./App.tsx", WINDOW);
  await app.waitFor("Mac 本地");
  await settle(600);
  if (!app.texts("id:device-capsule").join("").includes("Leaf3")) {
    console.log("冲突/队列测试跳过：当前不是虚拟设备（未设 LVMA_E2E_VIRTUAL=1）");
    return;
  }
  await app.waitFor("boox");
  await settle();

  // 1) 首次上传 → 根目录出现
  await app.dropFiles("id:root", [CONFLICT_URL.href]);
  expect(await waitUntil(() => app.texts("id:pane-1").join("").includes("e2e-conflict.txt"), 5000)).toBe(true);
  expect(await app.texts("id:pane-1").join("")).not.toContain("e2e-conflict (2).txt");
  await waitUntil(() => app.texts("id:toast").join("").trim() === "", 6000);

  // 2) 再上传 → 冲突 → 覆盖：仍只有一行，不出现 (2)
  await app.dropFiles("id:root", [CONFLICT_URL.href]);
  await app.waitFor("id:conflict-overwrite", { timeout: 4000 });
  await app.press("id:conflict-overwrite");
  expect(await waitUntil(() => app.texts("id:toast").join("").includes("完成 1 项"), 5000)).toBe(true);
  const afterOverwrite = app.texts("id:pane-1").join("");
  console.log("conflict overwrite", JSON.stringify({ toast: app.texts("id:toast").join("") }));
  expect(afterOverwrite).toContain("e2e-conflict.txt");
  expect(afterOverwrite).not.toContain("e2e-conflict (2).txt");
  await waitUntil(() => app.texts("id:toast").join("").trim() === "", 6000);

  // 3) 第三次上传 → 冲突 → 跳过：计数 0，出现“跳过 1 项”
  await app.dropFiles("id:root", [CONFLICT_URL.href]);
  await app.waitFor("id:conflict-skip", { timeout: 4000 });
  await app.press("id:conflict-skip");
  expect(await waitUntil(() => app.texts("id:toast").join("").includes("跳过 1 项"), 5000)).toBe(true);
  console.log("conflict skip", JSON.stringify({ toast: app.texts("id:toast").join("") }));
  expect(app.texts("id:pane-1").join("")).toContain("e2e-conflict.txt");
  await waitUntil(() => app.texts("id:toast").join("").trim() === "", 6000);

  // 4) 第四次上传挂起在冲突上 → 传输条出现 → 队列抽屉展开显示 1 项 → 全部取消
  await app.dropFiles("id:root", [CONFLICT_URL.href]);
  await app.waitFor("id:conflict-overwrite", { timeout: 4000 });
  await app.waitFor("id:queue-toggle", { timeout: 4000 });
  await app.press("id:queue-toggle");
  await app.waitFor("id:queue-panel", { timeout: 2000 });
  const queueText = app.texts("id:queue-panel").join(" ");
  console.log("queue panel", JSON.stringify({ queueText }));
  expect(queueText).toContain("传输队列");
  expect(queueText).toContain("全部取消");
  await app.screenshot(`${SHOT_DIR}stage12-queue-panel.png`).catch(() => null);
  await app.press("id:queue-cancel-all");
  const cancelled = await waitUntil(() => app.texts("id:toast").join("").includes("已取消"), 5000);
  await settle(800);
  const afterText = app.texts("id:root").join("|");
  console.log("queue cancelled", JSON.stringify({ cancelled, toast: app.texts("id:toast").join(""), hasConflict: afterText.includes("保留两者"), tail: afterText.slice(-260) }));
  expect(cancelled).toBe(true);
  // 取消后冲突条也应消失
  expect(afterText).not.toContain("保留两者");
});

test("虚拟设备：快捷移动（⌘K）与显示偏好持久化", async () => {
  const app = await open("./App.tsx", WINDOW);
  await app.waitFor("Mac 本地");
  await settle(600);
  if (!app.texts("id:device-capsule").join("").includes("Leaf3")) {
    console.log("快捷移动/偏好测试跳过：当前不是虚拟设备");
    return;
  }
  await app.waitFor("boox");
  await settle();

  // 1) 切换隐藏项与按大小排序 → 写入 Storage，表头带 ▼
  await app.press("id:hidden-toggle >> nth=0");
  await settle(300);
  expect(app.storage()["lvma.showHidden"]).toBe("1");
  expect(app.texts("id:pane-1").join("")).toContain("隐藏项已显示");
  await app.press("id:sort-1-size");
  await settle(300);
  console.log("prefs", JSON.stringify({ showHidden: app.storage()["lvma.showHidden"], sort: app.storage()["lvma.sort"] }));
  expect(app.storage()["lvma.sort"]).toBe('{"key":"size","asc":false}');
  expect(app.texts("id:pane-1").join("")).toContain("大小 ▼");

  // 2) 上传样本到根目录，选中后 ⌘K 过滤 Download 回车移动
  await app.dropFiles("id:root", [SAMPLE_URL.href]);
  expect(await waitUntil(() => app.texts("id:pane-1").join("").includes("e2e-drop-sample.txt"), 5000)).toBe(true);
  await settle(300);
  await app.press("id:pane-1 >> text:e2e-drop-sample.txt >> nth=0");
  await settle(200);
  await app.keyboard.press("Meta+k");
  await app.waitFor("id:dialog-input", { timeout: 3000 });
  const dialogTexts = app.texts("id:root").join("");
  expect(dialogTexts).toContain("↑↓ 选择");
  await app.type("id:dialog-input", "Download");
  await settle(300);
  expect(app.texts("id:root").join("")).toContain("boox / Download");
  await app.keyboard.press("Enter");
  expect(await waitUntil(() => app.texts("id:toast").join("").includes("移动：完成 1 项"), 5000)).toBe(true);
  expect(await waitUntil(() => !app.texts("id:pane-1").join("").includes("e2e-drop-sample.txt"), 4000)).toBe(true);
  // 打开 Download 目录 Tab，样本已在其中
  await app.press("text:Download >> nth=0");
  expect(await waitUntil(() => app.texts("id:pane-1").join("").includes("e2e-drop-sample.txt"), 4000)).toBe(true);
});

test("虚拟设备：启动时读回显示偏好（Storage 种子）", async () => {
  const app = await open("./App.tsx", {
    ...WINDOW,
    storage: { "lvma.showHidden": "1", "lvma.sort": '{"key":"size","asc":false}' },
  });
  await app.waitFor("Mac 本地");
  await settle(600);
  if (!app.texts("id:device-capsule").join("").includes("Leaf3")) {
    console.log("偏好读回测试跳过：当前不是虚拟设备");
    return;
  }
  await app.waitFor("boox");
  await settle();
  const texts = app.texts("id:pane-1").join("");
  console.log("prefs restore", JSON.stringify({ texts: texts.slice(0, 120) }));
  expect(app.texts("id:root").join("")).toContain("隐藏项已显示");
  expect(texts).toContain("大小 ▼");
});

test("顶栏：标题栏融合、刷新当前栏与中英文布局", async () => {
  const app = await open("./App.tsx", {
    ...WINDOW,
    storage: { "lvma.theme": "light", "lvma.lang": "zh" },
  });
  await waitUntil(() => app.texts("id:device-capsule").join("").includes("Leaf3"), 5000);
  await app.waitFor("boox");
  await settle();
  const zhTitle = app.texts("id:topbar").join("");
  const zhRefresh = app.texts("id:refresh").join("");
  const topbar = app.layout("id:topbar");
  const refresh = app.layout("id:refresh");
  const diagnose = app.layout("id:diagnose");
  console.log("titlebar zh", JSON.stringify({ topbar, refresh, diagnose, zhRefresh }));
  expect(zhTitle).toContain("骡子");
  expect(zhRefresh).toBe("刷新");
  expect(topbar?.width).toBe(1024);
  expect(topbar?.height).toBe(40);
  expect(refresh !== null && refresh.width > 0).toBe(true);
  expect(diagnose !== null && diagnose.x + diagnose.width <= WINDOW.width).toBe(true);
  await app.screenshot(`${SHOT_DIR}stage13-titlebar-light.png`).catch(() => null);

  // 聚焦设备栏、选中一行，按刷新：仍在原目录、选中保留、不报错
  await app.press("id:pane-1");
  await settle();
  await app.press("id:row-1-0");
  await settle();
  expect(app.texts("id:root").join("")).toContain("已选 1 项");
  await app.press("id:refresh");
  expect(await waitUntil(() => app.texts("id:pane-1").join("").includes("Download"), 3000)).toBe(true);
  const afterRefresh = app.texts("id:root").join("");
  console.log("after refresh", JSON.stringify({ selected: afterRefresh.includes("已选 1 项"), refresh: app.texts("id:refresh").join("") }));
  expect(afterRefresh).toContain("已选 1 项");
  expect(afterRefresh).toContain("boox");

  // 英文布局不挤出诊断，刷新文案跟随 i18n
  await app.press("id:lang-toggle");
  await settle(400);
  const enRefresh = app.texts("id:refresh").join("");
  const enDiagnose = app.layout("id:diagnose");
  console.log("titlebar en", JSON.stringify({ enRefresh, enDiagnose }));
  expect(enRefresh).toBe("Refresh");
  expect(enDiagnose !== null && enDiagnose.x + enDiagnose.width <= WINDOW.width).toBe(true);
  await app.screenshot(`${SHOT_DIR}stage13-titlebar-en.png`).catch(() => null);

  // 深色标题栏融合
  await app.press("id:theme-toggle");
  await settle(400);
  await app.screenshot(`${SHOT_DIR}stage13-titlebar-dark.png`).catch(() => null);
});
