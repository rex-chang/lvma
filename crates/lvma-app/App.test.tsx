// `nsh test` 无头运行：阶段 1 骨架能挂载并显示状态行。
import { expect, open, test } from "nsh/test";

test("骨架挂载", async () => {
  const app = await open("./App.tsx");
  expect(app.texts()).toContain("驴马");
});
