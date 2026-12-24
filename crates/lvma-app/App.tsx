// 驴马（lvma）界面骨架：窗口、顶栏、状态行、两栏占位。阶段 1。
import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { Lvma } from "lvma-native";

interface DeviceInfo {
  key: { location_id: number; serial: string | null };
  manufacturer: string | null;
  model: string | null;
}

const WINDOW_WIDTH = 1024;
const WINDOW_HEIGHT = 640;
const TOPBAR_HEIGHT = 40;
const STATUS_HEIGHT = 24;

const devices = signal<DeviceInfo[]>([]);
const status = signal("正在查找设备…");

async function refreshDevices() {
  try {
    const list = JSON.parse(await Lvma.devices()) as DeviceInfo[];
    devices.set(list);
    status.set(list.length > 0 ? `发现 ${list.length} 台设备` : "等待 MTP 设备插入");
  } catch (error) {
    status.set(`设备枚举失败：${String(error)}`);
  }
}

function App() {
  refreshDevices();
  return (
    <View style={{ flex: 1, backgroundColor: "#1c1d21" }}>
      <View
        style={{
          height: TOPBAR_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 12,
          paddingRight: 12,
          gap: 10,
          backgroundColor: "#23252a",
          borderBottomWidth: 1,
          borderBottomColor: "#2e3138",
        }}
      >
        <Text style={{ fontSize: 12, color: "#eceef2" }}>驴马</Text>
        <Text style={{ fontSize: 12, color: "#a0a6b3" }}>
          {() => devices().map((d) => d.model ?? "MTP 设备").join(" · ") || "未连接设备"}
        </Text>
      </View>
      <View style={{ flex: 1, flexDirection: "row" }}>
        <View style={{ flex: 1, borderRightWidth: 1, borderRightColor: "#2e3138" }} />
        <View style={{ flex: 1 }} />
      </View>
      <View
        style={{
          height: STATUS_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 12,
          paddingRight: 12,
          backgroundColor: "#18191d",
          borderTopWidth: 1,
          borderTopColor: "#2e3138",
        }}
      >
        <Text style={{ fontSize: 11, color: "#a0a6b3" }}>{status}</Text>
      </View>
    </View>
  );
}

mount(() => (
  <Window
    id="main"
    title="驴马"
    defaultSize={{ width: WINDOW_WIDTH, height: WINDOW_HEIGHT }}
    minSize={{ width: 880, height: 540 }}
  >
    {App}
  </Window>
));
