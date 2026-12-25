import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import {
  accentKey,
  diagnosticsData,
  diagnosticsOpen,
  exportDiagnosticsFile,
  openDiagnostics,
  themeMode,
} from "../store";
import { getTheme } from "../theme";

function formatJson(raw: string | undefined): string {
  if (!raw) return "正在采集诊断信息…";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function DiagnosticsModal() {
  if (!diagnosticsOpen()) return null;

  const t = getTheme(themeMode(), accentKey());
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
          backgroundColor: t.elev,
          borderWidth: 1,
          borderColor: t.borderStrong,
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
            borderBottomColor: t.border,
            backgroundColor: t.chrome,
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: "600", color: t.text }}>诊断快照</Text>
          <Button onPress={close} style={{ paddingHorizontal: 6, paddingVertical: 2 }}>
            <Text style={{ fontSize: 12, color: t.text2 }}>关闭</Text>
          </Button>
        </View>

        <View style={{ flexDirection: "column", gap: 10, padding: 14 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <View
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 5,
                backgroundColor: t.surfaceDim,
                borderWidth: 1,
                borderColor: t.border,
              }}
            >
              <Text style={{ fontSize: 11.5, color: t.text2 }}>
                结论：{diag?.verdict ?? "检测中"}
              </Text>
            </View>
            <View
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 5,
                backgroundColor: t.surfaceDim,
                borderWidth: 1,
                borderColor: t.border,
              }}
            >
              <Text style={{ fontSize: 11.5, color: t.text2, fontVariant: ["tabular-nums"] }}>
                设备数：{diag?.deviceCount ?? 0}
              </Text>
            </View>
            <View
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 5,
                backgroundColor: t.surfaceDim,
                borderWidth: 1,
                borderColor: t.border,
              }}
            >
              <Text style={{ fontSize: 11.5, color: t.text2 }}>
                ptpcamerad：{diag?.daemonRunning ? "运行中" : "未运行"}
              </Text>
            </View>
            {diag?.holder ? (
              <View
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 5,
                  backgroundColor: t.warnBg,
                  borderWidth: 1,
                  borderColor: t.warnBorder,
                }}
              >
                <Text style={{ fontSize: 11.5, color: t.warnText }}>占用：{diag.holder}</Text>
              </View>
            ) : null}
          </View>

          <Scroll
            style={{
              height: 300,
              borderRadius: 8,
              backgroundColor: t.surfaceDim,
              borderWidth: 1,
              borderColor: t.border,
            }}
          >
            <View style={{ padding: 12 }}>
              <Text
                style={{
                  fontSize: 11.5,
                  lineHeight: 17,
                  color: t.text2,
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
            borderTopColor: t.border,
            backgroundColor: t.chrome,
          }}
        >
          <Button
            onPress={() => void openDiagnostics()}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 6,
              backgroundColor: t.surface,
              borderWidth: 1,
              borderColor: t.borderStrong,
            }}
          >
            <Text style={{ fontSize: 12, color: t.text }}>重新检测</Text>
          </Button>
          <Button
            onPress={() => void exportDiagnosticsFile()}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 6,
              backgroundColor: t.accent,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.accentFg }}>导出诊断文件</Text>
          </Button>
          <Button
            onPress={close}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 6,
              backgroundColor: t.surface,
              borderWidth: 1,
              borderColor: t.borderStrong,
            }}
          >
            <Text style={{ fontSize: 12, color: t.text }}>关闭</Text>
          </Button>
        </View>
      </View>
    </View>
  );
}
