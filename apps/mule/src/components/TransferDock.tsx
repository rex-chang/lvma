import { computed, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { formatBytes, truncateMiddle } from "../format";
import {
  accentKey,
  cancelActiveTransfer,
  pendingConflicts,
  resolvePendingConflict,
  themeMode,
  transferQueueOpen,
  transfers,
} from "../store";
import { BTN_INTERACTIVE, btnActiveStyle, btnHoverStyle, getTheme } from "../theme";

const applyConflictAll = signal(false);

function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return "—";
  return `${formatBytes(bytesPerSecond)}/s`;
}

function progressRatio(current: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(1, current / total));
}

export function TransferDock() {
  const t = computed(() => getTheme(themeMode(), accentKey()));

  return () => {
    const conflict = pendingConflicts()[0] ?? null;
    const list = transfers();
    const transfer = list.length > 0 ? list[list.length - 1] ?? null : null;
    const queueCount = list.length;
    const queueExpanded = transferQueueOpen();
    if (!conflict && !transfer) return null;

    const th = t();
    const applyAll = applyConflictAll();

    return (
      <View style={{ flexDirection: "column", backgroundColor: th.chrome }}>
        {conflict ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              paddingHorizontal: 12,
              paddingVertical: 6,
              backgroundColor: th.warnBg,
              borderTopWidth: 1,
              borderTopColor: th.warnBorder,
            }}
          >
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 }}>
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: th.warn,
                  flexShrink: 0,
                }}
              />
              <Text style={{ fontSize: 12, color: th.warnText, fontWeight: "600", flexShrink: 0 }}>
                同名冲突
              </Text>
              <Text style={{ fontSize: 12, color: th.text, flexShrink: 1 }}>
                {truncateMiddle(conflict.existingName || conflict.item || "未命名文件", 34)}
              </Text>
              {pendingConflicts().length > 1 ? (
                <Text style={{ fontSize: 11, color: th.text3, flexShrink: 0 }}>
                  {`共 ${pendingConflicts().length} 个冲突`}
                </Text>
              ) : null}
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}>
              <Button
                onPress={() => applyConflictAll.update((v) => !v)}
                style={{
                  ...BTN_INTERACTIVE,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 7,
                  paddingVertical: 3,
                  borderRadius: 4,
                  borderWidth: 1,
                  borderColor: applyAll ? th.warn : th.warnBorder,
                  backgroundColor: applyAll ? th.warn : "transparent",
                }}
                hoverStyle={btnHoverStyle(th, applyAll ? "primary" : "surface")}
                activeStyle={btnActiveStyle(th, applyAll ? "primary" : "surface")}
              >
                <Text
                  style={{
                    fontSize: 11,
                    color: applyAll ? "#1c1917" : th.warnText,
                    fontWeight: "500",
                  }}
                >
                  {applyAll ? "✓ 本次都这样" : "本次都这样"}
                </Text>
              </Button>

              <Button
                onPress={() => {
                  applyConflictAll.set(false);
                  void resolvePendingConflict(conflict.requestId, "keep_both", applyAll);
                }}
                style={{
                  ...BTN_INTERACTIVE,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 4,
                  backgroundColor: th.elev,
                  borderWidth: 1,
                  borderColor: th.borderStrong,
                }}
                hoverStyle={btnHoverStyle(th, "surface")}
                activeStyle={btnActiveStyle(th, "surface")}
              >
                <Text style={{ fontSize: 11.5, color: th.text }}>保留两者</Text>
              </Button>

              <Button
                onPress={() => {
                  applyConflictAll.set(false);
                  void resolvePendingConflict(conflict.requestId, "overwrite", applyAll);
                }}
                style={{
                  ...BTN_INTERACTIVE,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 4,
                  backgroundColor: th.warn,
                }}
                hoverStyle={btnHoverStyle(th, "primary")}
                activeStyle={btnActiveStyle(th, "primary")}
              >
                <Text style={{ fontSize: 11.5, color: "#1c1917", fontWeight: "600" }}>覆盖</Text>
              </Button>

              <Button
                onPress={() => {
                  applyConflictAll.set(false);
                  void resolvePendingConflict(conflict.requestId, "skip", applyAll);
                }}
                style={{
                  ...BTN_INTERACTIVE,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 4,
                  backgroundColor: "transparent",
                  borderWidth: 1,
                  borderColor: th.warnBorder,
                }}
                hoverStyle={btnHoverStyle(th, "ghost")}
                activeStyle={btnActiveStyle(th, "ghost")}
              >
                <Text style={{ fontSize: 11.5, color: th.warnText }}>跳过</Text>
              </Button>
            </View>
          </View>
        ) : null}

        {transfer ? (
          <View style={{ flexDirection: "column" }}>
            {queueExpanded ? (
              <View
                style={{
                  flexDirection: "column",
                  gap: 6,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  backgroundColor: th.surfaceDim,
                  borderTopWidth: 1,
                  borderTopColor: th.border,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                  <Text style={{ fontSize: 11, color: th.text2, fontWeight: "600" }}>
                    {`传输队列详情 · 任务 #${transfer.transferId}${queueCount > 1 ? ` · 队列 ${queueCount}` : ""}`}
                  </Text>
                  <Text style={{ fontSize: 11, color: th.text3, fontVariant: ["tabular-nums"] }}>
                    {`速度 ${formatSpeed(transfer.bytesPerSecond)}`}
                  </Text>
                </View>

                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                  <Text style={{ fontSize: 11.5, color: th.text, flex: 1 }}>
                    {`当前文件：${transfer.fileName || "准备中…"}`}
                  </Text>
                  <Text style={{ fontSize: 11, color: th.text2, fontVariant: ["tabular-nums"] }}>
                    {`${formatBytes(transfer.fileBytes)} / ${formatBytes(transfer.fileTotalBytes)}`}
                  </Text>
                </View>

                <View
                  style={{
                    height: 4,
                    borderRadius: 2,
                    backgroundColor: th.border,
                    overflow: "hidden",
                  }}
                >
                  <View
                    style={{
                      height: 4,
                      width: `${Math.round(progressRatio(transfer.fileBytes, transfer.fileTotalBytes) * 100)}%`,
                      backgroundColor: th.accent,
                    }}
                  />
                </View>

                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                  <Text style={{ fontSize: 11, color: th.text3 }}>
                    {`批次总进度（${Math.max(1, transfer.fileIndex)} / ${Math.max(1, transfer.fileCount)}）`}
                  </Text>
                  <Text style={{ fontSize: 11, color: th.text2, fontVariant: ["tabular-nums"] }}>
                    {`${formatBytes(transfer.totalBytes)} / ${formatBytes(transfer.grandTotalBytes)}`}
                  </Text>
                </View>
              </View>
            ) : null}

            <View
              style={{
                height: 36,
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                paddingHorizontal: 12,
                backgroundColor: th.chrome,
                borderTopWidth: 1,
                borderTopColor: th.border,
              }}
            >
              <Button
                onPress={() => transferQueueOpen.update((v) => !v)}
                style={{
                  ...BTN_INTERACTIVE,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 6,
                  paddingVertical: 3,
                  borderRadius: 4,
                  backgroundColor: queueExpanded ? th.accentSoft : "transparent",
                }}
                hoverStyle={btnHoverStyle(th, "ghost")}
                activeStyle={btnActiveStyle(th, "ghost")}
              >
                <Text style={{ fontSize: 11, color: th.accent, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
                  {`${queueExpanded ? "▾" : "▸"} 传输 ${Math.max(1, transfer.fileIndex)}/${Math.max(1, transfer.fileCount)}`}
                </Text>
              </Button>

              {queueCount > 1 ? (
                <Text style={{ fontSize: 11, color: th.text3, flexShrink: 0 }}>
                  {`队列 ${queueCount}`}
                </Text>
              ) : null}

              <Text style={{ fontSize: 12, color: th.text, width: 200, flexShrink: 1 }}>
                {truncateMiddle(transfer.fileName || "准备传输…", 28)}
              </Text>

              <View
                style={{
                  flex: 1,
                  height: 4,
                  borderRadius: 2,
                  backgroundColor: th.border,
                  overflow: "hidden",
                }}
              >
                <View
                  style={{
                    height: 4,
                    width: `${Math.round(progressRatio(transfer.totalBytes, transfer.grandTotalBytes) * 100)}%`,
                    backgroundColor: th.accent,
                  }}
                />
              </View>

              <Text
                style={{
                  fontSize: 11,
                  color: th.text2,
                  fontVariant: ["tabular-nums"],
                  flexShrink: 0,
                }}
              >
                {`${formatBytes(transfer.totalBytes)} / ${formatBytes(transfer.grandTotalBytes)} · ${formatSpeed(transfer.bytesPerSecond)}`}
              </Text>

              <Button
                onPress={() => void cancelActiveTransfer(transfer.transferId)}
                style={{
                  ...BTN_INTERACTIVE,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 4,
                  borderWidth: 1,
                  borderColor: th.borderStrong,
                  backgroundColor: th.elev,
                  flexShrink: 0,
                }}
                hoverStyle={btnHoverStyle(th, "surface")}
                activeStyle={btnActiveStyle(th, "surface")}
              >
                <Text style={{ fontSize: 11.5, color: th.danger, fontWeight: "500" }}>取消</Text>
              </Button>
            </View>
          </View>
        ) : null}
      </View>
    );
  };
}
