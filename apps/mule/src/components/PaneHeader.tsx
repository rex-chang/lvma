import { computed, effect, Image, Scroll, signal, Text, View, type InputRef } from "nsh";
import { Button, Input } from "nsh/base";
import type { StorageView } from "mule-native";
import { iconUriFor, truncateMiddle } from "../format";
import {
  accentKey,
  activeSide,
  editingAddressSide,
  expandLocalPath,
  goUp,
  handleInternalDrop,
  leftPane,
  localVolumes,
  navigateLocalPath,
  refreshPane,
  rightPane,
  searchFocusSide,
  searchQueries,
  setSearchQuery,
  showHidden,
  storages,
  switchPaneSource,
  themeMode,
  type BreadcrumbItem,
  type Side,
} from "../store";
import { BTN_INTERACTIVE, btnActiveStyle, btnHoverStyle, getTheme } from "../theme";

function formatCompactFree(bytes: number): string {
  const gb = 1024 * 1024 * 1024;
  const mb = 1024 * 1024;
  if (bytes >= gb) return `${(bytes / gb).toFixed(1)}G`;
  if (bytes >= mb) return `${Math.round(bytes / mb)}M`;
  return `${Math.round(bytes / 1024)}K`;
}

function usedPercent(storage: StorageView): number {
  if (storage.totalBytes <= 0) return 0;
  const used = Math.max(0, storage.totalBytes - storage.freeBytes);
  return Math.min(100, Math.round((used / storage.totalBytes) * 100));
}

