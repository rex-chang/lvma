import { computed, Text, View } from "nsh";
import { Button } from "nsh/base";
import { truncateMiddle } from "../format";
import {
  accentKey,
  cancelPendingDelete,
  confirmPendingDelete,
  pendingDelete,
  themeMode,
} from "../store";
import { BTN_INTERACTIVE, btnActiveStyle, btnHoverStyle, getTheme } from "../theme";

export function ConfirmDeleteModal() {
  const t = computed(() => getTheme(themeMode(), accentKey()));

  return () => {
    const pending = pendingDelete();
    if (!pending) return null;
    const th = t();
    const count = pending.entries.length;
    const shown = pending.entries.slice(0, 8);
    const remaining = count - shown.length;

    return (
      <View
        testID="confirm-delete-modal"
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 89,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "rgba(0, 0, 0, 0.50)",
        }}
      >
        <View
          onPress={cancelPendingDelete}
          style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
        />
        <View
          style={{
            width: 420,
            maxWidth: "90%",
            flexDirection: "column",
            borderRadius: 11,
            backgroundColor: th.elev,
            borderWidth: 1,
            borderColor: th.borderStrong,
            padding: 16,
            gap: 12,
            boxShadow: [{ x: 0, y: 16, blur: 36, color: "rgba(0,0,0,0.52)" }],
          }}
        >
          <Text style={{ fontSize: 13.5, fontWeight: "600", color: th.text }}>
            {`确认删除（${count} 项）`}
          </Text>

          <View
            style={{
              flexDirection: "column",
              gap: 4,
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderRadius: 7,
              backgroundColor: th.surfaceDim,
              borderWidth: 1,
              borderColor: th.border,
            }}
          >
            {shown.map((entry) => (
              <Text style={{ fontSize: 12, color: th.text2 }}>
                {truncateMiddle(entry.name, 42)}
              </Text>
            ))}
            {remaining > 0 ? (
              <Text style={{ fontSize: 11.5, color: th.text3 }}>
                {`以及另外 ${remaining} 项…`}
              </Text>
            ) : null}
          </View>

          <View
            style={{
              paddingHorizontal: 10,
              paddingVertical: 7,
              borderRadius: 6,
              backgroundColor: "rgba(248, 113, 113, 0.14)",
              borderWidth: 1,
              borderColor: "rgba(248, 113, 113, 0.35)",
            }}
          >
            <Text style={{ fontSize: 11.5, color: th.danger, fontWeight: "500" }}>
              {pending.isLocal
                ? "本地文件删除后不可恢复，且不会移入废纸篓。"
                : "删除后不可恢复，请确认后继续。"}
            </Text>
          </View>

          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button
              testID="confirm-delete-cancel"
              onPress={cancelPendingDelete}
              style={{
                ...BTN_INTERACTIVE,
                height: 26,
                paddingHorizontal: 12,
                borderRadius: 6,
                justifyContent: "center",
                backgroundColor: th.surfaceDim,
                borderWidth: 1,
                borderColor: th.borderStrong,
              }}
              hoverStyle={btnHoverStyle(th, "surface")}
              activeStyle={btnActiveStyle(th, "surface")}
            >
              <Text style={{ fontSize: 12, color: th.text2 }}>取消</Text>
            </Button>
            <Button
              testID="confirm-delete-confirm"
              onPress={() => void confirmPendingDelete()}
              style={{
                ...BTN_INTERACTIVE,
                height: 26,
                paddingHorizontal: 14,
                borderRadius: 6,
                justifyContent: "center",
                backgroundColor: th.danger,
              }}
              hoverStyle={btnHoverStyle(th, "danger")}
              activeStyle={btnActiveStyle(th, "danger")}
            >
              <Text style={{ fontSize: 12, fontWeight: "600", color: "#1c1917" }}>
                删除
              </Text>
            </Button>
          </View>
        </View>
      </View>
    );
  };
}
