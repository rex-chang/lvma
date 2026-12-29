import { computed, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import {
  accentKey,
  bootApp,
  connectionState,
  occupiedHolder,
  showToast,
  themeMode,
  type ConnectionState,
} from "../store";
import { BTN_INTERACTIVE, btnActiveStyle, btnHoverStyle, getTheme } from "../theme";

interface StateCopy {
  badge: string;
  badgeColor: "warn" | "danger" | "muted";
  title: string;
  description: string;
  primaryLabel: string;
}

function getStateCopy(state: Exclude<ConnectionState, "ready">, holder: string | null): StateCopy {
  switch (state) {
    case "daemon":
      return {
        badge: "系统进程占用",
        badgeColor: "warn",
        title: "ptpcamerad 正在占用设备",
        description:
          "macOS 自带的 ptpcamerad 守护进程正在持有 MTP 接口。出于系统安全考虑，骡子不会自动停用系统进程；请先退出相关相机/图片采集任务后重试连接。",
        primaryLabel: "重试连接",
      };
    case "occupied":
      return {
        badge: "应用占用",
        badgeColor: "warn",
        title: `设备被 ${holder || "其他应用"} 占用`,
        description:
          "MTP 接口同时只能由一个应用独占。请关闭占用该设备的程序（例如 OpenMTP、Android File Transfer 或访达同步窗口），然后点击重试。",
        primaryLabel: "重试连接",
      };
    case "mode":
      return {
        badge: "USB 模式不匹配",
        badgeColor: "warn",
        title: "未开启文件传输模式",
        description:
          "已检测到 USB 设备，但它当前可能处于充电或 ADB 模式。请在设备屏幕上拉下通知栏，将 USB 用途切换为「文件传输（MTP）」。",
        primaryLabel: "我已切换，重新检测",
      };
    case "gone":
      return {
        badge: "连接中断",
        badgeColor: "danger",
        title: "设备在传输中断开",
        description:
          "USB 连接已意外断开，正在进行的传输已安全中止。请检查数据线与接口是否松动，重新插入设备后再试。",
        primaryLabel: "重新连接",
      };
    case "empty":
    default:
      return {
        badge: "未连接",
        badgeColor: "muted",
        title: "等待插入设备",
        description:
          "请使用支持数据传输的 USB 线将电子书阅读器或 Android 设备连接到 Mac，并确保设备已解锁。",
        primaryLabel: "重新扫描",
      };
  }
}

export function StateOverlay() {
  const t = computed(() => getTheme(themeMode(), accentKey()));
  const scanning = signal(false);

  async function handleRescan(): Promise<void> {
    if (scanning()) return;
    scanning.set(true);
    const start = Date.now();
    try {
      await bootApp();
    } finally {
      const elapsed = Date.now() - start;
      if (elapsed < 260) {
        await new Promise((resolve) => setTimeout(resolve, 260 - elapsed));
      }
      scanning.set(false);
      if (connectionState() !== "ready") {
        showToast("未检测到可用 MTP 设备");
      }
    }
  }

  return () => {
    const state = connectionState();
    if (state === "ready") return null;
    const th = t();
    const isScanning = scanning();
    const copy = getStateCopy(state, occupiedHolder());
    const badgeBg =
      copy.badgeColor === "warn"
        ? th.warnBg
        : copy.badgeColor === "danger"
          ? "rgba(248, 113, 113, 0.14)"
          : th.elev;
    const badgeFg =
      copy.badgeColor === "warn"
        ? th.warn
        : copy.badgeColor === "danger"
          ? th.danger
          : th.text2;
    const badgeBorder =
      copy.badgeColor === "warn"
        ? th.warnBorder
        : copy.badgeColor === "danger"
          ? "rgba(248, 113, 113, 0.35)"
          : th.borderStrong;

    return (
      <View
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: th.surfaceDim,
          padding: 24,
        }}
      >
        <View
          style={{
            width: 440,
            maxWidth: "100%",
            flexDirection: "column",
            alignItems: "center",
            gap: 14,
            paddingHorizontal: 28,
            paddingVertical: 26,
            borderRadius: 12,
            backgroundColor: th.elev,
            borderWidth: 1,
            borderColor: th.borderStrong,
          }}
        >
          <View
            style={{
              paddingHorizontal: 10,
              paddingVertical: 3,
              borderRadius: 999,
              backgroundColor: badgeBg,
              borderWidth: 1,
              borderColor: badgeBorder,
            }}
          >
            <Text style={{ fontSize: 11, color: badgeFg, fontWeight: "600" }}>{copy.badge}</Text>
          </View>

          <Text style={{ fontSize: 16, fontWeight: "600", color: th.text, textAlign: "center" }}>
            {copy.title}
          </Text>

          <Text
            style={{
              fontSize: 12.5,
              lineHeight: 19,
              color: th.text2,
              textAlign: "center",
            }}
          >
            {copy.description}
          </Text>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 6 }}>
            <Button
              disabled={isScanning}
              onPress={() => void handleRescan()}
              style={{
                ...BTN_INTERACTIVE,
                paddingHorizontal: 16,
                paddingVertical: 7,
                borderRadius: 6,
                backgroundColor: th.accent,
                opacity: isScanning ? 0.65 : 1,
              }}
              hoverStyle={btnHoverStyle(th, "primary")}
              activeStyle={btnActiveStyle(th, "primary")}
            >
              <Text style={{ fontSize: 12.5, fontWeight: "600", color: th.accentFg }}>
                {isScanning ? "扫描中…" : copy.primaryLabel}
              </Text>
            </Button>
          </View>
        </View>
      </View>
    );
  };
}
