import { computed, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import {
  accentKey,
  renameSelected,
  renameTarget,
  themeMode,
} from "../store";
import { BTN_INTERACTIVE, btnActiveStyle, btnHoverStyle, getTheme } from "../theme";

export function RenameModal() {
  const initial = renameTarget();
  if (!initial) return null;
  const activeTarget = initial;

  const t = computed(() => getTheme(themeMode(), accentKey()));
  const draft = signal(activeTarget.entry.name);

  function close(): void {
    renameTarget.set(null);
  }

  function submit(): void {
    const next = draft().trim();
    if (next.length === 0 || next === activeTarget.entry.name) {
      close();
      return;
    }
    close();
    void renameSelected(activeTarget.side, activeTarget.entry, next);
  }

  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 88,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "rgba(0, 0, 0, 0.50)",
      }}
    >
      <View
        onPress={close}
        style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
      />
      <View
        style={{
          width: 420,
          maxWidth: "90%",
          flexDirection: "column",
          borderRadius: 11,
          backgroundColor: t().elev,
          borderWidth: 1,
          borderColor: t().borderStrong,
          padding: 16,
          gap: 12,
          boxShadow: [{ x: 0, y: 16, blur: 36, color: "rgba(0,0,0,0.52)" }],
        }}
      >
        <Text style={{ fontSize: 13.5, fontWeight: "600", color: t().text }}>
          {activeTarget.entry.isFolder ? "重命名文件夹" : "重命名文件"}
        </Text>
        <Input
          autoFocus
          value={draft()}
          onChange={(e) => draft.set(e.value)}
          onSubmit={submit}
          style={{
            height: 30,
            fontSize: 12.5,
            color: t().text,
            backgroundColor: t().surfaceDim,
            borderWidth: 1,
            borderColor: t().accentLine,
            borderRadius: 6,
            paddingHorizontal: 9,
          }}
        />
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          <Button
            onPress={close}
            style={{
              ...BTN_INTERACTIVE,
              height: 26,
              paddingHorizontal: 12,
              borderRadius: 6,
              justifyContent: "center",
              backgroundColor: t().surfaceDim,
              borderWidth: 1,
              borderColor: t().borderStrong,
            }}
            hoverStyle={btnHoverStyle(t(), "surface")}
            activeStyle={btnActiveStyle(t(), "surface")}
          >
            <Text style={{ fontSize: 12, color: t().text2 }}>取消</Text>
          </Button>
          <Button
            onPress={submit}
            style={{
              ...BTN_INTERACTIVE,
              height: 26,
              paddingHorizontal: 14,
              borderRadius: 6,
              justifyContent: "center",
              backgroundColor: t().accent,
            }}
            hoverStyle={btnHoverStyle(t(), "primary")}
            activeStyle={btnActiveStyle(t(), "primary")}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: t().accentFg }}>确定</Text>
          </Button>
        </View>
      </View>
    </View>
  );
}
