// NSH 测试：浏览界面。无头跑挂载与布局；--target macos 额外验证按键。
// 真实设备（不设 MULE_E2E_VIRTUAL）跑键盘与目录 Tab；虚拟设备跑 Virtual.test.tsx。
import { expect, open, test } from "nsh/test";

const WINDOW = { width: 1024, height: 640, platform: "macos" as const };
const SHOT_DIR = "../../.trellis/tasks/12-24-mule-ui/e2e/";
const SETTLE_MS = 350;

function settle(ms = SETTLE_MS) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isVirtual(app: { texts(selector?: string | null): string[] }): boolean {
  return app.texts("id:device-capsule").join("").includes("Leaf3");
}

test("Split Graphite 浏览界面挂载", async () => {
  const app = await open("./App.tsx", WINDOW);
  await app.waitFor("骡子");
  await settle(900);
  const texts = app.texts().join("\n");
  expect(texts).toContain("单栏");
  expect(texts).toContain("TC 双栏");
  if (texts.includes("boox")) {
    expect(texts).toContain("Mac 本地");
    expect(texts).toContain("Downloads");
    expect(texts).toContain("隐藏项");
    expect(texts).toContain("修改日期");
  } else {
    // 没插设备时给出“等待 MTP 设备插入”面板
    const waiting = texts.includes("等待 MTP 设备插入");
    const occupied = texts.includes("设备被别的程序占用");
    expect(waiting || occupied).toBe(true);
    expect(texts).toContain(waiting ? "重新检测" : "重试连接");
  }
});

test("布局切换、主题切换、筛选", async () => {
  const app = await open("./App.tsx", WINDOW);
  await app.waitFor("骡子");
  await settle(900);
  if (!app.texts().join("\n").includes("boox")) {
    console.log("布局/主题测试跳过：没有连接设备");
    return;
  }

  const dual = app.layout("id:pane-1");
  await app.press("id:layout-single");
  await settle();
  const single = app.layout("id:pane-1");
  await app.press("id:layout-dual");
  await settle();
  console.log("layout widths", JSON.stringify({ dual: dual?.width ?? null, single: single?.width ?? null }));
  expect(dual?.width).toBe(496);
  expect(single?.width).toBe(1024);

  const darkBg = app.viewStyle("id:root")?.backgroundColor ?? "";
  await app.press("id:theme-toggle");
  await settle();
  const lightBg = app.viewStyle("id:root")?.backgroundColor ?? "";
  await app.screenshot(`${SHOT_DIR}stage2-macos-light.png`).catch(() => null);
  await app.press("id:theme-toggle");
  await settle();
  await app.screenshot(`${SHOT_DIR}stage2-macos-dark.png`).catch(() => null);
  console.log("theme bg", JSON.stringify({ darkBg, lightBg }));
  expect(darkBg).not.toBe(lightBg);

  await app.type("id:filter", "epub");
  await settle();
  console.log("filter epub", JSON.stringify(app.texts("id:pane-1").slice(0, 2)));
  await app.keyboard.press("Escape");
  await settle();
});

test("真实设备：键盘选择、进入、返回", async () => {
  const app = await open("./App.tsx", WINDOW);
  await app.waitFor("骡子");
  await settle(900);
  if (!app.texts().join("\n").includes("boox")) {
    console.log("键盘测试跳过：没有连接设备");
    return;
  }
  if (isVirtual(app)) {
    console.log("键盘测试跳过：虚拟设备模式");
    return;
  }
  // 点设备栏的 Books 目录 Tab（根目录文件夹排序后下标 3），让根视图拿到焦点。
  await app.press("id:dirtab-1-3");
  await settle();
  await app.keyboard.press("ArrowDown");
  const selected = await app.waitFor("id:selection-info", { timeout: 1500 }).then(() => true, () => false);
  if (!selected) {
    console.log("键盘测试跳过：无头运行收不到按键");
    return;
  }
  expect(app.texts("id:selection-info")).toContain("已选 1 项");
  await app.keyboard.press("Enter");
  await settle();
  const enteredNested = app.texts("id:pane-1").join("").includes("›");
  await app.keyboard.press("Meta+ArrowUp");
  await settle();
  const backAtTab = !app.texts("id:pane-1").join("").includes("›");
  await app.type("id:filter", "x");
  await settle();
  await app.keyboard.press("Escape");
  await settle();
  const filterAfterEsc = app.texts("id:filter").join("");
  console.log("keyboard", JSON.stringify({ enteredNested, backAtTab, filterCleared: filterAfterEsc === "" }));
  expect(enteredNested).toBe(true);
  expect(backAtTab).toBe(true);
  expect(filterAfterEsc).toBe("");
});

test("语言切换：中文 ↔ English", async () => {
  const app = await open("./App.tsx", WINDOW);
  await app.waitFor("TC 双栏");
  await app.press("id:lang-toggle");
  await app.waitFor("TC Dual");
  const texts = app.texts().join("\n");
  expect(texts).toContain("New folder");
  expect(texts).toContain("Diagnose");
  await app.press("id:lang-toggle");
  await app.waitFor("TC 双栏");
});
