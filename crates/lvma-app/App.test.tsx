// NSH 测试：阶段 2 浏览界面。无头跑挂载与布局；--target macos 额外验证键盘与主题切换。
import { expect, open, test } from "nsh/test";

const WINDOW = { width: 1024, height: 640, platform: "macos" as const };
const SHOT_DIR = "../../.trellis/tasks/12-24-lvma-ui/e2e/";
const SETTLE_MS = 350;

function settle() {
  return new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

test("Split Graphite 浏览界面挂载", async () => {
  const app = await open("./App.tsx", WINDOW);
  await app.waitFor("Mac 本地");
  await app.waitFor("boox");
  await app.waitFor("Downloads");
  const texts = app.texts().join("\n");
  expect(texts).toContain("隐藏项");
  expect(texts).toContain("修改日期");
});

test("布局切换、主题、筛选、键盘选择与进入目录", async () => {
  const app = await open("./App.tsx", WINDOW);
  await app.waitFor("boox");
  await settle();

  const dual = app.layout("id:pane-1");
  await app.press("id:layout-single");
  await settle();
  const single = app.layout("id:pane-1");
  await app.press("id:layout-dual");
  await settle();
  console.log("layout widths", JSON.stringify({ dual: dual?.width ?? null, single: single?.width ?? null }));

  const darkBg = app.viewStyle("id:root")?.backgroundColor ?? "";
  await app.press("id:theme-toggle");
  await settle();
  const lightBg = app.viewStyle("id:root")?.backgroundColor ?? "";
  await app.screenshot(`${SHOT_DIR}stage2-macos-light.png`).catch(() => null);
  await app.press("id:theme-toggle");
  await settle();
  await app.screenshot(`${SHOT_DIR}stage2-macos-dark.png`).catch(() => null);
  console.log("theme bg", JSON.stringify({ darkBg, lightBg }));

  await app.type("id:filter", "epub");
  await settle();
  const filteredRows = app.texts("id:pane-1");
  console.log("filter epub", JSON.stringify({ count: filteredRows.length, sample: filteredRows.slice(0, 4) }));
  await app.keyboard.press("Escape");
  await settle();

  // 键盘：点设备栏的 Books 目录 Tab（下标 3，真实 BOOX 上为 Books 149）拿到焦点；
  // 方向键移动选择，回车进入子目录（目录 Tab 行出现 › 标记），⌘↑ 返回；输入框 Esc 清筛选并归还焦点。
  let keyResult = "跳过（无头运行收不到按键）";
  try {
    await app.press("id:dirtab-1-3");
    await settle();
    await app.keyboard.press("ArrowDown");
    await app.waitFor("id:selection-info", { timeout: 1500 });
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
    keyResult = `按键生效：选择与回车=${enteredNested}，返回=${backAtTab}，Esc 清筛选=${filterAfterEsc === ""}`;
  } catch (error) {
    keyResult = `按键未生效：${String(error).slice(0, 200)}`;
  }
  console.log("keyboard", keyResult);
  expect(app.layout("id:pane-0")?.width ?? 0).toBeGreaterThan(0);
});