export function PaneHeader(props: { side: Side }) {
  const t = computed(() => getTheme(themeMode(), accentKey()));
  const paneSig = () => (props.side === "left" ? leftPane : rightPane);
  const pane = () => paneSig()();
  const addressDraft = signal("");
  let searchInput: InputRef | undefined;
  const query = computed(() => searchQueries()[props.side]);

  effect(() => {
    if (searchFocusSide() === props.side) {
      searchInput?.focus();
      searchFocusSide.set(null);
    }
  });

  const itemCount = computed(() => {
    const q = query().trim().toLowerCase();
    const list = pane().entries;
    if (q.length === 0) return list.length;
    return list.filter((e) => e.name.toLowerCase().includes(q)).length;
  });

  function openAddressBar(): void {
    activeSide.set(props.side);
    addressDraft.set(pane().localPath || "~");
    editingAddressSide.set(props.side);
  }

  function submitAddressBar(): void {
    const next = addressDraft().trim();
    if (next.length > 0) {
      void navigateLocalPath(props.side, next);
    } else {
      editingAddressSide.set(null);
    }
  }

  const isExternalActive = (volPath: string) =>
    pane().source === "mac" &&
    (pane().localPath === volPath || pane().localPath.startsWith(`${volPath}/`));

  const isMacHomeActive = () =>
    pane().source === "mac" && !localVolumes().some((v) => isExternalActive(v.path));

  function jumpToBreadcrumb(index: number): void {
    const sig = paneSig();
    const current = sig();
    const target = current.breadcrumbs[index];
    if (!target) return;
    activeSide.set(props.side);
    if (current.source === "mac") {
      sig.set({
        ...current,
        localPath: target.path ?? current.localPath,
        folderName: target.name,
        breadcrumbs: current.breadcrumbs.slice(0, index + 1),
        selectedKeys: [],
      });
    } else {
      sig.set({
        ...current,
        folderHandle: target.handle,
        folderName: target.name,
        breadcrumbs: current.breadcrumbs.slice(0, index + 1),
        selectedKeys: [],
      });
    }
    void refreshPane(props.side);
  }

  function jumpToPinnedDir(item: BreadcrumbItem): void {
    const sig = paneSig();
    const current = sig();
    activeSide.set(props.side);
    editingAddressSide.set(null);
    if (current.source === "mac") {
      const targetPath = item.path ?? current.localPath;
      sig.set({
        ...current,
        localPath: targetPath,
        folderHandle: 0,
        folderName: item.name,
        breadcrumbs: [{ name: item.name, handle: 0, path: targetPath }],
        selectedKeys: [],
      });
    } else {
      sig.set({
        ...current,
        folderHandle: item.handle,
        folderName: item.name,
        breadcrumbs: [
          current.breadcrumbs[0] ?? { name: "根目录", handle: 0 },
          { name: item.name, handle: item.handle },
        ],
        selectedKeys: [],
      });
    }
    void refreshPane(props.side);
  }

  return (
    <View style={{ flexDirection: "column" }}>
      {/* Row 1 (Top): Pure Address / Path Bar (29px) */}
      {() =>
        editingAddressSide() === props.side ? (
          <View
            style={{
              height: 29,
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: 6,
              gap: 4,
              backgroundColor: t().tabbarBg,
              borderBottomWidth: 1,
              borderColor: t().border,
            }}
          >
            <Input
              autoFocus
              value={addressDraft()}
              placeholder="输入本地路径，如 /Volumes/HALFDAY 或 ~/Downloads"
              onChange={(e) => addressDraft.set(e.value)}
              onSubmit={submitAddressBar}
              style={{
                flex: 1,
                height: 22,
                fontSize: 11.5,
                color: t().text,
                placeholderColor: t().text3,
                backgroundColor: t().surfaceDim,
                borderWidth: 1,
                borderColor: t().accentLine,
                borderRadius: 4,
                paddingHorizontal: 7,
              }}
            />
            <Button
              onPress={submitAddressBar}
              style={{
                ...BTN_INTERACTIVE,
                height: 22,
                paddingHorizontal: 8,
                borderRadius: 4,
                justifyContent: "center",
                backgroundColor: t().accent,
              }}
              hoverStyle={btnHoverStyle(t(), "primary")}
              activeStyle={btnActiveStyle(t(), "primary")}
            >
              <Text style={{ fontSize: 11, fontWeight: "600", color: t().accentFg }}>前往</Text>
            </Button>
            <Button
              onPress={() => editingAddressSide.set(null)}
              style={{
                ...BTN_INTERACTIVE,
                height: 22,
                paddingHorizontal: 7,
                borderRadius: 4,
                justifyContent: "center",
                backgroundColor: t().elev,
                borderWidth: 1,
                borderColor: t().border,
              }}
              hoverStyle={btnHoverStyle(t(), "surface")}
              activeStyle={btnActiveStyle(t(), "surface")}
            >
              <Text style={{ fontSize: 11, color: t().text2 }}>取消</Text>
            </Button>
          </View>
        ) : (
          <View
            style={{
              height: 29,
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: 6,
              gap: 5,
              backgroundColor: t().tabbarBg,
              borderBottomWidth: 1,
              borderColor: t().border,
            }}
          >
            <Button
              accessibilityLabel="返回上级目录"
              onPress={() => void goUp(props.side)}
              style={{
                ...BTN_INTERACTIVE,
                width: 22,
                height: 21,
                borderRadius: 4,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: t().elev,
                borderWidth: 1,
                borderColor: t().border,
              }}
              hoverStyle={btnHoverStyle(t(), "surface")}
              activeStyle={btnActiveStyle(t(), "surface")}
            >
              <Text style={{ fontSize: 12, color: t().text2 }}>↑</Text>
            </Button>

            {() =>
              pane().source === "mac" ? (
                <Button
                  accessibilityLabel="编辑路径地址栏"
                  onPress={openAddressBar}
                  style={{
                    ...BTN_INTERACTIVE,
                    flex: 1,
                    height: 21,
                    paddingHorizontal: 8,
                    borderRadius: 4,
                    flexDirection: "row",
                    alignItems: "center",
                    backgroundColor: t().surfaceDim,
                    borderWidth: 1,
                    borderColor: t().border,
                  }}
                  hoverStyle={btnHoverStyle(t(), "surface")}
                  activeStyle={{ backgroundColor: t().elevActive, opacity: 0.9 }}
                >
                  <Text style={{ fontSize: 11.5, color: t().text }}>
                    {truncateMiddle(pane().localPath || "~", 46)}
                  </Text>
                </Button>
              ) : (
                <Scroll
                  horizontal
                  scrollbar={false}
                  style={{ flex: 1 }}
                  contentStyle={{ flexDirection: "row", alignItems: "center", gap: 3 }}
                >
                  <Each of={pane().breadcrumbs}>
                    {(crumb, idx) => {
                      const isLast = () => idx() === pane().breadcrumbs.length - 1;
                      return (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                          {() =>
                            idx() > 0 ? (
                              <Image src={iconUriFor("chev", t().text3)} style={{ width: 9, height: 9 }} />
                            ) : null
                          }
                          <Button
                            onPress={() => jumpToBreadcrumb(idx())}
                            style={{
                              ...BTN_INTERACTIVE,
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 4,
                              height: 21,
                              paddingHorizontal: 6,
                              borderRadius: 4,
                              backgroundColor: isLast() ? t().elev : "transparent",
                              borderWidth: isLast() ? 1 : 0,
                              borderColor: isLast() ? t().borderStrong : "transparent",
                            }}
                            hoverStyle={btnHoverStyle(t(), "ghost")}
                            activeStyle={btnActiveStyle(t(), "ghost")}
                          >
                            <Image src={iconUriFor("folder", isLast() ? t().icFolder : t().text3)} style={{ width: 11, height: 11 }} />
                            <Text
                              style={{
                                fontSize: 11,
                                fontWeight: isLast() ? "500" : "400",
                                color: isLast() ? t().text : t().text2,
                              }}
                            >
                              {truncateMiddle(crumb().name, 18)}
                            </Text>
                          </Button>
                        </View>
                      );
                    }}
                  </Each>
                </Scroll>
              )
            }

            <View
              style={{
                width: 128,
                height: 21,
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 6,
                borderRadius: 4,
                backgroundColor: t().surfaceDim,
                borderWidth: 1,
                borderColor: query().length > 0 ? t().accentLine : t().border,
              }}
            >
              <Image
                src={iconUriFor("search", t().text3)}
                style={{ width: 10, height: 10 }}
              />
              <Input
                ref={(el: InputRef) => {
                  searchInput = el;
                }}
                testID={`search-${props.side}`}
                value={query()}
                placeholder="筛选当前目录…"
                onChange={(e) => setSearchQuery(props.side, e.value)}
                style={{
                  flex: 1,
                  height: 21,
                  fontSize: 11,
                  color: t().text,
                  placeholderColor: t().text3,
                  backgroundColor: "transparent",
                  padding: 0,
                }}
              />
              {() =>
                query().length > 0 ? (
                  <Button
                    accessibilityLabel={`清除搜索-${props.side}`}
                    onPress={() => setSearchQuery(props.side, "")}
                    style={{
                      ...BTN_INTERACTIVE,
                      width: 14,
                      height: 14,
                      borderRadius: 7,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                    hoverStyle={btnHoverStyle(t(), "ghost")}
                    activeStyle={btnActiveStyle(t(), "ghost")}
                  >
                    <Text style={{ fontSize: 10.5, color: t().text3 }}>×</Text>
                  </Button>
                ) : null
              }
            </View>

            <Button
              accessibilityLabel="切换显示隐藏文件"
              onPress={() => {
                showHidden.set(!showHidden());
                void refreshPane("left");
                void refreshPane("right");
              }}
              style={{
                ...BTN_INTERACTIVE,
                height: 21,
                paddingHorizontal: 7,
                borderRadius: 4,
                justifyContent: "center",
                backgroundColor: showHidden() ? t().accentSoft : "transparent",
                borderWidth: showHidden() ? 1 : 0,
                borderColor: showHidden() ? t().accentLine : "transparent",
              }}
              hoverStyle={btnHoverStyle(t(), "ghost")}
              activeStyle={btnActiveStyle(t(), "ghost")}
            >
              <Text
                style={{
                  fontSize: 10.5,
                  color: showHidden() ? t().accent : t().text3,
                }}
              >
                {showHidden() ? "显隐藏" : "隐藏"}
              </Text>
            </Button>

            <Text
              style={{
                fontSize: 10.5,
                color: t().text3,
                paddingHorizontal: 4,
                fontVariant: ["tabular-nums"],
              }}
            >
              {`${itemCount()} 项`}
            </Text>
          </View>
        )
      }

      {/* Row 2 (Bottom): Devices / Volumes | Quick Shortcut Dirs (31px) */}
      <View
        style={{
          height: 31,
          flexDirection: "row",
          alignItems: "stretch",
          paddingHorizontal: 6,
          backgroundColor: t().chrome,
          borderBottomWidth: 1,
          borderColor: t().border,
        }}
      >
        <Scroll
          horizontal
          scrollbar={false}
          style={{ flex: 1 }}
          contentStyle={{ flexDirection: "row", alignItems: "center", gap: 3 }}
        >
          <Button
            onPress={() => {
              editingAddressSide.set(null);
              void switchPaneSource(props.side, "mac");
            }}
            style={{
              ...BTN_INTERACTIVE,
              height: 23,
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: 8,
              borderRadius: 5,
              backgroundColor: isMacHomeActive() ? t().accentSoft : "transparent",
              borderWidth: isMacHomeActive() ? 1 : 0,
              borderColor: isMacHomeActive() ? t().accentLine : "transparent",
            }}
            hoverStyle={btnHoverStyle(t(), "ghost")}
            activeStyle={btnActiveStyle(t(), "ghost")}
          >
            <Text
              style={{
                fontSize: 11.5,
                fontWeight: isMacHomeActive() ? "600" : "400",
                color: isMacHomeActive() ? t().accent : t().text2,
              }}
            >
              Mac
            </Text>
          </Button>

          <Each of={localVolumes()}>
            {(vol) => {
              const active = () => isExternalActive(vol().path);
              return (
                <View
                  onDrop={({ value }) =>
                    void handleInternalDrop(String(value), {
                      side: props.side,
                      source: "mac",
                      folderHandle: 0,
                      localPath: vol().path,
                      label: vol().name,
                    })
                  }
                >
                <Button
                  accessibilityLabel={`外置卷 ${vol().name}`}
                  onPress={() => void navigateLocalPath(props.side, vol().path)}
                  style={{
                    ...BTN_INTERACTIVE,
                    height: 23,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 8,
                    borderRadius: 5,
                    backgroundColor: active() ? t().accentSoft : "transparent",
                    borderWidth: active() ? 1 : 0,
                    borderColor: active() ? t().accentLine : "transparent",
                  }}
                  hoverStyle={btnHoverStyle(t(), "ghost")}
                  activeStyle={btnActiveStyle(t(), "ghost")}
                >
                  <View
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: active() ? t().accent : t().ok,
                    }}
                  />
                  <Text
                    style={{
                      fontSize: 11.5,
                      fontWeight: active() ? "600" : "400",
                      color: active() ? t().text : t().text2,
                    }}
                  >
                    {truncateMiddle(vol().name, 12)}
                  </Text>
                </Button>
                </View>
              );
            }}
          </Each>

          <Each of={storages()}>
            {(storage) => {
              const isSelected = () => pane().source === storage().id;
              const pct = () => usedPercent(storage());
              const barColor = () => (pct() > 70 ? t().warn : t().accent);
              return (
                <View
                  onDrop={({ value }) =>
                    void handleInternalDrop(String(value), {
                      side: props.side,
                      source: storage().id,
                      folderHandle: 0,
                      localPath: "",
                      label: storage().description || "存储",
                    })
                  }
                >
                <Button
                  onPress={() => {
                    editingAddressSide.set(null);
                    void switchPaneSource(props.side, storage().id);
                  }}
                  style={{
                    ...BTN_INTERACTIVE,
                    flexDirection: "column",
                    justifyContent: "space-between",
                    paddingTop: 3,
                    paddingBottom: 2,
                    paddingHorizontal: 8,
                    borderRadius: 5,
                    minWidth: 88,
                    backgroundColor: isSelected() ? t().accentSoft : "transparent",
                    borderWidth: isSelected() ? 1 : 0,
                    borderColor: isSelected() ? t().accentLine : "transparent",
                  }}
                  hoverStyle={btnHoverStyle(t(), "ghost")}
                  activeStyle={btnActiveStyle(t(), "ghost")}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: isSelected() ? "600" : "400",
                        color: isSelected() ? t().text : t().text2,
                      }}
                    >
                      {truncateMiddle(storage().description || "存储", 9)}
                    </Text>
                    <Text
                      style={{
                        fontSize: 10,
                        color: pct() > 70 ? t().warnText : t().text3,
                        fontVariant: ["tabular-nums"],
                      }}
                    >
                      {`余 ${formatCompactFree(storage().freeBytes)}`}
                    </Text>
                  </View>
                  <View
                    style={{
                      height: 2,
                      width: "100%",
                      borderRadius: 1,
                      backgroundColor: t().borderStrong,
                      overflow: "hidden",
                      marginTop: 2,
                    }}
                  >
                    <View
                      style={{
                        height: 2,
                        width: `${pct()}%`,
                        backgroundColor: barColor(),
                      }}
                    />
                  </View>
                </Button>
                </View>
              );
            }}
          </Each>

          {() =>
            pane().pinnedDirs.length > 0 ? (
              <View
                style={{
                  width: 1,
                  height: 14,
                  backgroundColor: t().borderStrong,
                  marginHorizontal: 4,
                }}
              />
            ) : null
          }

          <Each of={pane().pinnedDirs}>
            {(dir) => {
              const isCurrent = () =>
                pane().source === "mac"
                  ? typeof dir().path === "string" &&
                    expandLocalPath(pane().localPath) === expandLocalPath(dir().path ?? "")
                  : pane().folderHandle === dir().handle && dir().handle !== 0;
              return (
                <View
                  onDrop={({ value }) => {
                    const cur = pane();
                    void handleInternalDrop(String(value), {
                      side: props.side,
                      source: cur.source,
                      folderHandle: dir().handle,
                      localPath: dir().path ?? cur.localPath,
                      label: dir().name,
                    });
                  }}
                >
                <Button
                  onPress={() => jumpToPinnedDir(dir())}
                  style={{
                    ...BTN_INTERACTIVE,
                    height: 22,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 3,
                    paddingHorizontal: 6,
                    borderRadius: 4,
                    backgroundColor: isCurrent() ? t().elev : "transparent",
                    borderWidth: isCurrent() ? 1 : 0,
                    borderColor: isCurrent() ? t().borderStrong : "transparent",
                  }}
                  hoverStyle={btnHoverStyle(t(), "ghost")}
                  activeStyle={btnActiveStyle(t(), "ghost")}
                >
                  <Image src={iconUriFor("folder", isCurrent() ? t().accent : t().text3)} style={{ width: 10, height: 10 }} />
                  <Text style={{ fontSize: 11, color: isCurrent() ? t().text : t().text2 }}>
                    {truncateMiddle(dir().name, 10)}
                  </Text>
                </Button>
                </View>
              );
            }}
          </Each>
        </Scroll>
      </View>
    </View>
  );
}
