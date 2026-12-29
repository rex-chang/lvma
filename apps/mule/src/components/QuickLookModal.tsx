import { computed, effect, Image, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { MuleBridge } from "mule-native";
import { formatBytes, kindOf, type FileKind } from "../format";
import {
  accentKey,
  activeDevice,
  entryKey,
  leftPane,
  pathToFileUri,
  quickLookItem,
  rightPane,
  showToast,
  themeMode,
  transferAcrossPanes,
} from "../store";
import { BTN_INTERACTIVE, btnActiveStyle, btnHoverStyle, getTheme, type ThemeTokens } from "../theme";

const remoteThumb = signal<{ key: string; uri: string | null } | null>(null);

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

interface PreviewRequest {
  key: string;
  locationId: string;
  serial: string | null;
  storageId: number;
  handle: number;
}

/** 设备侧图片预览请求；只在异步回调里写结果信号，避免 effect 内同步写信号。 */
const previewRequest = computed<PreviewRequest | null>(() => {
  const item = quickLookItem();
  if (!item) return null;
  const kind = kindOf(item.entry.name, item.entry.isFolder);
  if (kind !== "image") return null;
  const pane = item.side === "left" ? leftPane() : rightPane();
  if (pane.source === "mac") return null;
  const dev = activeDevice();
  if (!dev) return null;
  return {
    key: `${item.side}:${item.entry.storageId}:${item.entry.handle}`,
    locationId: dev.locationId,
    serial: dev.serial ?? null,
    storageId: item.entry.storageId,
    handle: item.entry.handle,
  };
});

const localPreviewUri = computed<string | null>(() => {
  const item = quickLookItem();
  if (!item) return null;
  const kind = kindOf(item.entry.name, item.entry.isFolder);
  if (kind !== "image") return null;
  const pane = item.side === "left" ? leftPane() : rightPane();
  if (pane.source !== "mac") return null;
  return item.entry.path.length > 0 ? pathToFileUri(item.entry.path) : null;
});

effect(() => {
  const request = previewRequest();
  if (!request) return;
  let cancelled = false;
  void MuleBridge.thumbnail(request.locationId, request.serial, request.storageId, request.handle)
    .then((uri) => {
      if (!cancelled) remoteThumb.set({ key: request.key, uri });
    })
    .catch(() => {
      if (!cancelled) remoteThumb.set({ key: request.key, uri: null });
    });
  return () => {
    cancelled = true;
  };
});

export function QuickLookModal() {
  const t = computed(() => getTheme(themeMode(), accentKey()));

  return () => {
    const item = quickLookItem();
    if (!item) return null;
    const th = t();
    const { side, entry } = item;
    const pane = side === "left" ? leftPane() : rightPane();
    const isLocal = pane.source === "mac";
    const kind = kindOf(entry.name, entry.isFolder);
    const badge = badgeStyle(kind, th);
    const request = previewRequest();
    const stored = remoteThumb();
    const uri = localPreviewUri() ?? (request && stored?.key === request.key ? stored.uri : null);
    const loading = request !== null && stored?.key !== request.key;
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
      void MuleBridge.openItem(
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
            backgroundColor: th.elev,
            borderWidth: 1,
            borderColor: th.borderStrong,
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
              borderBottomColor: th.border,
              backgroundColor: th.chrome,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: "600", color: th.text }}>快速预览</Text>
            <Button
              onPress={close}
              style={{
                ...BTN_INTERACTIVE,
                paddingHorizontal: 7,
                paddingVertical: 2,
                borderRadius: 4,
                backgroundColor: "transparent",
              }}
              hoverStyle={btnHoverStyle(th, "ghost")}
              activeStyle={btnActiveStyle(th, "ghost")}
            >
              <Text style={{ fontSize: 12, color: th.text2 }}>关闭</Text>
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
                  backgroundColor: th.surfaceDim,
                  borderWidth: 1,
                  borderColor: th.border,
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
                  borderColor: th.borderStrong,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: 22, fontWeight: "700", color: badge.color }}>
                  {loading ? "…" : badge.label}
                </Text>
              </View>
            )}

            <Text style={{ fontSize: 14.5, fontWeight: "600", color: th.text, textAlign: "center" }}>
              {entry.name}
            </Text>

            <View
              style={{
                width: "100%",
                flexDirection: "column",
                gap: 8,
                padding: 12,
                borderRadius: 8,
                backgroundColor: th.surfaceDim,
                borderWidth: 1,
                borderColor: th.border,
              }}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
                <Text style={{ fontSize: 11.5, color: th.text3 }}>位置</Text>
                <Text style={{ fontSize: 11.5, color: th.text2, flex: 1, textAlign: "right" }}>
                  {locationText || "—"}
                </Text>
              </View>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
                <Text style={{ fontSize: 11.5, color: th.text3 }}>大小</Text>
                <Text style={{ fontSize: 11.5, color: th.text, fontVariant: ["tabular-nums"] }}>
                  {entry.isFolder ? "文件夹" : formatBytes(entry.size)}
                </Text>
              </View>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
                <Text style={{ fontSize: 11.5, color: th.text3 }}>修改时间</Text>
                <Text style={{ fontSize: 11.5, color: th.text2, fontVariant: ["tabular-nums"] }}>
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
              borderTopColor: th.border,
              backgroundColor: th.chrome,
            }}
          >
            <Button
              onPress={handleCopyAcross}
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
              <Text style={{ fontSize: 12, color: th.text }}>复制到对面栏 (F5)</Text>
            </Button>

            <Button
              onPress={handleOpenSystem}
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
              <Text style={{ fontSize: 12, fontWeight: "600", color: th.accentFg }}>
                用系统应用打开
              </Text>
            </Button>
          </View>
        </View>
      </View>
    );
  };
}
