// 驴马（Mule）界面入口：Native Shell 窗口 + Split Graphite 根视图。阶段 2。
import { effect, mount } from "nsh";
import { Window } from "nsh/desktop";
import { Root } from "./src/ui";
import { init } from "./src/state";
import { installMenu } from "./src/menu";

const WINDOW_WIDTH = 1024;
const WINDOW_HEIGHT = 640;

void init();
effect(() => installMenu());

mount(() => (
  <Window
    id="main"
    title="骡子"
    defaultSize={{ width: WINDOW_WIDTH, height: WINDOW_HEIGHT }}
    minSize={{ width: 880, height: 540 }}
    sizeToContent={false}
    titleBar={{ style: "hidden", height: 40 }}
  >
    <Root />
  </Window>
));
