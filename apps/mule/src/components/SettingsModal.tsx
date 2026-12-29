import { computed, Text, View } from "nsh";
import { Button } from "nsh/base";
import {
  accentKey,
  appLanguage,
  refreshPane,
  settingsOpen,
  showHidden,
  themeMode,
  verifyHash,
} from "../store";
import { BTN_INTERACTIVE, btnActiveStyle, btnHoverStyle, getTheme, type AccentKey, type ThemeMode } from "../theme";

const ACCENTS: Array<{ key: AccentKey; zh: string; en: string; swatch: string }> = [
  { key: "sky", zh: "冰蓝", en: "Sky", swatch: "#38bdf8" },
  { key: "emerald", zh: "翡翠", en: "Emerald", swatch: "#34d399" },
  { key: "amber", zh: "琥珀", en: "Amber", swatch: "#f59e0b" },
  { key: "graphite", zh: "石墨", en: "Graphite", swatch: "#94a3b8" },
];

export function SettingsModal() {
  const t = computed(() => getTheme(themeMode(), accentKey()));
  const isEn = () => appLanguage() === "en";

  function close(): void {
    settingsOpen.set(false);
  }

  function setTheme(mode: ThemeMode): void {
    themeMode.set(mode);
  }

  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 90,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "rgba(0, 0, 0, 0.52)",
      }}
    >
      <View
        onPress={close}
        style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
      />

      <View
        style={{
          width: 440,
          maxWidth: "92%",
          flexDirection: "column",
          borderRadius: 12,
          backgroundColor: t().elev,
          borderWidth: 1,
          borderColor: t().borderStrong,
          overflow: "hidden",
          boxShadow: [{ x: 0, y: 18, blur: 40, color: "rgba(0,0,0,0.52)" }],
        }}
      >
        {/* Header */}
        <View
          style={{
            height: 40,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 16,
            backgroundColor: t().chrome,
            borderBottomWidth: 1,
            borderColor: t().border,
          }}
        >
          <Text style={{ fontSize: 13.5, fontWeight: "600", color: t().text }}>
            {isEn() ? "Preferences" : "偏好设置"}
          </Text>
          <Button
            onPress={close}
            style={{
              ...BTN_INTERACTIVE,
              width: 24,
              height: 24,
              borderRadius: 5,
              alignItems: "center",
              justifyContent: "center",
            }}
            hoverStyle={btnHoverStyle(t(), "ghost")}
            activeStyle={btnActiveStyle(t(), "ghost")}
          >
            <Text style={{ fontSize: 14, color: t().text2 }}>×</Text>
          </Button>
        </View>

        {/* Body */}
        <View style={{ padding: 16, gap: 16 }}>
          {/* Theme Mode */}
          <View style={{ gap: 7 }}>
            <Text style={{ fontSize: 11.5, fontWeight: "600", color: t().text2 }}>
              {isEn() ? "Appearance" : "外观模式"}
            </Text>
            <View style={{ flexDirection: "row", gap: 8 }}>
              {(
                [
                  { id: "dark" as const, zh: "深色（Dark Graphite）", en: "Dark Graphite" },
                  { id: "light" as const, zh: "浅色（Light Graphite）", en: "Light Graphite" },
                ]
              ).map((opt) => {
                const active = () => themeMode() === opt.id;
                return (
                  <Button
                    onPress={() => setTheme(opt.id)}
                    style={{
                      ...BTN_INTERACTIVE,
                      flex: 1,
                      height: 30,
                      borderRadius: 7,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: active() ? t().accentSoft : t().surfaceDim,
                      borderWidth: 1,
                      borderColor: active() ? t().accentLine : t().border,
                    }}
                    hoverStyle={btnHoverStyle(t(), "surface")}
                    activeStyle={btnActiveStyle(t(), "surface")}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: active() ? "600" : "400",
                        color: active() ? t().accent : t().text2,
                      }}
                    >
                      {isEn() ? opt.en : opt.zh}
                    </Text>
                  </Button>
                );
              })}
            </View>
          </View>

          {/* Accent Color */}
          <View style={{ gap: 7 }}>
            <Text style={{ fontSize: 11.5, fontWeight: "600", color: t().text2 }}>
              {isEn() ? "Accent Color" : "强调色"}
            </Text>
            <View style={{ flexDirection: "row", gap: 8 }}>
              {ACCENTS.map((item) => {
                const active = () => accentKey() === item.key;
                return (
                  <Button
                    onPress={() => accentKey.set(item.key)}
                    style={{
                      ...BTN_INTERACTIVE,
                      flex: 1,
                      height: 30,
                      borderRadius: 7,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 6,
                      backgroundColor: active() ? t().accentSoft : t().surfaceDim,
                      borderWidth: 1,
                      borderColor: active() ? t().accentLine : t().border,
                    }}
                    hoverStyle={btnHoverStyle(t(), "surface")}
                    activeStyle={btnActiveStyle(t(), "surface")}
                  >
                    <View
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: 5,
                        backgroundColor: item.swatch,
                      }}
                    />
                    <Text
                      style={{
                        fontSize: 11.5,
                        fontWeight: active() ? "600" : "400",
                        color: active() ? t().text : t().text2,
                      }}
                    >
                      {isEn() ? item.en : item.zh}
                    </Text>
                  </Button>
                );
              })}
            </View>
          </View>

          {/* Behavior toggles */}
          <View
            style={{
              paddingTop: 10,
              borderTopWidth: 1,
              borderColor: t().border,
              gap: 8,
            }}
          >
            <Button
              onPress={() => verifyHash.update((v) => !v)}
              style={{
                ...BTN_INTERACTIVE,
                height: 28,
                paddingHorizontal: 10,
                borderRadius: 6,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                backgroundColor: t().surfaceDim,
                borderWidth: 1,
                borderColor: t().border,
              }}
              hoverStyle={btnHoverStyle(t(), "surface")}
              activeStyle={btnActiveStyle(t(), "surface")}
            >
              <Text style={{ fontSize: 12, color: t().text }}>
                {isEn() ? "Verify SHA-256 after upload" : "上传后自动校验 SHA-256"}
              </Text>
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: "600",
                  color: verifyHash() ? t().accent : t().text3,
                }}
              >
                {verifyHash() ? (isEn() ? "On" : "已开启") : (isEn() ? "Off" : "已关闭")}
              </Text>
            </Button>

            <Button
              onPress={() => {
                showHidden.update((v) => !v);
                void Promise.all([refreshPane("left"), refreshPane("right")]);
              }}
              style={{
                ...BTN_INTERACTIVE,
                height: 28,
                paddingHorizontal: 10,
                borderRadius: 6,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                backgroundColor: t().surfaceDim,
                borderWidth: 1,
                borderColor: t().border,
              }}
              hoverStyle={btnHoverStyle(t(), "surface")}
              activeStyle={btnActiveStyle(t(), "surface")}
            >
              <Text style={{ fontSize: 12, color: t().text }}>
                {isEn() ? "Show hidden files (dotfiles)" : "显示隐藏文件（以 . 开头）"}
              </Text>
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: "600",
                  color: showHidden() ? t().accent : t().text3,
                }}
              >
                {showHidden() ? (isEn() ? "On" : "已开启") : (isEn() ? "Off" : "已关闭")}
              </Text>
            </Button>
          </View>
        </View>

        {/* Footer */}
        <View
          style={{
            height: 44,
            paddingHorizontal: 16,
            backgroundColor: t().tabbarBg,
            borderTopWidth: 1,
            borderColor: t().border,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "flex-end",
          }}
        >
          <Button
            onPress={close}
            style={{
              ...BTN_INTERACTIVE,
              height: 26,
              paddingHorizontal: 16,
              borderRadius: 6,
              justifyContent: "center",
              backgroundColor: t().accent,
            }}
            hoverStyle={btnHoverStyle(t(), "primary")}
            activeStyle={btnActiveStyle(t(), "primary")}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: t().accentFg }}>
              {isEn() ? "Done" : "完成"}
            </Text>
          </Button>
        </View>
      </View>
    </View>
  );
}
