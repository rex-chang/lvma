import { signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { formatBytes, truncateMiddle } from "../format";
import {
  accentKey,
  activeTransfer,
  cancelActiveTransfer,
  pendingConflict,
  resolvePendingConflict,
  themeMode,
  transferQueueOpen,
} from "../store";
import { getTheme } from "../theme";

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
  const conflict = pendingConflict();
  const transfer = activeTransfer();
  const queueExpanded = transferQueueOpen();
  if (!conflict && !transfer) return null;

  const t = getTheme(themeMode(), accentKey());

  return (
    <View style={{ flexDirection: "column", backgroundColor: t.chrome }}>
      {conflict ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            paddingHorizontal: 12,
            paddingVertical: 6,
            backgroundColor: t.warnBg,
            borderTopWidth: 1,
            borderTopColor: t.warnBorder,
          }}
        >
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 }}>
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: t.warn,
                flexShrink: 0,
              }}
            />
            <Text style={{ fontSize: 12, color: t.warnText, fontWeight: "600", flexShrink: 0 }}>
              同名冲突
            </Text>
            <Text style={{ fontSize: 12, color: t.text, flexShrink: 1 }}>
              {truncateMiddle(conflict.existingName || conflict.item || "未命名文件", 34)}
            </Text>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}>
            <Button
              onPress={() => applyConflictAll.update((v) => !v)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                paddingHorizontal: 7,
                paddingVertical: 3,
                borderRadius: 4,
                borderWidth: 1,
                borderColor: applyConflictAll() ? t.warn : t.warnBorder,
                backgroundColor: applyConflictAll() ? t.warn : "transparent",
              }}
            >
              <Text
                style={{
                  fontSize: 11,
                  color: applyConflictAll() ? "#1c1917" : t.warnText,
                  fontWeight: "500",
                }}
              >
                {applyConflictAll() ? "✓ 本次都这样" : "本次都这样"}
              </Text>
            </Button>

            <Button
              onPress={() => {
                const all = applyConflictAll();
                applyConflictAll.set(false);
                void resolvePendingConflict("keep_both", all);
              }}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 4,
                backgroundColor: t.elev,
                borderWidth: 1,
                borderColor: t.borderStrong,
              }}
            >
              <Text style={{ fontSize: 11.5, color: t.text }}>保留两者</Text>
            </Button>

            <Button
              onPress={() => {
                const all = applyConflictAll();
                applyConflictAll.set(false);
                void resolvePendingConflict("overwrite", all);
              }}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 4,
                backgroundColor: t.warn,
              }}
            >
              <Text style={{ fontSize: 11.5, color: "#1c1917", fontWeight: "600" }}>覆盖</Text>
            </Button>

            <Button
              onPress={() => {
                const all = applyConflictAll();
                applyConflictAll.set(false);
                void resolvePendingConflict("skip", all);
              }}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 4,
                backgroundColor: "transparent",
                borderWidth: 1,
                borderColor: t.warnBorder,
              }}
            >
              <Text style={{ fontSize: 11.5, color: t.warnText }}>跳过</Text>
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
                backgroundColor: t.surfaceDim,
                borderTopWidth: 1,
                borderTopColor: t.border,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Text style={{ fontSize: 11, color: t.text2, fontWeight: "600" }}>
                  传输队列详情 · 任务 #{transfer.transferId}
                </Text>
                <Text style={{ fontSize: 11, color: t.text3, fontVariant: ["tabular-nums"] }}>
                  速度 {formatSpeed(transfer.bytesPerSecond)}
                </Text>
              </View>

              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                <Text style={{ fontSize: 11.5, color: t.text, flex: 1 }}>
                  当前文件：{transfer.fileName || "准备中…"}
                </Text>
                <Text style={{ fontSize: 11, color: t.text2, fontVariant: ["tabular-nums"] }}>
                  {formatBytes(transfer.fileBytes)} / {formatBytes(transfer.fileTotalBytes)}
                </Text>
              </View>

              <View
                style={{
                  height: 4,
                  borderRadius: 2,
                  backgroundColor: t.border,
                  overflow: "hidden",
                }}
              >
                <View
                  style={{
                    height: 4,
                    width: `${Math.round(progressRatio(transfer.fileBytes, transfer.fileTotalBytes) * 100)}%`,
                    backgroundColor: t.accent,
                  }}
                />
              </View>

              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Text style={{ fontSize: 11, color: t.text3 }}>
                  批次总进度（{Math.max(1, transfer.fileIndex)} / {Math.max(1, transfer.fileCount)}）
                </Text>
                <Text style={{ fontSize: 11, color: t.text2, fontVariant: ["tabular-nums"] }}>
                  {formatBytes(transfer.totalBytes)} / {formatBytes(transfer.grandTotalBytes)}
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
              backgroundColor: t.chrome,
              borderTopWidth: 1,
              borderTopColor: t.border,
            }}
          >
            <Button
              onPress={() => transferQueueOpen.update((v) => !v)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                paddingHorizontal: 6,
                paddingVertical: 3,
                borderRadius: 4,
                backgroundColor: queueExpanded ? t.accentSoft : "transparent",
              }}
            >
              <Text style={{ fontSize: 11, color: t.accent, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
                {queueExpanded ? "▾" : "▸"} 传输 {Math.max(1, transfer.fileIndex)}/{Math.max(1, transfer.fileCount)}
              </Text>
            </Button>

            <Text style={{ fontSize: 12, color: t.text, width: 220, flexShrink: 1 }}>
              {truncateMiddle(transfer.fileName || "准备传输…", 28)}
            </Text>

            <View
              style={{
                flex: 1,
                height: 4,
                borderRadius: 2,
                backgroundColor: t.border,
                overflow: "hidden",
              }}
            >
              <View
                style={{
                  height: 4,
                  width: `${Math.round(progressRatio(transfer.totalBytes, transfer.grandTotalBytes) * 100)}%`,
                  backgroundColor: t.accent,
                }}
              />
            </View>

            <Text
              style={{
                fontSize: 11,
                color: t.text2,
                fontVariant: ["tabular-nums"],
                flexShrink: 0,
              }}
            >
              {formatBytes(transfer.totalBytes)} / {formatBytes(transfer.grandTotalBytes)} ·{" "}
              {formatSpeed(transfer.bytesPerSecond)}
            </Text>

            <Button
              onPress={() => void cancelActiveTransfer()}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 4,
                borderWidth: 1,
                borderColor: t.borderStrong,
                backgroundColor: t.elev,
                flexShrink: 0,
              }}
            >
              <Text style={{ fontSize: 11.5, color: t.danger, fontWeight: "500" }}>取消</Text>
            </Button>
          </View>
        </View>
      ) : null}
    </View>
  );
}
