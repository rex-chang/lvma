import { LvmaBridge } from "lvma-native";
import { describe, expect, open, test } from "nsh/test";
import { computeBatchRename } from "./src/rename";

const WINDOW = { width: 1024, height: 640, platform: "macos" as const };
const BOOT_TIMEOUT_MS = 10_000;
const TEST_TIMEOUT_MS = 30_000;

async function openReadyApp() {
  const app = await open("./App.tsx", WINDOW);
  await app.waitUntil(
    () => app.texts().some((text) => text.includes("Leaf3 (Virtual)")),
    { timeout: BOOT_TIMEOUT_MS },
  );
  return app;
}

describe("lvma virtual device e2e", () => {
  test(
    "discovers virtual device and dual storages with capacity labels",
    async () => {
      const app = await openReadyApp();
      const allTexts = app.texts();

      expect(allTexts.some((text) => text.includes("Leaf3 (Virtual)"))).toBe(true);
      expect(allTexts.some((text) => text.includes("内置存储") && text.includes("余"))).toBe(true);
      expect(allTexts.some((text) => text.includes("boox") && text.includes("余"))).toBe(true);

      expect(app.shows("id:pane-left")).toBe(true);
      expect(app.shows("id:pane-right")).toBe(true);

      const rightTexts = app.texts("id:pane-right");
      expect(rightTexts.some((text) => text.includes("Books"))).toBe(true);
      expect(rightTexts.some((text) => text.includes("Note"))).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "toggles single/dual layout and list/grid view modes cleanly",
    async () => {
      const app = await openReadyApp();

      // Default is TC dual pane + list view
      expect(app.shows("id:pane-left")).toBe(true);
      expect(app.shows("id:pane-right")).toBe(true);
      expect(app.texts("id:pane-left").some((text) => text.includes("名称"))).toBe(true);

      // Switch to single pane and back to TC dual pane
      await app.press("label:单栏布局");
      await app.waitUntil(() => !app.shows("id:pane-right"), { timeout: 5_000 });
      expect(app.shows("id:pane-left")).toBe(true);
      expect(app.shows("id:pane-right")).toBe(false);

      await app.press("label:TC 双栏布局");
      await app.waitFor("id:pane-right", { timeout: 5_000 });
      expect(app.shows("id:pane-left")).toBe(true);
      expect(app.shows("id:pane-right")).toBe(true);

      // Switch to grid view and back to list view
      await app.press("label:图标网格视图");
      await app.waitUntil(
        () => !app.texts("id:pane-left").some((text) => text.includes("修改日期")),
        { timeout: 5_000 },
      );
      expect(app.shows("id:pane-left")).toBe(true);
      expect(app.shows("id:pane-right")).toBe(true);

      await app.press("label:列表视图");
      await app.waitUntil(
        () => app.texts("id:pane-left").some((text) => text.includes("修改日期")),
        { timeout: 5_000 },
      );
      expect(app.texts("id:pane-left").some((text) => text.includes("大小"))).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "computes batch rename rules, detects conflicts, and opens modal cleanly",
    async () => {
      const sampleItems = [
        { key: "1", name: "draft-01.epub", isFolder: false },
        { key: "2", name: "draft-02.pdf", isFolder: false },
        { key: "3", name: "Notes", isFolder: true },
      ];

      // Replace mode preserves extensions
      const replaced = computeBatchRename(sampleItems, {
        mode: "replace",
        find: "draft",
        replaceWith: "final",
      });
      expect(replaced.map((row) => row.newName)).toEqual([
        "final-01.epub",
        "final-02.pdf",
        "Notes",
      ]);
      expect(replaced[0]?.isChanged).toBe(true);
      expect(replaced[2]?.isChanged).toBe(false);
      expect(replaced.some((row) => row.isConflict)).toBe(false);

      // Affix mode inserts prefix/suffix before extension on files, full name on folders
      const affixed = computeBatchRename(sampleItems, {
        mode: "affix",
        prefix: "2026_",
        suffix: "_ok",
      });
      expect(affixed.map((row) => row.newName)).toEqual([
        "2026_draft-01_ok.epub",
        "2026_draft-02_ok.pdf",
        "2026_Notes_ok",
      ]);
      expect(affixed.some((row) => row.isConflict)).toBe(false);

      // Sequence mode applies start number and zero padding
      const sequenced = computeBatchRename(sampleItems.slice(0, 2), {
        mode: "sequence",
        template: "Vol_",
        start: 9,
        padding: 2,
      });
      expect(sequenced.map((row) => row.newName)).toEqual(["Vol_09.epub", "Vol_10.pdf"]);
      expect(sequenced.some((row) => row.isConflict)).toBe(false);

      // Duplicate target names (case-insensitive) trigger conflict detection
      const dupConflicts = computeBatchRename(
        [
          { key: "a", name: "a.epub", isFolder: false },
          { key: "b", name: "b.EPUB", isFolder: false },
        ],
        { mode: "sequence", template: "same", start: 1, padding: 0 },
      );
      expect(dupConflicts[0]?.isConflict).toBe(false);
      expect(dupConflicts[1]?.isConflict).toBe(false);

      const exactDup = computeBatchRename(
        [
          { key: "a", name: "alpha.epub", isFolder: false },
          { key: "b", name: "beta.epub", isFolder: false },
        ],
        { mode: "replace", find: "alpha", replaceWith: "beta" },
      );
      expect(exactDup[0]?.newName).toBe("beta.epub");
      expect(exactDup[1]?.newName).toBe("beta.epub");
      expect(exactDup[0]?.isConflict).toBe(true);
      expect(exactDup[1]?.isConflict).toBe(true);

      // Invalid name containing path separator triggers conflict
      const invalidName = computeBatchRename(
        [{ key: "x", name: "safe.epub", isFolder: false }],
        { mode: "affix", prefix: "bad/", suffix: "" },
      );
      expect(invalidName[0]?.isConflict).toBe(true);

      // Open BatchRenameModal via More menu (works in both headless and macOS targets)
      const app = await openReadyApp();
      await app.press("label:更多操作");
      await app.waitUntil(
        () => app.texts().some((text) => text.includes("批量重命名")),
        { timeout: 5_000 },
      );
      await app.press("text:批量重命名…");
      await app.waitUntil(
        () => app.texts().some((text) => text.includes("查找与替换")),
        { timeout: 5_000 },
      );
      expect(app.texts().some((text) => text.includes("添加前后缀"))).toBe(true);
      expect(app.texts().some((text) => text.includes("序列化编号"))).toBe(true);

      await app.press("text:添加前后缀");
      expect(app.texts().some((text) => text.includes("前缀（扩展名前）"))).toBe(true);

      await app.press("text:序列化编号");
      expect(app.texts().some((text) => text.includes("补零位数"))).toBe(true);

      await app.press("text:取消");
      await app.waitUntil(
        () => !app.texts().some((text) => text.includes("预计变更")),
        { timeout: 5_000 },
      );
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "returns a valid diagnostics JSON snapshot containing the virtual device",
    async () => {
      const diag = await LvmaBridge.diagnose();

      expect(typeof diag.verdict).toBe("string");
      expect(diag.deviceCount).toBeGreaterThanOrEqual(1);
      expect(diag.json.length).toBeGreaterThan(0);

      const parsed: unknown = JSON.parse(diag.json);
      expect(typeof parsed).toBe("object");
      expect(parsed).not.toBeNull();
      expect(diag.json).toContain("Leaf3 (Virtual)");
    },
    TEST_TIMEOUT_MS,
  );
});
