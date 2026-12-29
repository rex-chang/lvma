import { computed, Image, List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { FileEntryView } from "mule-native";
import {
  formatBytes,
  iconUriFor,
  kindOf,
  truncateMiddle,
  truncateMiddleVisual,
  type FileKind,
} from "../format";
import {
  accentKey,
  activeSide,
  contextMenu,
  entryKey,
  handleInternalDrop,
  layoutMode,
  leftPane,
  openEntry,
  rightPane,
  searchQueries,
  selectPaneEntry,
  sortEntries,
  themeMode,
  uploadDroppedFiles,
  viewMode,
  windowSize,
  type Side,
  type SortKey,
} from "../store";
import type { ThemeTokens } from "../theme";
import { BTN_INTERACTIVE, btnActiveStyle, btnHoverStyle, getTheme } from "../theme";
import { PaneHeader } from "./PaneHeader";

const ROW_HEIGHT = 28;
const SIZE_COL_WIDTH = 80;
const DATE_COL_WIDTH = 116;
const GRID_CARD_WIDTH = 114;
const GRID_CARD_HEIGHT = 94;
const GRID_GAP = 8;
const GRID_PADDING = 10;
const GRID_ROW_HEIGHT = GRID_CARD_HEIGHT + GRID_GAP;

function colorForKind(kind: FileKind, t: ThemeTokens): string {
  switch (kind) {
    case "folder":
      return t.icFolder;
    case "epub":
      return t.icEpub;
    case "pdf":
      return t.icPdf;
    case "mobi":
      return t.icMobi;
    case "image":
      return t.accent;
    case "doc":
    default:
      return t.text2;
  }
}

function badgeLabelForKind(kind: FileKind, name: string): string {
  if (kind === "folder") return "DIR";
  if (kind === "epub") return "EPUB";
  if (kind === "pdf") return "PDF";
  if (kind === "mobi") return "MOBI";
  if (kind === "image") return "IMG";
  const dot = name.lastIndexOf(".");
  if (dot > 0 && dot < name.length - 1) {
    return name.slice(dot + 1, dot + 5).toUpperCase();
  }
  return "FILE";
}

function iconNameForKind(kind: FileKind): "folder" | "image" | "doc" {
  if (kind === "folder") return "folder";
  if (kind === "image") return "image";
  return "doc";
}

export function FilePane(props: { side: Side }) {
  const t = computed(() => getTheme(themeMode(), accentKey()));
  const paneSig = () => (props.side === "left" ? leftPane : rightPane);
  const pane = () => paneSig()();
  const dragOverKey = signal<string | null>(null);
  const paneDragOver = signal(false);

  function dragPayloadFor(entry: FileEntryView): string {
    return JSON.stringify({ side: props.side, key: entryKey(entry) });
  }

  function dragLabelFor(entry: FileEntryView): string {
    const sel = selectedSet();
    const key = entryKey(entry);
    if (sel.has(key) && sel.size > 1) {
      return `移动 ${sel.size} 项`;
    }
    return truncateMiddle(entry.name, 24);
  }

  const query = computed(() => searchQueries()[props.side]);

  const filteredEntries = computed(() => {
    const q = query().trim().toLowerCase();
    const list = pane().entries;
    if (q.length === 0) return list;
    return list.filter((e) => e.name.toLowerCase().includes(q));
  });

  const gridColumns = computed(() => {
    const winW = windowSize().width || 1024;
    const paneW = layoutMode() === "dual" ? (winW - 32) / 2 : winW;
    const available = Math.max(GRID_CARD_WIDTH, paneW - GRID_PADDING * 2);
    return Math.max(1, Math.floor((available + GRID_GAP) / (GRID_CARD_WIDTH + GRID_GAP)));
  });

  const gridRows = computed(() => {
    const entries = filteredEntries();
    const cols = gridColumns();
    const rows: FileEntryView[][] = [];
    for (let i = 0; i < entries.length; i += cols) {
      rows.push(entries.slice(i, i + cols));
    }
    return rows;
  });

  const selectedSet = computed(() => new Set(pane().selectedKeys));
  const isFocusedPane = () => activeSide() === props.side;
  const maxNameVisualUnits = () => {
    const winW = windowSize().width || 1024;
    const paneW = layoutMode() === "dual" ? (winW - 32) / 2 : winW;
    // 扣除左右内边距(20) + 图标(14) + 间距(18) + 大小列(80) + 日期列(116) + 安全余量(22)
    const namePx = Math.max(100, paneW - 20 - 14 - 18 - SIZE_COL_WIDTH - DATE_COL_WIDTH - 22);
    return Math.max(16, Math.floor(namePx / 7.2));
  };

  function toggleSort(key: SortKey): void {
    const sig = paneSig();
    const current = sig();
    const nextAsc = current.sortKey === key ? !current.sortAsc : key === "name";
    sig.set({
      ...current,
      sortKey: key,
      sortAsc: nextAsc,
      entries: sortEntries(current.entries, key, nextAsc),
    });
  }

  function sortArrow(key: SortKey): string {
    if (pane().sortKey !== key) return "";
    return pane().sortAsc ? " ▲" : " ▼";
  }

  function selectEntry(entry: FileEntryView, multi: boolean, range = false): void {
    selectPaneEntry(props.side, entry, { toggle: multi, range });
  }

  function handleEntryPress(
    entry: FileEntryView,
    clickCount: number,
    multi: boolean,
    shift: boolean,
  ): void {
    activeSide.set(props.side);
    if (clickCount >= 2) {
      selectPaneEntry(props.side, entry, {});
      void openEntry(props.side, entry);
      return;
    }
    if (shift) {
      selectEntry(entry, multi, true);
      return;
    }
    selectEntry(entry, multi);
  }

  function handleEntryContextMenu(entry: FileEntryView, x: number, y: number): void {
    activeSide.set(props.side);
    const key = entryKey(entry);
    if (!selectedSet().has(key)) {
      selectEntry(entry, false);
    }
    contextMenu.set({ side: props.side, x, y, entry });
  }

  function renderEmptyState() {
    return (
      <View
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
        }}
      >
        <Text style={{ fontSize: 12, color: t().text3 }}>
          {query().trim().length > 0 ? "没有匹配的文件" : "此目录为空"}
        </Text>
      </View>
    );
  }

  return (
    <View
      testID={`pane-${props.side}`}
      onPress={() => activeSide.set(props.side)}
      onFileDrop={(event) => void uploadDroppedFiles(props.side, event.uris)}
      onDragEnter={() => paneDragOver.set(true)}
      onDragLeave={() => paneDragOver.set(false)}
      onDrop={({ value }) => {
        paneDragOver.set(false);
        const cur = pane();
        void handleInternalDrop(String(value), {
          side: props.side,
          source: cur.source,
          folderHandle: cur.folderHandle,
          localPath: cur.localPath,
          label: cur.folderName,
        });
      }}
      onContextMenu={(e) => {
        activeSide.set(props.side);
        contextMenu.set({
          side: props.side,
          x: e.pagePosition.x,
          y: e.pagePosition.y,
          entry: null,
        });
      }}
      style={{
        flex: 1,
        flexDirection: "column",
        backgroundColor: t().surface,
        overflow: "hidden",
        borderWidth: paneDragOver() ? 1 : 0,
        borderColor: paneDragOver() ? t().accentLine : "transparent",
      }}
    >
      {/* Top 2px accent indicator line in dual-pane mode */}
      <View
        style={{
          height: 2,
          backgroundColor:
            layoutMode() === "dual" && isFocusedPane() ? t().accent : "transparent",
        }}
      />

      <PaneHeader side={props.side} />

      {() =>
        viewMode() === "list" ? (
          <View style={{ flex: 1, flexDirection: "column" }}>
            {/* Column header */}
            <View
              style={{
                height: 24,
                flexDirection: "row",
                alignItems: "center",
                paddingHorizontal: 10,
                gap: 6,
                backgroundColor: t().surfaceDim,
                borderBottomWidth: 1,
                borderColor: t().border,
              }}
            >
              <Button
                onPress={() => toggleSort("name")}
                style={{ ...BTN_INTERACTIVE, flex: 1, flexDirection: "row", alignItems: "center", borderRadius: 3, paddingHorizontal: 3, height: 18 }}
                hoverStyle={btnHoverStyle(t(), "ghost")}
                activeStyle={btnActiveStyle(t(), "ghost")}
              >
                <Text style={{ fontSize: 11, color: t().text3 }}>{`名称${sortArrow("name")}`}</Text>
              </Button>
              <Button
                onPress={() => toggleSort("size")}
                style={{ ...BTN_INTERACTIVE, width: SIZE_COL_WIDTH, alignItems: "flex-end", justifyContent: "center", borderRadius: 3, paddingHorizontal: 3, height: 18 }}
                hoverStyle={btnHoverStyle(t(), "ghost")}
                activeStyle={btnActiveStyle(t(), "ghost")}
              >
                <Text style={{ fontSize: 11, color: t().text3 }}>{`大小${sortArrow("size")}`}</Text>
              </Button>
              <Button
                onPress={() => toggleSort("date")}
                style={{ ...BTN_INTERACTIVE, width: DATE_COL_WIDTH, alignItems: "flex-end", justifyContent: "center", borderRadius: 3, paddingHorizontal: 3, height: 18 }}
                hoverStyle={btnHoverStyle(t(), "ghost")}
                activeStyle={btnActiveStyle(t(), "ghost")}
              >
                <Text style={{ fontSize: 11, color: t().text3 }}>{`修改日期${sortArrow("date")}`}</Text>
              </Button>
            </View>

            <List
              each={filteredEntries()}
              estimatedItemSize={ROW_HEIGHT}
              keyExtractor={(entry) => entryKey(entry)}
              empty={renderEmptyState}
              style={{ flex: 1 }}
            >
              {(entryAccessor) => {
                const isSelected = () => selectedSet().has(entryKey(entryAccessor()));
                const isDropHover = () =>
                  entryAccessor().isFolder && dragOverKey() === entryKey(entryAccessor());
                const kind = () => kindOf(entryAccessor().name, entryAccessor().isFolder);
                const iconColor = () => colorForKind(kind(), t());

                return (
                  <View
                    dragValue={dragPayloadFor(entryAccessor())}
                    dragPreview={
                      <View
                        style={{
                          backgroundColor: t().accent,
                          paddingHorizontal: 9,
                          paddingVertical: 4,
                          borderRadius: 5,
                        }}
                      >
                        <Text style={{ fontSize: 11.5, fontWeight: "600", color: t().accentFg }}>
                          {dragLabelFor(entryAccessor())}
                        </Text>
                      </View>
                    }
                    onDragEnter={() => {
                      if (entryAccessor().isFolder) {
                        dragOverKey.set(entryKey(entryAccessor()));
                      }
                    }}
                    onDragLeave={() => {
                      if (dragOverKey() === entryKey(entryAccessor())) {
                        dragOverKey.set(null);
                      }
                    }}
                    onDrop={({ value }) => {
                      dragOverKey.set(null);
                      const entry = entryAccessor();
                      const cur = pane();
                      if (entry.isFolder) {
                        void handleInternalDrop(String(value), {
                          side: props.side,
                          source: cur.source,
                          folderHandle: entry.handle,
                          localPath: entry.path,
                          label: entry.name,
                        });
                      } else {
                        void handleInternalDrop(String(value), {
                          side: props.side,
                          source: cur.source,
                          folderHandle: cur.folderHandle,
                          localPath: cur.localPath,
                          label: cur.folderName,
                        });
                      }
                    }}
                    onPress={(e) =>
                      handleEntryPress(
                        entryAccessor(),
                        e.clickCount,
                        e.modifiers.platform,
                        e.modifiers.shift,
                      )
                    }
                    onContextMenu={(e) =>
                      handleEntryContextMenu(entryAccessor(), e.pagePosition.x, e.pagePosition.y)
                    }
                    hoverStyle={{
                      backgroundColor: isSelected() ? undefined : t().rowHover,
                    }}
                    style={{
                      height: ROW_HEIGHT,
                      flexDirection: "row",
                      alignItems: "center",
                      paddingHorizontal: 10,
                      gap: 6,
                      backgroundColor: isDropHover()
                        ? t().accentSoft
                        : isSelected()
                          ? isFocusedPane()
                            ? t().rowSel
                            : t().rowSelDim
                          : "transparent",
                      borderWidth: isDropHover() ? 1 : 0,
                      borderBottomWidth: 1,
                      borderColor: isDropHover() ? t().accentLine : t().rowLine,
                      overflow: "hidden",
                    }}
                  >
                    <Image
                      src={iconUriFor(iconNameForKind(kind()), iconColor())}
                      style={{ width: 14, height: 14 }}
                    />
                    <Text
                      style={{
                        flex: 1,
                        fontSize: 12.5,
                        color: t().text,
                      }}
                    >
                      {truncateMiddleVisual(entryAccessor().name, maxNameVisualUnits())}
                    </Text>
                    <Text
                      style={{
                        width: SIZE_COL_WIDTH,
                        textAlign: "right",
                        fontSize: 11.5,
                        color: t().text2,
                        fontVariant: ["tabular-nums"],
                      }}
                    >
                      {entryAccessor().isFolder ? "—" : formatBytes(entryAccessor().size)}
                    </Text>
                    <Text
                      style={{
                        width: DATE_COL_WIDTH,
                        textAlign: "right",
                        fontSize: 11,
                        color: t().text3,
                        fontVariant: ["tabular-nums"],
                      }}
                    >
                      {entryAccessor().modified ?? "—"}
                    </Text>
                  </View>
                );
              }}
            </List>
          </View>
        ) : (
          <View style={{ flex: 1 }}>
            {() =>
              filteredEntries().length === 0 ? (
                renderEmptyState()
              ) : (
                <List
                  each={gridRows()}
                  estimatedItemSize={GRID_ROW_HEIGHT}
                  keyExtractor={(row) => {
                    const first = row[0];
                    return first ? entryKey(first) : "";
                  }}
                  style={{ flex: 1 }}
                  contentStyle={{
                    paddingTop: GRID_PADDING,
                    paddingBottom: GRID_PADDING,
                  }}
                >
                  {(rowAccessor) => (
                    <View
                      style={{
                        height: GRID_ROW_HEIGHT,
                        flexDirection: "row",
                        alignItems: "flex-start",
                        paddingHorizontal: GRID_PADDING,
                        gap: GRID_GAP,
                      }}
                    >
                      <Each of={rowAccessor()} key={(entry) => entryKey(entry)}>
                        {(entryAccessor) => {
                          const isSelected = () =>
                            selectedSet().has(entryKey(entryAccessor()));
                          const isDropHover = () =>
                            entryAccessor().isFolder &&
                            dragOverKey() === entryKey(entryAccessor());
                          const kind = () =>
                            kindOf(entryAccessor().name, entryAccessor().isFolder);
                          const tint = () => colorForKind(kind(), t());

                          return (
                            <View
                              dragValue={dragPayloadFor(entryAccessor())}
                              dragPreview={
                                <View
                                  style={{
                                    backgroundColor: t().accent,
                                    paddingHorizontal: 9,
                                    paddingVertical: 4,
                                    borderRadius: 5,
                                  }}
                                >
                                  <Text
                                    style={{
                                      fontSize: 11.5,
                                      fontWeight: "600",
                                      color: t().accentFg,
                                    }}
                                  >
                                    {dragLabelFor(entryAccessor())}
                                  </Text>
                                </View>
                              }
                              onDragEnter={() => {
                                if (entryAccessor().isFolder) {
                                  dragOverKey.set(entryKey(entryAccessor()));
                                }
                              }}
                              onDragLeave={() => {
                                if (dragOverKey() === entryKey(entryAccessor())) {
                                  dragOverKey.set(null);
                                }
                              }}
                              onDrop={({ value }) => {
                                dragOverKey.set(null);
                                const entry = entryAccessor();
                                const cur = pane();
                                if (entry.isFolder) {
                                  void handleInternalDrop(String(value), {
                                    side: props.side,
                                    source: cur.source,
                                    folderHandle: entry.handle,
                                    localPath: entry.path,
                                    label: entry.name,
                                  });
                                } else {
                                  void handleInternalDrop(String(value), {
                                    side: props.side,
                                    source: cur.source,
                                    folderHandle: cur.folderHandle,
                                    localPath: cur.localPath,
                                    label: cur.folderName,
                                  });
                                }
                              }}
                              onPress={(e) =>
                                handleEntryPress(
                                  entryAccessor(),
                                  e.clickCount,
                                  e.modifiers.platform,
                                  e.modifiers.shift,
                                )
                              }
                              onContextMenu={(e) =>
                                handleEntryContextMenu(
                                  entryAccessor(),
                                  e.pagePosition.x,
                                  e.pagePosition.y,
                                )
                              }
                              hoverStyle={{
                                backgroundColor: isSelected() ? undefined : t().elevHover,
                              }}
                              style={{
                                width: GRID_CARD_WIDTH,
                                height: GRID_CARD_HEIGHT,
                                padding: 9,
                                borderRadius: 7,
                                gap: 6,
                                alignItems: "center",
                                backgroundColor: isDropHover()
                                  ? t().accentSoft
                                  : isSelected()
                                    ? isFocusedPane()
                                      ? t().rowSel
                                      : t().rowSelDim
                                    : t().elev,
                                borderWidth: 1,
                                borderColor:
                                  isDropHover() || isSelected()
                                    ? t().accentLine
                                    : t().border,
                              }}
                            >
                              <View
                                style={{
                                  width: 44,
                                  height: 36,
                                  borderRadius: 6,
                                  alignItems: "center",
                                  justifyContent: "center",
                                  backgroundColor: t().surfaceDim,
                                  borderWidth: 1,
                                  borderColor: tint(),
                                }}
                              >
                                <Text
                                  style={{
                                    fontSize: 10,
                                    fontWeight: "700",
                                    color: tint(),
                                  }}
                                >
                                  {badgeLabelForKind(kind(), entryAccessor().name)}
                                </Text>
                              </View>
                              <Text
                                style={{
                                  fontSize: 11.5,
                                  color: t().text,
                                  textAlign: "center",
                                }}
                              >
                                {truncateMiddle(entryAccessor().name, 14)}
                              </Text>
                              <Text
                                style={{
                                  fontSize: 10,
                                  color: t().text3,
                                  fontVariant: ["tabular-nums"],
                                }}
                              >
                                {entryAccessor().isFolder
                                  ? "文件夹"
                                  : formatBytes(entryAccessor().size)}
                              </Text>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  )}
                </List>
              )
            }
          </View>
        )
      }
    </View>
  );
}
