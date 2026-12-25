import { effect, Image, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { LvmaBridge } from "lvma-native";
import { formatBytes, kindOf, type FileKind } from "../format";
import {
  accentKey,
  activeDevice,
  entryKey,
  leftPane,
  quickLookItem,
  rightPane,
  showToast,
  themeMode,
  transferAcrossPanes,
} from "../store";
import { getTheme, type ThemeTokens } from "../theme";

const previewUri = signal<string | null>(null);
const previewLoading = signal(false);

function badgeStyle(kind: FileKind, t: ThemeTokens): { label: string; color: string; bg: string } {
  switch (kind) {
    case "folder":
      return { label: "DIR", color: t.icFolder, bg: "rgba(96, 165, 250, 0.14)" };
    case "epub":
      return { label: "EPUB", color: t.icEpub, bg: "rgba(52, 211, 153, 0.14)" };
    case "pdf":
      return { label: "PDF", color: t.icPdf, bg: "rgba(248, 113, 113, 0.14)" };
    case "mobi":
      return { label: "MOBI", color: t.icMobi, bg: "rgba(192, 132, 252, 0.14)" };
    case "image":
      return { label: "IMG", color: t.accent, bg: t.accentSoft };
    case "doc":
    default:
      return { label: "FILE", color: t.text2, bg: t.elev };
  }
}

effect(() => {
  const item = quickLookItem();
  if (!item) {
    previewUri.set(null);
    previewLoading.set(false);
    return;
  }

  const kind = kindOf(item.entry.name, item.entry.isFolder);
  if (kind !== "image") {
    previewUri.set(null);
    previewLoading.set(false);
    return;
  }

  const pane = item.side === "left" ? leftPane() : rightPane();
  if (pane.source === "mac") {
    previewUri.set(item.entry.path.length > 0 ? `file://${item.entry.path}` : null);
    previewLoading.set(false);
    return;
  }

  const dev = activeDevice();
  if (!dev) {
    previewUri.set(null);
    previewLoading.set(false);
    return;
  }

  let cancelled = false;
  previewUri.set(null);
  previewLoading.set(true);

  void LvmaBridge.thumbnail(dev.locationId, dev.serial ?? null, item.entry.storageId, item.entry.handle)
    .then((uri) => {
      if (!cancelled) previewUri.set(uri);
    })
    .catch(() => {
      if (!cancelled) previewUri.set(null);
    })
    .finally(() => {
      if (!cancelled) previewLoading.set(false);
    });

  return () => {
    cancelled = true;
  };
});

export function QuickLookModal() {
  const item = quickLookItem();
  if (!item) return null;

  const t = getTheme(themeMode(), accentKey());
  const { side, entry } = item;
  const pane = side === "left" ? leftPane() : rightPane();
  const isLocal = pane.source === "mac";
  const kind = kindOf(entry.name, entry.isFolder);
  const badge = badgeStyle(kind, t);
  const uri = previewUri();
  const loading = previewLoading();

  const locationText = isLocal
    ? pane.localPath
    : pane.breadcrumbs.map((b) => b.name).join(" / ");

  const close = () => quickLookItem.set(null);

  const handleCopyAcross = () => {
    const sig = side === "left" ? leftPane : rightPane;
    const current = sig();
    const key = entryKey(entry);
    if (!current.selectedKeys.includes(key)) {
      sig.set({ ...current, selectedKeys: [key] });
    }
    close();
    void transferAcrossPanes("copy", side);
  };

  const handleOpenSystem = () => {
    const dev = activeDevice();
    if (!isLocal && !dev) {
      showToast("当前未连接设备");
      return;
    }
    void LvmaBridge.openItem(
      isLocal,
      dev?.locationId ?? "0",
      dev?.serial ?? null,
      entry.storageId,
      entry.handle,
      entry.name,
      isLocal ? entry.path : null,
    )
      .then(() => close())
      .catch((error) => showToast(`打开失败：${String(error)}`));
  };

  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 80,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "rgba(0, 0, 0, 0.55)",
      }}
    >
      <View
        onPress={close}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
        }}
      />

      <View
        style={{
          width: 480,
          maxWidth: "92%",
          flexDirection: "column",
          borderRadius: 12,
          backgroundColor: t.elev,
          borderWidth: 1,
          borderColor: t.borderStrong,
          overflow: "hidden",
          boxShadow: [{ x: 0, y: 18, blur: 40, color: "rgba(0,0,0,0.5)" }],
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
          <Text style={{ fontSize: 13, fontWeight: "600", color: t.text }}>快速预览</Text>
          <Button
            onPress={close}
            style={{
              paddingHorizontal: 7,
              paddingVertical: 2,
              borderRadius: 4,
              backgroundColor: "transparent",
            }}
          >
            <Text style={{ fontSize: 12, color: t.text2 }}>关闭</Text>
          </Button>
        </View>

        <View style={{ flexDirection: "column", gap: 16, padding: 20, alignItems: "center" }}>
          {uri ? (
            <Image
              src={uri}
              style={{
                width: 240,
                height: 180,
                objectFit: "contain",
                borderRadius: 8,
                backgroundColor: t.surfaceDim,
                borderWidth: 1,
                borderColor: t.border,
              }}
            />
          ) : (
            <View
              style={{
                width: 112,
                height: 112,
                borderRadius: 16,
                backgroundColor: badge.bg,
                borderWidth: 1,
                borderColor: t.borderStrong,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: 22, fontWeight: "700", color: badge.color }}>
                {loading ? "…" : badge.label}
              </Text>
            </View>
          )}

          <Text style={{ fontSize: 14.5, fontWeight: "600", color: t.text, textAlign: "center" }}>
            {entry.name}
          </Text>

          <View
            style={{
              width: "100%",
              flexDirection: "column",
              gap: 8,
              padding: 12,
              borderRadius: 8,
              backgroundColor: t.surfaceDim,
              borderWidth: 1,
              borderColor: t.border,
            }}
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
              <Text style={{ fontSize: 11.5, color: t.text3 }}>位置</Text>
              <Text style={{ fontSize: 11.5, color: t.text2, flex: 1, textAlign: "right" }}>
                {locationText || "—"}
              </Text>
            </View>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
              <Text style={{ fontSize: 11.5, color: t.text3 }}>大小</Text>
              <Text style={{ fontSize: 11.5, color: t.text, fontVariant: ["tabular-nums"] }}>
                {entry.isFolder ? "文件夹" : formatBytes(entry.size)}
              </Text>
            </View>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
              <Text style={{ fontSize: 11.5, color: t.text3 }}>修改时间</Text>
              <Text style={{ fontSize: 11.5, color: t.text2, fontVariant: ["tabular-nums"] }}>
                {entry.modified ?? "—"}
              </Text>
            </View>
          </View>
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
            onPress={handleCopyAcross}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 6,
              backgroundColor: t.surface,
              borderWidth: 1,
              borderColor: t.borderStrong,
            }}
          >
            <Text style={{ fontSize: 12, color: t.text }}>复制到对面栏 (F5)</Text>
          </Button>

          <Button
            onPress={handleOpenSystem}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 6,
              backgroundColor: t.accent,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.accentFg }}>
              用系统应用打开
            </Text>
          </Button>
        </View>
      </View>
    </View>
  );
}
