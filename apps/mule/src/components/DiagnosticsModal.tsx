import { computed, Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import {
  accentKey,
  diagnosticsData,
  diagnosticsOpen,
  exportDiagnosticsFile,
  openDiagnostics,
  themeMode,
} from "../store";
import { BTN_INTERACTIVE, btnActiveStyle, btnHoverStyle, getTheme } from "../theme";

function formatJson(raw: string | undefined): string {
  if (!raw) return "正在采集诊断信息…";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function DiagnosticsModal() {
  const t = computed(() => getTheme(themeMode(), accentKey()));

  return () => {
    if (!diagnosticsOpen()) return null;
    const th = t();
    const diag = diagnosticsData();
    const close = () => diagnosticsOpen.set(false);

    return (
      <View
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 85,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "rgba(0, 0, 0, 0.55)",
        }}
      >
        <View
          onPress={close}
          style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
        />

        <View
          style={{
            width: 640,
            maxWidth: "94%",
            maxHeight: 500,
            flexDirection: "column",
            borderRadius: 12,
            backgroundColor: th.elev,
            borderWidth: 1,
            borderColor: th.borderStrong,
            overflow: "hidden",
            boxShadow: [{ x: 0, y: 18, blur: 40, color: "rgba(0,0,0,0.52)" }],
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 16,
              paddingVertical: 11,
              borderBottomWidth: 1,
              borderBottomColor: th.border,
              backgroundColor: th.chrome,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: "600", color: th.text }}>诊断快照</Text>
            <Button
              onPress={close}
              style={{ ...BTN_INTERACTIVE, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}
              hoverStyle={btnHoverStyle(th, "ghost")}
              activeStyle={btnActiveStyle(th, "ghost")}
            >
              <Text style={{ fontSize: 12, color: th.text2 }}>关闭</Text>
            </Button>
          </View>

          <View style={{ flexDirection: "column", gap: 10, padding: 14 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <View
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 5,
                  backgroundColor: th.surfaceDim,
                  borderWidth: 1,
                  borderColor: th.border,
                }}
              >
                <Text style={{ fontSize: 11.5, color: th.text2 }}>
                  结论：{diag?.verdict ?? "检测中"}
                </Text>
              </View>
              <View
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 5,
                  backgroundColor: th.surfaceDim,
                  borderWidth: 1,
                  borderColor: th.border,
                }}
              >
                <Text style={{ fontSize: 11.5, color: th.text2, fontVariant: ["tabular-nums"] }}>
                  设备数：{diag?.deviceCount ?? 0}
                </Text>
              </View>
              <View
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 5,
                  backgroundColor: th.surfaceDim,
                  borderWidth: 1,
                  borderColor: th.border,
                }}
              >
                <Text style={{ fontSize: 11.5, color: th.text2 }}>
                  ptpcamerad：{diag?.daemonRunning ? "运行中" : "未运行"}
                </Text>
              </View>
              {diag?.holder ? (
                <View
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    borderRadius: 5,
                    backgroundColor: th.warnBg,
                    borderWidth: 1,
                    borderColor: th.warnBorder,
                  }}
                >
                  <Text style={{ fontSize: 11.5, color: th.warnText }}>占用：{diag.holder}</Text>
                </View>
              ) : null}
            </View>

            <Scroll
              style={{
                height: 300,
                borderRadius: 8,
                backgroundColor: th.surfaceDim,
                borderWidth: 1,
                borderColor: th.border,
              }}
            >
              <View style={{ padding: 12 }}>
                <Text
                  style={{
                    fontSize: 11.5,
                    lineHeight: 17,
                    color: th.text2,
                    fontFamily: "Menlo",
                    userSelect: "text",
                  }}
                >
                  {formatJson(diag?.json)}
                </Text>
              </View>
            </Scroll>
          </View>

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "flex-end",
              gap: 8,
              paddingHorizontal: 16,
              paddingVertical: 11,
              borderTopWidth: 1,
              borderTopColor: th.border,
              backgroundColor: th.chrome,
            }}
          >
            <Button
              onPress={() => void openDiagnostics()}
              style={{
                ...BTN_INTERACTIVE,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 6,
                backgroundColor: th.surface,
                borderWidth: 1,
                borderColor: th.borderStrong,
              }}
              hoverStyle={btnHoverStyle(th, "surface")}
              activeStyle={btnActiveStyle(th, "surface")}
            >
              <Text style={{ fontSize: 12, color: th.text }}>重新检测</Text>
            </Button>
            <Button
              onPress={() => void exportDiagnosticsFile()}
              style={{
                ...BTN_INTERACTIVE,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 6,
                backgroundColor: th.accent,
              }}
              hoverStyle={btnHoverStyle(th, "primary")}
              activeStyle={btnActiveStyle(th, "primary")}
            >
              <Text style={{ fontSize: 12, fontWeight: "600", color: th.accentFg }}>导出诊断文件</Text>
            </Button>
            <Button
              onPress={close}
              style={{
                ...BTN_INTERACTIVE,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 6,
                backgroundColor: th.surface,
                borderWidth: 1,
                borderColor: th.borderStrong,
              }}
              hoverStyle={btnHoverStyle(th, "surface")}
              activeStyle={btnActiveStyle(th, "surface")}
            >
              <Text style={{ fontSize: 12, color: th.text }}>关闭</Text>
            </Button>
          </View>
        </View>
      </View>
    );
  };
}
