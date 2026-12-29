import { computed, List, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import type { RenamePair } from "mule-native";
import { computeBatchRename, type RenameMode, type RenameRule } from "../rename";
import {
  accentKey,
  applyBatchRename,
  batchRenameOpen,
  batchRenameSide,
  entryKey,
  leftPane,
  rightPane,
  themeMode,
} from "../store";
import { BTN_INTERACTIVE, btnActiveStyle, btnHoverStyle, getTheme } from "../theme";

const modeSignal = signal<RenameMode>("replace");
const findText = signal("");
const replaceText = signal("");
const prefixText = signal("");
const suffixText = signal("");
const seqTemplate = signal("File_");
const seqStart = signal("1");
const seqPadding = signal("2");

function buildRule(): RenameRule {
  const mode = modeSignal();
  if (mode === "replace") {
    return { mode: "replace", find: findText(), replaceWith: replaceText() };
  }
  if (mode === "affix") {
    return { mode: "affix", prefix: prefixText(), suffix: suffixText() };
  }
  const parsedStart = Number.parseInt(seqStart(), 10);
  const parsedPad = Number.parseInt(seqPadding(), 10);
  return {
    mode: "sequence",
    template: seqTemplate(),
    start: Number.isNaN(parsedStart) ? 1 : parsedStart,
    padding: Number.isNaN(parsedPad) ? 2 : parsedPad,
  };
}

const tabs: Array<{ id: RenameMode; label: string }> = [
  { id: "replace", label: "查找与替换" },
  { id: "affix", label: "添加前后缀" },
  { id: "sequence", label: "序列化编号" },
];

export function BatchRenameModal() {
  const t = computed(() => getTheme(themeMode(), accentKey()));
  const side = computed(() => batchRenameSide());
  const pane = computed(() => (side() === "left" ? leftPane() : rightPane()));
  const targetEntries = computed(() => {
    const currentPane = pane();
    const selectedSet = new Set(currentPane.selectedKeys);
    return selectedSet.size > 0
      ? currentPane.entries.filter((entry) => selectedSet.has(entryKey(entry)))
      : currentPane.entries;
  });
  const rows = computed(() => {
    const items = targetEntries().map((entry) => ({
      key: entryKey(entry),
      name: entry.name,
      isFolder: entry.isFolder,
    }));
    const existingNames = pane().entries.map((entry) => entry.name);
    return computeBatchRename(items, buildRule(), existingNames);
  });
  const hasConflict = computed(() => rows().some((row) => row.isConflict));
  const changedCount = computed(() => rows().filter((row) => row.isChanged).length);
  const previewHeight = computed(() => Math.max(48, Math.min(200, rows().length * 29)));

  const close = () => batchRenameOpen.set(false);

  const handleApply = () => {
    if (hasConflict() || changedCount() === 0) return;
    const entries = targetEntries();
    const previewRows = rows();
    const byKey = new Map(entries.map((entry) => [entryKey(entry), entry]));
    const pairs: RenamePair[] = [];
    for (const row of previewRows) {
      if (!row.isChanged) continue;
      const entry = byKey.get(row.key);
      if (!entry) continue;
      pairs.push({
        handle: entry.handle,
        localPath: pane().source === "mac" ? entry.path : null,
        newName: row.newName,
      });
    }
    void applyBatchRename(side(), pairs);
  };

  const inputBoxStyle = () => ({
    fontSize: 12,
    color: t().text,
    placeholderColor: t().text3,
    backgroundColor: t().surfaceDim,
    borderWidth: 1,
    borderColor: t().borderStrong,
    borderRadius: 5,
    paddingHorizontal: 8,
    paddingVertical: 5,
  });

  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 84,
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
          width: 600,
          maxWidth: "94%",
          maxHeight: 500,
          flexDirection: "column",
          borderRadius: 12,
          backgroundColor: t().elev,
          borderWidth: 1,
          borderColor: t().borderStrong,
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
            borderBottomColor: t().border,
            backgroundColor: t().chrome,
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: "600", color: t().text }}>
            {`批量重命名（${targetEntries().length} 项）`}
          </Text>
          <Button
            onPress={close}
            style={{ ...BTN_INTERACTIVE, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}
            hoverStyle={btnHoverStyle(t(), "ghost")}
            activeStyle={btnActiveStyle(t(), "ghost")}
          >
            <Text style={{ fontSize: 12, color: t().text2 }}>关闭</Text>
          </Button>
        </View>

        <View style={{ flexDirection: "column", gap: 12, padding: 14 }}>
          <View
            style={{
              flexDirection: "row",
              gap: 4,
              padding: 3,
              borderRadius: 7,
              backgroundColor: t().surfaceDim,
              borderWidth: 1,
              borderColor: t().border,
            }}
          >
            {() =>
              tabs.map((tab) => {
                const active = modeSignal() === tab.id;
                return (
                  <Button
                    onPress={() => modeSignal.set(tab.id)}
                    style={{
                      ...BTN_INTERACTIVE,
                      flex: 1,
                      alignItems: "center",
                      paddingVertical: 5,
                      borderRadius: 5,
                      backgroundColor: active ? t().accentSoft : "transparent",
                      borderWidth: active ? 1 : 0,
                      borderColor: active ? t().accentLine : "transparent",
                    }}
                    hoverStyle={btnHoverStyle(t(), "ghost")}
                    activeStyle={btnActiveStyle(t(), "ghost")}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        color: active ? t().accent : t().text2,
                        fontWeight: active ? "600" : "400",
                      }}
                    >
                      {tab.label}
                    </Text>
                  </Button>
                );
              })
            }
          </View>

          {() =>
            modeSignal() === "replace" ? (
              <View style={{ flexDirection: "row", gap: 10 }}>
                <View style={{ flex: 1, flexDirection: "column", gap: 4 }}>
                  <Text style={{ fontSize: 11, color: t().text3 }}>查找内容</Text>
                  <Input
                    testID="batch-find"
                    value={findText()}
                    placeholder="例如：【丹青制作】"
                    onChange={(e) => findText.set(e.value)}
                    style={inputBoxStyle()}
                  />
                </View>
                <View style={{ flex: 1, flexDirection: "column", gap: 4 }}>
                  <Text style={{ fontSize: 11, color: t().text3 }}>替换为</Text>
                  <Input
                    testID="batch-replace"
                    value={replaceText()}
                    placeholder="留空则删除"
                    onChange={(e) => replaceText.set(e.value)}
                    style={inputBoxStyle()}
                  />
                </View>
              </View>
            ) : null
          }

          {() =>
            modeSignal() === "affix" ? (
              <View style={{ flexDirection: "row", gap: 10 }}>
                <View style={{ flex: 1, flexDirection: "column", gap: 4 }}>
                  <Text style={{ fontSize: 11, color: t().text3 }}>前缀（扩展名前）</Text>
                  <Input
                    testID="batch-prefix"
                    value={prefixText()}
                    placeholder="例如：2026_"
                    onChange={(e) => prefixText.set(e.value)}
                    style={inputBoxStyle()}
                  />
                </View>
                <View style={{ flex: 1, flexDirection: "column", gap: 4 }}>
                  <Text style={{ fontSize: 11, color: t().text3 }}>后缀（扩展名前）</Text>
                  <Input
                    testID="batch-suffix"
                    value={suffixText()}
                    placeholder="例如：_校对版"
                    onChange={(e) => suffixText.set(e.value)}
                    style={inputBoxStyle()}
                  />
                </View>
              </View>
            ) : null
          }

          {() =>
            modeSignal() === "sequence" ? (
              <View style={{ flexDirection: "row", gap: 10 }}>
                <View style={{ flex: 2, flexDirection: "column", gap: 4 }}>
                  <Text style={{ fontSize: 11, color: t().text3 }}>名称模板</Text>
                  <Input
                    testID="batch-template"
                    value={seqTemplate()}
                    placeholder="例如：灌篮高手_Vol"
                    onChange={(e) => seqTemplate.set(e.value)}
                    style={inputBoxStyle()}
                  />
                </View>
                <View style={{ flex: 1, flexDirection: "column", gap: 4 }}>
                  <Text style={{ fontSize: 11, color: t().text3 }}>起始编号</Text>
                  <Input
                    testID="batch-start"
                    value={seqStart()}
                    keyboardType="numeric"
                    onChange={(e) => seqStart.set(e.value)}
                    style={inputBoxStyle()}
                  />
                </View>
                <View style={{ flex: 1, flexDirection: "column", gap: 4 }}>
                  <Text style={{ fontSize: 11, color: t().text3 }}>补零位数</Text>
                  <Input
                    testID="batch-padding"
                    value={seqPadding()}
                    keyboardType="numeric"
                    onChange={(e) => seqPadding.set(e.value)}
                    style={inputBoxStyle()}
                  />
                </View>
              </View>
            ) : null
          }

          {() =>
            hasConflict() ? (
              <View
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 6,
                  backgroundColor: "rgba(248, 113, 113, 0.14)",
                  borderWidth: 1,
                  borderColor: "rgba(248, 113, 113, 0.35)",
                }}
              >
                <Text style={{ fontSize: 11.5, color: t().danger, fontWeight: "500" }}>
                  检测到重名冲突或非法文件名，请调整规则后再应用重命名。
                </Text>
              </View>
            ) : null
          }

          <View
            style={{
              flexDirection: "column",
              borderRadius: 8,
              borderWidth: 1,
              borderColor: t().border,
              backgroundColor: t().surfaceDim,
              overflow: "hidden",
            }}
          >
            <View
              style={{
                flexDirection: "row",
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderBottomWidth: 1,
                borderBottomColor: t().border,
                backgroundColor: t().chrome,
              }}
            >
              <Text style={{ flex: 1, fontSize: 11, color: t().text3 }}>原文件名</Text>
              <Text style={{ width: 24, fontSize: 11, color: t().text3, textAlign: "center" }}>→</Text>
              <Text style={{ flex: 1, fontSize: 11, color: t().text3 }}>新文件名</Text>
            </View>

            <List
              each={rows()}
              estimatedItemSize={29}
              keyExtractor={(row) => row.key}
              style={{ height: previewHeight() }}
              empty={() => (
                <View style={{ padding: 18, alignItems: "center" }}>
                  <Text style={{ fontSize: 12, color: t().text3 }}>当前没有可重命名的项目</Text>
                </View>
              )}
            >
              {(row) => (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderBottomWidth: 1,
                    borderBottomColor: t().rowLine,
                    backgroundColor: row().isConflict ? "rgba(248, 113, 113, 0.08)" : "transparent",
                  }}
                >
                  <Text style={{ flex: 1, fontSize: 11.5, color: t().text2 }}>{row().oldName}</Text>
                  <Text
                    style={{
                      width: 24,
                      fontSize: 11,
                      color: row().isConflict ? t().danger : row().isChanged ? t().accent : t().text3,
                      textAlign: "center",
                    }}
                  >
                    →
                  </Text>
                  <Text
                    style={{
                      flex: 1,
                      fontSize: 11.5,
                      color: row().isConflict ? t().danger : row().isChanged ? t().accent : t().text2,
                      fontWeight: row().isChanged || row().isConflict ? "500" : "400",
                    }}
                  >
                    {row().newName}
                  </Text>
                </View>
              )}
            </List>
          </View>
        </View>

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 16,
            paddingVertical: 11,
            borderTopWidth: 1,
            borderTopColor: t().border,
            backgroundColor: t().chrome,
          }}
        >
          <Text style={{ fontSize: 11.5, color: t().text3, fontVariant: ["tabular-nums"] }}>
            {`预计变更 ${changedCount()} / ${rows().length} 项`}
          </Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              onPress={close}
              style={{
                ...BTN_INTERACTIVE,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 6,
                backgroundColor: t().surface,
                borderWidth: 1,
                borderColor: t().borderStrong,
              }}
              hoverStyle={btnHoverStyle(t(), "surface")}
              activeStyle={btnActiveStyle(t(), "surface")}
            >
              <Text style={{ fontSize: 12, color: t().text }}>取消</Text>
            </Button>
            <Button
              testID="batch-apply"
              disabled={hasConflict() || changedCount() === 0}
              onPress={handleApply}
              style={{
                ...BTN_INTERACTIVE,
                paddingHorizontal: 14,
                paddingVertical: 6,
                borderRadius: 6,
                backgroundColor: hasConflict() || changedCount() === 0 ? t().borderStrong : t().accent,
                opacity: hasConflict() || changedCount() === 0 ? 0.55 : 1,
              }}
              hoverStyle={btnHoverStyle(t(), "primary")}
              activeStyle={btnActiveStyle(t(), "primary")}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: hasConflict() || changedCount() === 0 ? t().text2 : t().accentFg,
                }}
              >
                应用重命名
              </Text>
            </Button>
          </View>
        </View>
      </View>
    </View>
  );
}
