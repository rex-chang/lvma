// Split Graphite 界面组件：顶栏、两栏、中缝、功能条、冲突条、传输条、状态行、对话框。
// NSH 的响应式是 Solid 式的：组件函数只跑一次，信号必须在 JSX 表达式里读才会跟着变，
// 所以这里一律用 t()/s() 访问器在 JSX 里取当前主题和状态。
import { Clipboard, Image, List, Scroll, Text, View, keymap, type InputStyle, type KeyEvent } from "nsh";
import { Input, TitleBar } from "nsh/base";
import { pick, toggleLang } from "./i18n";
import type { JSX } from "nsh/jsx-runtime";
import {
  S,
  activeFolderLabel,
  answerConflict,
  cancelAllTransfers,
  cancelTransfer,
  clearDropTarget,
  closeDialog,
  confirmDelete,
  confirmNewFolder,
  confirmQuickMove,
  confirmRename,
  copyFromPane,
  copyToOther,
  dragPayloadFor,
  dropItems,
  dropLocalFiles,
  dropTarget,
  exportDiagnostics,
  filterRef,
  focusRoot,
  moveQuickIndex,
  moveToOther,
  openDelete,
  openDiagnose,
  openDirTab,
  openNewFolder,
  openQuickMove,
  openRename,
  paneListRefs,
  quickMoveFiltered,
  reconnect,
  refreshActivePane,
  refreshDevices,
  rootRef,
  selectRow,
  setConflictApplyAll,
  setDialogValue,
  setDropTarget,
  setFilter,
  switchVolume,
  toggleHidden,
  toggleLayout,
  toggleSort,
  volumeLabel,
  visibleItems,
  selectPane,
  setDragOver,
  toggleQueue,
  type Item,
  type SortKey,
} from "./state";
import { handleKey } from "./keys";
import { clipText, failureText, formatBytes, iconUri, kindOf, storageLabel } from "./format";
import type { Diagnostics, Failure } from "./types";
import { buildTheme, setAccent, setThemeMode, theme, type AccentName } from "./theme";

const MONO = "Menlo, monospace";
const ACCENTS: AccentName[] = ["sky", "emerald", "amber", "graphite"];

const t = () => theme();
const s = () => S();

// ---------- 小部件 ----------

function ToolButton(props: { label: string; hint?: string; onPress: () => void; danger?: boolean; testID?: string }) {
  return (
    <View
      testID={props.testID}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: t().elevHover }}
      style={{
        height: 25,
        paddingLeft: 6,
        paddingRight: 6,
        borderRadius: 5,
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
      }}
    >
      <If when={props.hint !== undefined}>
        <Text style={{ fontSize: 10, fontFamily: MONO, color: t().accent }}>{props.hint ?? ""}</Text>
      </If>
      <Text style={{ fontSize: 12, color: props.danger ? t().danger : t().text }}>{props.label}</Text>
    </View>
  );
}

function FnButton(props: { keys: string; label: string; onPress: () => void; danger?: boolean; testID?: string }) {
  return (
    <View
      testID={props.testID}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: t().elevHover }}
      style={{
        height: 21,
        paddingLeft: 7,
        paddingRight: 7,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: t().border,
        backgroundColor: t().elev,
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
      }}
    >
      <Text style={{ fontSize: 10, fontFamily: MONO, fontWeight: 600, color: props.danger ? t().danger : t().accent }}>
        {props.keys}
      </Text>
      <Text style={{ fontSize: 11, color: props.danger ? t().danger : t().text2 }}>{props.label}</Text>
    </View>
  );
}

function TextButton(props: { label: string; color: string; onPress: () => void; testID?: string }) {
  return (
    <View testID={props.testID} onPress={props.onPress} style={{ paddingLeft: 4, paddingRight: 4, paddingTop: 2, paddingBottom: 2 }}>
      <Text style={{ fontSize: 11, color: props.color }}>{props.label}</Text>
    </View>
  );
}

// ---------- 顶栏 ----------

function deviceCapsule(): string {
  const st = s();
  const device = st.device;
  if (!device) return st.sessionState === "connecting" ? pick("正在连接…", "Connecting…") : pick("未连接设备", "No device");
  // 设备把内部序列号写在型号名里（如 "BENGAL-IDP _SN:…"），顶栏只留型号再加 USB 序列号尾段，避免把型号挤断。
  const fallback = pick("MTP 设备", "MTP device");
  const model = (device.model ?? fallback).replace(/\s*_SN:.*$/, "").trim() || fallback;
  const serial = device.key.serial ? ` · ${device.key.serial.slice(-8)}` : "";
  return `${model}${serial}`;
}

function TopBar() {
  // 输入框聚焦时按 Esc：清空筛选并把焦点还给根视图（原生输入框会吃掉 Esc，不触发 onKeyDown）
  keymap.bind(
    "escape",
    () => {
      if (S().dialog) return;
      setFilter(S().activePane, "");
      focusRoot();
    },
    { when: "always" },
  );
  return (
    <TitleBar
      testID="topbar"
      style={{
        height: 40,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 4,
        paddingRight: 12,
        gap: 4,
        backgroundColor: t().chrome,
        borderBottomWidth: 1,
        borderBottomColor: t().border,
      }}
    >
      <Text style={{ fontSize: 12, fontWeight: 600, color: t().text }}>{pick("驴马", "lvma")}</Text>
      <View
        testID="device-capsule"
        onPress={refreshDevices}
        hoverStyle={{ backgroundColor: t().elevHover }}
        style={{
          height: 25,
          paddingLeft: 8,
          paddingRight: 9,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: t().border,
          backgroundColor: t().surfaceDim,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          minWidth: 0,
          flexShrink: 1,
        }}
      >
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor:
              s().sessionState === "ready" ? t().ok : s().sessionState === "connecting" ? t().warn : t().danger,
          }}
        />
        <Text style={{ fontSize: 11.5, color: s().device ? t().text : t().text2 }}>
          {clipText(deviceCapsule(), 16)}
        </Text>
      </View>
      <View
        style={{
          flexDirection: "row",
          height: 25,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: t().border,
          backgroundColor: t().surfaceDim,
          padding: 2,
          gap: 2,
        }}
      >
        <View
          testID="layout-single"
          onPress={() => {
            if (S().layout !== "single") toggleLayout();
          }}
          style={{
            paddingLeft: 8,
            paddingRight: 8,
            borderRadius: 4,
            justifyContent: "center",
            backgroundColor: s().layout === "single" ? t().accentSoft : "transparent",
          }}
        >
          <Text style={{ fontSize: 11.5, color: s().layout === "single" ? t().accent : t().text2 }}>{pick("单栏", "Single")}</Text>
        </View>
        <View
          testID="layout-dual"
          onPress={() => {
            if (S().layout !== "dual") toggleLayout();
          }}
          style={{
            paddingLeft: 8,
            paddingRight: 8,
            borderRadius: 4,
            justifyContent: "center",
            backgroundColor: s().layout === "dual" ? t().accentSoft : "transparent",
          }}
        >
          <Text style={{ fontSize: 11.5, color: s().layout === "dual" ? t().accent : t().text2 }}>{pick("TC 双栏", "TC Dual")}</Text>
        </View>
      </View>
      <ToolButton testID="refresh" label={pick("刷新", "Refresh")} onPress={() => void refreshActivePane()} />
      <ToolButton label={pick("快速移动", "Go to…")} hint="⌘K" onPress={() => void openQuickMove()} />
      <ToolButton label={pick("新建文件夹", "New folder")} hint="⌘⇧N" onPress={openNewFolder} />
      <ToolButton label={pick("删除", "Delete")} hint="⌘⌫" onPress={openDelete} danger />
      <View style={{ flex: 1 }} />
      <View
        testID="theme-toggle"
        onPress={() => setThemeMode(t().mode === "dark" ? "light" : "dark")}
        hoverStyle={{ backgroundColor: t().elevHover }}
        style={{ height: 25, paddingLeft: 8, paddingRight: 8, borderRadius: 5, justifyContent: "center" }}
      >
        <Text style={{ fontSize: 11.5, color: t().text2 }}>{t().mode === "dark" ? pick("深色", "Dark") : pick("浅色", "Light")}</Text>
      </View>
      <View
        testID="lang-toggle"
        onPress={toggleLang}
        hoverStyle={{ backgroundColor: t().elevHover }}
        style={{ height: 24, paddingLeft: 8, paddingRight: 8, borderRadius: 5, alignItems: "center", justifyContent: "center" }}
      >
        <Text style={{ fontSize: 11.5, color: t().text2 }}>{pick("中文", "EN")}</Text>
      </View>
      <Each of={ACCENTS}>
        {(name) => (
          <View
            testID={`accent-${name()}`}
            onPress={() => setAccent(name())}
            style={{ width: 18, height: 22, alignItems: "center", justifyContent: "center" }}
          >
            <View
              style={{
                width: 11,
                height: 11,
                borderRadius: 6,
                backgroundColor: buildTheme(theme().mode, name()).accent,
                borderWidth: t().accentName === name() ? 2 : 1,
                borderColor: t().accentName === name() ? t().text : "transparent",
              }}
            />
          </View>
        )}
      </Each>
      <Input
        testID="filter"
        ref={(r) => {
          filterRef.current = r;
        }}
        value={s().panes[s().activePane].filter}
        onChange={(e) => setFilter(S().activePane, e.value)}
        onKeyDown={(e: KeyEvent) => {
          if (e.key === "Escape") {
            setFilter(S().activePane, "");
            focusRoot();
          }
        }}
        placeholder={pick("筛选活动栏 ⌘F", "Filter pane ⌘F")}
        style={{
          width: 108,
          height: 24,
          fontSize: 11.5,
          color: t().text,
          backgroundColor: t().surfaceDim,
          borderWidth: 1,
          borderColor: t().border,
          borderRadius: 5,
          paddingLeft: 7,
          paddingRight: 7,
        }}
      />
      <ToolButton testID="diagnose" label={pick("诊断", "Diagnose")} hint="⌘D" onPress={() => void openDiagnose()} />
    </TitleBar>
  );
}

// ---------- 存储卷与目录 Tab ----------

function VolumeTab(props: { index: 0 | 1; volumeId: string; label: string; free?: number; total?: number }) {
  return (
    <View
      testID={`vol-${props.index}-${props.volumeId}`}
      onPress={() => void switchVolume(props.index, props.volumeId)}
      hoverStyle={{ backgroundColor: t().elevHover }}
      style={{
        paddingLeft: 10,
        paddingRight: 10,
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        borderBottomWidth: 2,
        borderBottomColor: s().panes[props.index].volumeId === props.volumeId ? t().accent : "transparent",
        backgroundColor: s().panes[props.index].volumeId === props.volumeId ? t().surface : "transparent",
        position: "relative",
      }}
    >
      <Text
        style={{
          fontSize: 12,
          fontWeight: s().panes[props.index].volumeId === props.volumeId ? 600 : 400,
          color: s().panes[props.index].volumeId === props.volumeId ? t().accent : t().text2,
        }}
      >
        {props.label}
      </Text>
      <If when={props.free !== undefined && props.total !== undefined}>
        <Text style={{ fontSize: 10.5, color: t().text3, fontFamily: MONO }}>
          {pick(`余 ${formatBytes(props.free ?? 0)}`, `${formatBytes(props.free ?? 0)} free`)}
        </Text>
      </If>
      <If when={props.total !== undefined && props.total > 0}>
        <View style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 2, backgroundColor: t().border }}>
          <View
            style={{
              width: `${Math.round(volumeUsedRatio(props.free ?? 0, props.total ?? 1) * 100)}%`,
              height: 2,
              backgroundColor: volumeUsedRatio(props.free ?? 0, props.total ?? 1) > 0.7 ? t().warn : t().accentLine,
            }}
          />
        </View>
      </If>
    </View>
  );
}

function volumeUsedRatio(free: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(1, Math.max(0, 1 - free / total));
}

function VolumeTabs(props: { index: 0 | 1 }) {
  return (
    <View
      style={{
        height: 32,
        flexDirection: "row",
        alignItems: "stretch",
        backgroundColor: t().chrome,
        borderBottomWidth: 1,
        borderBottomColor: t().border,
      }}
    >
      <VolumeTab index={props.index} volumeId="host" label={pick("Mac 本地", "Mac")} />
      <Each of={s().storages}>
        {(storage) => (
          <VolumeTab
            index={props.index}
            volumeId={`s:${storage().id}`}
            label={storageLabel(storage().description, false)}
            free={storage().free_bytes}
            total={storage().total_bytes}
          />
        )}
      </Each>
      <View style={{ flex: 1 }} />
      <Text style={{ alignSelf: "center", paddingRight: 10, fontSize: 10.5, color: t().text3 }}>
        {pick(`${s().storages.length} 个存储`, `${s().storages.length} storages`)}
      </Text>
    </View>
  );
}

function DirTabsRow(props: { index: 0 | 1 }) {
  return (
    <View
      style={{
        height: 29,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 8,
        paddingRight: 8,
        gap: 4,
        backgroundColor: t().tabbarBg,
        borderBottomWidth: 1,
        borderBottomColor: t().border,
      }}
    >
      <Each of={s().panes[props.index].dirTabs} key="index">
        {(tab, idx) => (
          <View
            testID={`dirtab-${props.index}-${idx()}`}
            onPress={() => void openDirTab(props.index, idx())}
            onDragOver={() => setDropTarget(dropTabKey(props.index, idx()))}
            onDragLeave={() => clearDropTarget(dropTabKey(props.index, idx()))}
            onDrop={({ value }) => void dropItems(value, { paneIndex: props.index, handle: tab().handle, path: tab().path })}
            hoverStyle={{ backgroundColor: t().elevHover }}
            style={{
              height: 21,
              paddingLeft: 7,
              paddingRight: 7,
              borderRadius: 4,
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              backgroundColor: isDropTab(props.index, idx())
                ? t().rowSel
                : s().panes[props.index].activeTab === idx()
                  ? t().accentSoft
                  : "transparent",
              borderWidth: 1,
              borderColor: isDropTab(props.index, idx())
                ? t().accent
                : s().panes[props.index].activeTab === idx()
                  ? t().accentLine
                  : "transparent",
            }}
          >
            <Text
              style={{
                fontSize: 11.5,
                color:
                  isDropTab(props.index, idx()) || s().panes[props.index].activeTab === idx()
                    ? t().accent
                    : t().text2,
              }}
            >
              {clipText(tab().label, 10)}
            </Text>
            <If when={tab().count !== undefined}>
              <Text style={{ fontSize: 10, color: t().text3, fontFamily: MONO }}>{tab().count ?? ""}</Text>
            </If>
          </View>
        )}
      </Each>
      <If when={s().panes[props.index].activeTab === -1 && s().panes[props.index].stack.length > 1}>
        <Text style={{ fontSize: 11, color: t().text3, paddingLeft: 4 }}>
          {`› ${clipText(currentFolderName(props.index), 12)}`}
        </Text>
      </If>
      <View style={{ flex: 1 }} />
      <View
        testID="hidden-toggle"
        onPress={toggleHidden}
        hoverStyle={{ backgroundColor: t().elevHover }}
        style={{
          height: 21,
          paddingLeft: 6,
          paddingRight: 6,
          borderRadius: 4,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
        }}
      >
        <Text style={{ fontSize: 10.5, color: s().showHidden ? t().accent : t().text3 }}>
          {s().showHidden ? pick("隐藏项已显示", "Hidden shown") : pick("隐藏项", "Hidden")}
        </Text>
        <Text style={{ fontSize: 9.5, color: t().text3, fontFamily: MONO }}>⌘.</Text>
      </View>
    </View>
  );
}

function currentFolderName(index: 0 | 1): string {
  const stack = s().panes[index].stack;
  return stack.length > 0 ? stack[stack.length - 1].name : "";
}

function ColumnHeader(props: { index: 0 | 1 }) {
  const label = (key: SortKey, text: string) => `${text}${s().panes[props.index].sortKey === key ? (s().panes[props.index].sortAsc ? " ▲" : " ▼") : ""}`;
  const color = (key: SortKey) => (s().panes[props.index].sortKey === key ? t().text2 : t().text3);
  return (
    <View
      style={{
        height: 24,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 12,
        paddingRight: 12,
        gap: 7,
        backgroundColor: t().surfaceDim,
        borderBottomWidth: 1,
        borderBottomColor: t().border,
      }}
    >
      <View testID={`sort-${props.index}-name`} onPress={() => toggleSort(props.index, "name")} style={{ flex: 1 }}>
        <Text style={{ fontSize: 11, color: color("name") }}>{label("name", pick("名称", "Name"))}</Text>
      </View>
      <View testID={`sort-${props.index}-size`} onPress={() => toggleSort(props.index, "size")} style={{ width: 84 }}>
        <Text style={{ fontSize: 11, textAlign: "right", color: color("size") }}>{label("size", pick("大小", "Size"))}</Text>
      </View>
      <View testID={`sort-${props.index}-date`} onPress={() => toggleSort(props.index, "date")} style={{ width: 88 }}>
        <Text style={{ fontSize: 11, textAlign: "right", color: color("date") }}>{label("date", pick("修改日期", "Modified"))}</Text>
      </View>
    </View>
  );
}

// ---------- 文件行与文件表 ----------

function dropRowKey(paneIndex: 0 | 1, name: string): string {
  return `row:${paneIndex}:${name}`;
}

function dropTabKey(paneIndex: 0 | 1, idx: number): string {
  return `tab:${paneIndex}:${idx}`;
}

function dropPaneKey(paneIndex: 0 | 1): string {
  return `pane:${paneIndex}`;
}

function isDropRow(paneIndex: 0 | 1, item: Item): boolean {
  return item.isFolder && dropTarget() === dropRowKey(paneIndex, item.name);
}

function isDropTab(paneIndex: 0 | 1, idx: number): boolean {
  return dropTarget() === dropTabKey(paneIndex, idx);
}

function isDropPane(paneIndex: 0 | 1): boolean {
  return dropTarget() === dropPaneKey(paneIndex);
}

function dropHintText(paneIndex: 0 | 1): string {
  const pane = s().panes[paneIndex];
  const stack = pane.stack;
  const current = stack.length > 0 ? stack[stack.length - 1].name : "";
  const volume = volumeLabel(pane.volumeId);
  const label = stack.length > 1 && current ? `${volume} / ${current}` : volume;
  return pick(`松手放到 ${label}`, `Drop into ${label}`);
}

function DragChip(props: { name: string; isFolder: boolean }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingLeft: 8,
        paddingRight: 8,
        paddingTop: 4,
        paddingBottom: 4,
        borderRadius: 6,
        backgroundColor: t().elev,
        borderWidth: 1,
        borderColor: t().borderStrong,
      }}
    >
      <Image src={iconUri(kindOf(props.name, props.isFolder), t())} style={{ width: 14, height: 14 }} />
      <Text style={{ fontSize: 11.5, color: t().text }}>{clipText(props.name, 22)}</Text>
    </View>
  );
}

function FileRow(props: { paneIndex: 0 | 1; item: Item; index: number }) {
  return (
    <View
      testID={`row-${props.paneIndex}-${props.index}`}
      dragValue={dragPayloadFor(props.paneIndex, props.item.name)}
      dragPreview={<DragChip name={props.item.name} isFolder={props.item.isFolder} />}
      onPress={(e) => selectRow(props.paneIndex, props.index, e.modifiers, e.clickCount)}
      onDragOver={props.item.isFolder ? () => setDropTarget(dropRowKey(props.paneIndex, props.item.name)) : undefined}
      onDragLeave={props.item.isFolder ? () => clearDropTarget(dropRowKey(props.paneIndex, props.item.name)) : undefined}
      onDrop={
        props.item.isFolder
          ? ({ value }) => void dropItems(value, { paneIndex: props.paneIndex, handle: props.item.object?.handle, path: props.item.hostPath })
          : undefined
      }
      hoverStyle={{ backgroundColor: t().rowHover }}
      style={{
        height: 26,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 12,
        paddingRight: 12,
        gap: 7,
        backgroundColor: isDropRow(props.paneIndex, props.item) ? t().rowSel : rowBackground(props.paneIndex, props.item.name),
        opacity: props.item.hidden ? 0.62 : 1,
      }}
    >
      <Image src={iconUri(kindOf(props.item.name, props.item.isFolder), t())} style={{ width: 15, height: 15 }} />
      <Text
        style={{
          flex: 1,
          fontSize: 12.5,
          color: isDropRow(props.paneIndex, props.item) ? t().accent : rowTextColor(props.paneIndex, props.item.name),
        }}
      >
        {clipText(props.item.name, s().layout === "single" ? 62 : 19)}
      </Text>
      <Text style={{ width: 84, textAlign: "right", fontSize: 11.5, color: t().text2, fontFamily: MONO }}>
        {props.item.isFolder ? "—" : formatBytes(props.item.size)}
      </Text>
      <Text style={{ width: 88, textAlign: "right", fontSize: 11, color: t().text3, fontFamily: MONO }}>
        {props.item.modifiedLabel}
      </Text>
    </View>
  );
}

function rowBackground(paneIndex: 0 | 1, name: string): string {
  const st = s();
  if (!st.panes[paneIndex].selected.includes(name)) return "transparent";
  const active = st.layout === "single" || st.activePane === paneIndex;
  return active ? t().rowSel : t().rowSelDim;
}

function rowTextColor(paneIndex: 0 | 1, name: string): string {
  const st = s();
  if (st.panes[paneIndex].selected.includes(name)) return t().text;
  const active = st.layout === "single" || st.activePane === paneIndex;
  return active ? t().text : t().text2;
}

function PaneView(props: { index: 0 | 1 }) {
  return (
    <View
      testID={`pane-${props.index}`}
      onPress={() => selectPane(props.index)}
      onDragOver={() => setDropTarget(dropPaneKey(props.index))}
      onDragLeave={() => clearDropTarget(dropPaneKey(props.index))}
      onDrop={({ value }) => void dropItems(value, { paneIndex: props.index })}
      style={{
        flex: 1,
        flexDirection: "column",
        backgroundColor: isDropPane(props.index) ? t().accentSoft : t().surface,
        minWidth: 0,
      }}
    >
      <View
        style={{
          height: 2,
          backgroundColor:
            s().layout === "dual" && s().activePane === props.index ? t().accent : "transparent",
        }}
      />
      <VolumeTabs index={props.index} />
      <DirTabsRow index={props.index} />
      <ColumnHeader index={props.index} />
      <View style={{ flex: 1, minHeight: 0 }}>
        <If when={isDropPane(props.index)}>
          <View
            testID={`drop-hint-${props.index}`}
            style={{
              height: 24,
              justifyContent: "center",
              paddingLeft: 12,
              paddingRight: 12,
              backgroundColor: t().accentSoft,
              borderBottomWidth: 1,
              borderBottomColor: t().accentLine,
            }}
          >
            <Text style={{ fontSize: 11, color: t().accent }}>{dropHintText(props.index)}</Text>
          </View>
        </If>
        <If when={s().panes[props.index].error !== ""}>
          <View style={{ padding: 16 }}>
            <Text style={{ fontSize: 12, color: t().danger, lineHeight: 18 }}>{s().panes[props.index].error}</Text>
          </View>
        </If>
        <If when={s().panes[props.index].error === "" && paneIsEmpty(props.index)}>
          <View style={{ padding: 16 }}>
            <Text style={{ fontSize: 12, color: t().text3 }}>{emptyText(props.index)}</Text>
          </View>
        </If>
        <List
          ref={(r) => {
            paneListRefs[props.index] = r;
          }}
          each={visibleItems(s().panes[props.index], s().showHidden)}
          estimatedItemSize={26}
          keyExtractor={(row) => row.name}
          style={{ flex: 1 }}
        >
          {(row, index) => <FileRow paneIndex={props.index} item={row()} index={index()} />}
        </List>
      </View>
    </View>
  );
}

function paneIsEmpty(index: 0 | 1): boolean {
  return visibleItems(s().panes[index], s().showHidden).length === 0;
}

function emptyText(index: 0 | 1): string {
  const pane = s().panes[index];
  if (pane.loading) return pick("读取中…", "Loading…");
  if (pane.filter.trim() !== "") return pick("没有匹配的条目", "No matches");
  return pick("空文件夹", "Empty folder");
}

// ---------- 中缝动作桥 ----------

function BridgeButton(props: { glyph: string; onPress: () => void; testID: string }) {
  return (
    <View
      testID={props.testID}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: t().elevHover }}
      style={{
        width: 24,
        height: 26,
        borderRadius: 5,
        borderWidth: 1,
        borderColor: t().border,
        backgroundColor: t().elev,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ fontSize: 12, color: t().text2 }}>{props.glyph}</Text>
    </View>
  );
}

function Bridge() {
  return (
    <View
      style={{
        width: 32,
        flexDirection: "column",
        alignItems: "center",
        paddingTop: 86,
        gap: 5,
        backgroundColor: t().winBg,
        borderLeftWidth: 1,
        borderRightWidth: 1,
        borderColor: t().border,
      }}
    >
      <BridgeButton testID="bridge-copy-right" glyph="→" onPress={() => void copyFromPane(0)} />
      <BridgeButton testID="bridge-copy-left" glyph="←" onPress={() => void copyFromPane(1)} />
      <BridgeButton testID="bridge-move" glyph="⇄" onPress={() => void moveToOther()} />
    </View>
  );
}

// ---------- 底部各区 ----------

function FnBar() {
  return (
    <View
      style={{
        height: 28,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 10,
        paddingRight: 12,
        gap: 6,
        backgroundColor: t().chrome,
        borderTopWidth: 1,
        borderTopColor: t().border,
      }}
    >
      <FnButton testID="fn-copy" keys="⌘C" label={pick("复制到对面", "Copy across")} onPress={() => void copyToOther()} />
      <FnButton testID="fn-move" keys="⌘⌥V" label={pick("移动到对面", "Move across")} onPress={() => void moveToOther()} />
      <FnButton testID="fn-newfolder" keys="⌘⇧N" label={pick("新建文件夹", "New folder")} onPress={openNewFolder} />
      <FnButton testID="fn-delete" keys="⌘⌫" label={pick("删除", "Delete")} onPress={openDelete} danger />
      <View style={{ flex: 1 }} />
      <Text style={{ fontSize: 10.5, color: t().text3 }}>
        {pick("Tab 切焦点栏 · 两栏顶部都可独立切换 Mac / 内置 / boox 与目录 Tab", "Tab switches pane · each pane switches Mac / Internal / storages and folder tabs independently")}
      </Text>
    </View>
  );
}

function QueuePanel() {
  return (
    <If when={s().queueOpen && s().transfers.length > 0}>
      <View testID="queue-panel" style={{ backgroundColor: t().surfaceDim, borderTopWidth: 1, borderTopColor: t().border, paddingLeft: 12, paddingRight: 12, paddingTop: 6, paddingBottom: 6, gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ fontSize: 11, color: t().text2 }}>{pick(`传输队列 · ${s().transfers.length} 项`, `Transfer queue · ${s().transfers.length} items`)}</Text>
          <View style={{ flex: 1 }} />
          <TextButton testID="queue-cancel-all" label={pick("全部取消", "Cancel all")} color={t().danger} onPress={cancelAllTransfers} />
          <TextButton testID="queue-collapse" label={pick("收起", "Collapse")} color={t().text2} onPress={toggleQueue} />
        </View>
        <Each of={s().transfers} key={(rec) => rec.id}>
          {(rec) => {
            const p = rec().progress;
            const ratio = p && p.grand_total_bytes > 0 ? Math.min(1, p.total_bytes / p.grand_total_bytes) : 0;
            return (
              <View style={{ height: 24, flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={{ width: 150, fontSize: 11, color: t().text2 }}>{clipText(rec().label, 16)}</Text>
                <Text style={{ flex: 1, fontSize: 11.5, color: t().text }}>{clipText(p ? p.file_name : "", 26)}</Text>
                <View style={{ width: 120, height: 4, borderRadius: 2, backgroundColor: t().border }}>
                  <View style={{ width: `${Math.round(ratio * 100)}%`, height: 4, borderRadius: 2, backgroundColor: t().accent }} />
                </View>
                <Text style={{ width: 170, fontSize: 10.5, color: t().text3, fontFamily: MONO }}>
                  {p ? `${formatBytes(p.total_bytes)} / ${formatBytes(p.grand_total_bytes)} · ${formatBytes(p.bytes_per_second)}/s` : pick("准备中…", "Preparing…")}
                </Text>
                <TextButton testID={`queue-cancel-${rec().id}`} label={pick("取消", "Cancel")} color={t().danger} onPress={() => cancelTransfer(rec().id)} />
              </View>
            );
          }}
        </Each>
      </View>
    </If>
  );
}

function ConflictButton(props: { label: string; primary?: boolean; onPress: () => void; testID: string }) {
  return (
    <View
      testID={props.testID}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: props.primary ? undefined : t().elevHover }}
      style={{
        height: 22,
        paddingLeft: 9,
        paddingRight: 9,
        borderRadius: 4,
        justifyContent: "center",
        backgroundColor: props.primary ? t().accent : t().elev,
        borderWidth: props.primary ? 0 : 1,
        borderColor: t().warnBorder,
      }}
    >
      <Text
        style={{
          fontSize: 11.5,
          fontWeight: props.primary ? 600 : 400,
          color: props.primary ? t().accentFg : t().text,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

function ConflictStrip() {
  return (
    <If when={s().conflict !== null}>
      <View
        style={{
          height: 34,
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 12,
          paddingRight: 12,
          gap: 8,
          backgroundColor: t().warnBg,
          borderTopWidth: 1,
          borderTopColor: t().warnBorder,
        }}
      >
        <Text style={{ flex: 1, fontSize: 12, color: t().warnText }}>{conflictMessage()}</Text>
        <ConflictButton testID="conflict-keep-both" label={pick("保留两者", "Keep both")} primary onPress={() => answerConflict("keep_both")} />
        <ConflictButton testID="conflict-overwrite" label={pick("覆盖", "Overwrite")} onPress={() => answerConflict("overwrite")} />
        <ConflictButton testID="conflict-skip" label={pick("跳过", "Skip")} onPress={() => answerConflict("skip")} />
        <View
          onPress={() => setConflictApplyAll(!(s().conflict?.applyAll ?? false))}
          style={{ height: 22, flexDirection: "row", alignItems: "center", gap: 5 }}
        >
          <View
            style={{
              width: 13,
              height: 13,
              borderRadius: 3,
              borderWidth: 1,
              borderColor: t().warnBorder,
              backgroundColor: s().conflict?.applyAll ? t().accent : "transparent",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <If when={s().conflict?.applyAll === true}>
              <Text style={{ fontSize: 9, color: t().accentFg }}>✓</Text>
            </If>
          </View>
          <Text style={{ fontSize: 11, color: t().warnText }}>{pick("本次都这样", "Apply to all")}</Text>
        </View>
      </View>
    </If>
  );
}

function conflictMessage(): string {
  const conflict = s().conflict;
  if (!conflict) return "";
  return pick(`同名冲突：${clipText(conflict.item, 24)} 在目标目录已存在（${clipText(conflict.existing_name, 12)}）`, `Conflict: ${clipText(conflict.item, 24)} already exists in destination (${clipText(conflict.existing_name, 12)})`);
}

function TransferStrip() {
  return (
    <If when={s().transfers.length > 0}>
      <View
        style={{
          height: 32,
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 12,
          paddingRight: 12,
          gap: 8,
          backgroundColor: t().chrome,
          borderTopWidth: 1,
          borderTopColor: t().border,
        }}
      >
        <Text style={{ fontSize: 11, color: t().text2 }}>{pick(`传输 ${s().transfers.length}`, `Transfers ${s().transfers.length}`)}</Text>
        <View testID="queue-toggle" onPress={toggleQueue} hoverStyle={{ backgroundColor: t().elevHover }} style={{ paddingLeft: 4, paddingRight: 4, borderRadius: 4 }}>
          <Text style={{ fontSize: 11, color: t().accent }}>{s().queueOpen ? pick("队列 ▴", "Queue ▴") : pick("队列 ▾", "Queue ▾")}</Text>
        </View>
        <Text style={{ fontSize: 11.5, color: t().text }}>{transferName()}</Text>
        <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: t().border, overflow: "hidden" }}>
          <View
            style={{
              width: `${Math.round(transferRatio() * 100)}%`,
              height: 4,
              borderRadius: 2,
              backgroundColor: t().accent,
            }}
          />
        </View>
        <Text style={{ fontSize: 11, color: t().text2, fontFamily: MONO }}>{transferMeta()}</Text>
        <TextButton label={pick("取消", "Cancel")} color={t().danger} onPress={() => cancelTransfer(latestTransferId())} />
      </View>
    </If>
  );
}

function latestTransferId(): number {
  const list = s().transfers;
  return list.length > 0 ? list[list.length - 1].id : 0;
}

function transferName(): string {
  const list = s().transfers;
  if (list.length === 0) return "";
  const rec = list[list.length - 1];
  return clipText(rec.progress ? rec.progress.file_name : rec.label, 20);
}

function transferRatio(): number {
  const list = s().transfers;
  if (list.length === 0) return 0;
  const p = list[list.length - 1].progress;
  if (!p || p.grand_total_bytes <= 0) return 0;
  return Math.min(1, p.total_bytes / p.grand_total_bytes);
}

function transferMeta(): string {
  const list = s().transfers;
  if (list.length === 0) return "";
  const p = list[list.length - 1].progress;
  if (!p) return "…";
  return `${formatBytes(p.total_bytes)} / ${formatBytes(p.grand_total_bytes)} · ${formatBytes(p.bytes_per_second)}/s`;
}

function StatusBar() {
  return (
    <View
      style={{
        height: 24,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 12,
        paddingRight: 12,
        backgroundColor: t().tabbarBg,
        borderTopWidth: 1,
        borderTopColor: t().border,
      }}
    >
      <Text testID="status-left" style={{ flex: 1, fontSize: 10.5, color: s().sessionState === "ready" ? t().text2 : t().text3 }}>
        {statusLeftText()}
      </Text>
      <If when={selectedCount() > 0}>
        <Text testID="selection-info" style={{ fontSize: 10.5, color: t().text2, paddingRight: 12 }}>
          {pick(`已选 ${selectedCount()} 项`, `${selectedCount()} selected`)}
        </Text>
      </If>
      <Text testID="status-right" style={{ fontSize: 10.5, color: t().text3, fontFamily: MONO }}>
        {pick("⌘\\ 单/双栏 · Tab 切栏 · ⌘C 复制 · ⌘⌥V 移动 · ⌘K 速移", "⌘\\ single/dual · Tab pane · ⌘C copy · ⌘⌥V move · ⌘K quick move")}
      </Text>
    </View>
  );
}

function statusLeftText(): string {
  const st = s();
  if (st.sessionState === "disconnected") return pick(`已断开：${clipText(st.sessionReason || pick("设备已拔出", "Device unplugged"), 44)}`, `Disconnected: ${clipText(st.sessionReason || "Device unplugged", 44)}`);
  if (!st.device) return pick("等待 MTP 设备", "Waiting for MTP device");
  const caps = st.storages
    .map((item) => pick(`${storageLabel(item.description, false)} 余 ${formatBytes(item.free_bytes)} / ${formatBytes(item.total_bytes)}`, `${storageLabel(item.description, false)} ${formatBytes(item.free_bytes)} free / ${formatBytes(item.total_bytes)}`))
    .join(" · ");
  return `${st.device.model ?? pick("MTP 设备", "MTP device")}${caps ? ` · ${caps}` : ""}`;
}

function selectedCount(): number {
  const st = s();
  return st.panes[st.activePane].selected.length;
}

// ---------- 状态面板与内容区 ----------

function PrimaryButton(props: { label: string; onPress: () => void; testID?: string }) {
  return (
    <View
      testID={props.testID}
      onPress={props.onPress}
      style={{
        height: 28,
        paddingLeft: 12,
        paddingRight: 12,
        borderRadius: 6,
        backgroundColor: t().accent,
        justifyContent: "center",
      }}
    >
      <Text style={{ fontSize: 12, fontWeight: 600, color: t().accentFg }}>{props.label}</Text>
    </View>
  );
}

function GhostButton(props: { label: string; onPress: () => void; testID?: string }) {
  return (
    <View
      testID={props.testID}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: t().elevHover }}
      style={{
        height: 28,
        paddingLeft: 12,
        paddingRight: 12,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: t().border,
        backgroundColor: t().elev,
        justifyContent: "center",
      }}
    >
      <Text style={{ fontSize: 12, color: t().text }}>{props.label}</Text>
    </View>
  );
}

function StatePanel(props: { title: string; text: string; action?: string; onAction?: () => void; secondary?: string; onSecondary?: () => void }) {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: t().surface }}>
      <View style={{ width: 440, gap: 8 }}>
        <Text style={{ fontSize: 15, fontWeight: 600, color: t().text }}>{props.title}</Text>
        <Text style={{ fontSize: 12.5, color: t().text2, lineHeight: 19 }}>{props.text}</Text>
        <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
          <If when={props.action !== undefined}>
            <PrimaryButton testID="state-action" label={props.action ?? ""} onPress={props.onAction ?? (() => {})} />
          </If>
          <If when={props.secondary !== undefined}>
            <GhostButton testID="state-secondary" label={props.secondary ?? ""} onPress={props.onSecondary ?? (() => {})} />
          </If>
        </View>
      </View>
    </View>
  );
}

function connectPanel(): { title: string; text: string; action: string; onAction: () => void; secondary: string } {
  const st = s();
  const failure = st.connectError;
  const kind = failure ? failure.kind : null;
  const retry = () => void reconnect();
  if (kind && typeof kind === "object" && "OccupiedByApp" in kind) {
    const holder = kind.OccupiedByApp.holder;
    const who = holder && holder !== "未知" ? holder : pick("另一个程序", "another program");
    return {
      title: pick("设备被别的程序占用", "Device in use by another app"),
      text: pick(`${who} 正在使用这台设备的 MTP 接口。退出它以后点「重试连接」，正在进行的传输不会自动继续。`, `${who} is using this device's MTP interface. Quit it and click "Retry connection"; transfers in progress will not resume automatically.`),
      action: pick("重试连接", "Retry connection"),
      onAction: retry,
      secondary: pick("导出诊断", "Export diagnostics"),
    };
  }
  if (kind === "DaemonHoldsDevice") {
    return {
      title: pick("系统守护进程占着设备", "System daemon holds the device"),
      text: pick("macOS 的照相机守护进程 ptpcamerad 独占了这台设备的 MTP 接口。先退出「照片」等应用，或结束 ptpcamerad 后再点「重试连接」；驴马不会替你停用或修改系统进程。", "macOS's camera daemon ptpcamerad holds this device's MTP interface. Quit apps like Photos, or end ptpcamerad, then click \"Retry connection\"; lvma never disables or modifies system processes."),
      action: pick("重试连接", "Retry connection"),
      onAction: retry,
      secondary: pick("导出诊断", "Export diagnostics"),
    };
  }
  if (kind === "NotFileTransferMode") {
    return {
      title: pick("设备没在文件传输模式", "Device is not in file transfer mode"),
      text: pick("设备连着，但只提供充电或调试连接。请在设备下拉通知栏点 USB 选项，选择「文件传输」后点下面的按钮。", "The device is connected but only offers charging or debugging. Open the USB notification on the device, choose \"File transfer\", then click below."),
      action: pick("我已切换，重新检测", "I switched it, recheck"),
      onAction: retry,
      secondary: pick("导出诊断", "Export diagnostics"),
    };
  }
  if (kind === "DeviceAbsent") {
    return {
      title: pick("设备不在了", "Device not found"),
      text: pick("没找到这台设备。检查数据线或重新插入；插上后会自动重连。", "Device not found. Check the cable or plug it in again; it reconnects automatically."),
      action: pick("重新检测", "Rescan"),
      onAction: refreshDevices,
      secondary: pick("导出诊断", "Export diagnostics"),
    };
  }
  return {
    title: pick("连接中断", "Connection lost"),
    text: pick(`${st.sessionReason || failureTextOrEmpty(failure) || pick("设备断开了", "Device disconnected")}。设备重新插上后会自动重连；也可以在设备上确认「文件传输」已打开后点「重试连接」。`, `${st.sessionReason || failureTextOrEmpty(failure) || "Device disconnected"}. It reconnects automatically when plugged back in; or make sure "File transfer" is enabled on the device, then click "Retry connection".`),
    action: pick("重试连接", "Retry connection"),
    onAction: retry,
    secondary: pick("导出诊断", "Export diagnostics"),
  };
}

function failureTextOrEmpty(failure: Failure | null): string {
  return failure ? failureText(failure) : "";
}

function ContentArea() {
  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
      <If when={s().sessionState === "disconnected"}>
        <StatePanel
          title={connectPanel().title}
          text={connectPanel().text}
          action={connectPanel().action}
          onAction={connectPanel().onAction}
          secondary={connectPanel().secondary}
          onSecondary={() => void openDiagnose()}
        />
      </If>
      <If when={s().sessionState !== "disconnected" && s().device === null}>
        <StatePanel
          title={pick("等待 MTP 设备插入", "Waiting for an MTP device")}
          text={pick("用 USB 线连接手机或阅读器，并在设备下拉通知栏选择「文件传输」。驴马只动你要传的文件，不改系统设置。", "Connect a phone or e-reader over USB and choose \"File transfer\" in its notification. lvma only touches the files you transfer and never changes system settings.")}
          action={pick("重新检测", "Rescan")}
          onAction={refreshDevices}
        />
      </If>
      <If when={s().sessionState === "connecting"}>
        <StatePanel title={pick("正在连接…", "Connecting…")} text={pick("正在打开设备并读取存储列表。", "Opening the device and reading its storages.")} />
      </If>
      <If when={s().sessionState === "ready" && s().layout === "dual"}>
        <View style={{ flex: 1, flexDirection: "row", minHeight: 0 }}>
          <PaneView index={0} />
          <Bridge />
          <PaneView index={1} />
        </View>
      </If>
      <If when={s().sessionState === "ready" && s().layout === "single"}>
        <View style={{ flex: 1, flexDirection: "row", minHeight: 0 }}>
          <PaneView index={s().activePane} />
        </View>
      </If>
    </View>
  );
}

// ---------- 对话框 ----------

function DialogFrame(props: { title: string; children?: JSX.Element }) {
  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: "rgba(0,0,0,0.45)",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        style={{
          width: 440,
          maxHeight: 420,
          backgroundColor: t().elev,
          borderWidth: 1,
          borderColor: t().borderStrong,
          borderRadius: 10,
          padding: 16,
          gap: 10,
        }}
      >
        <Text style={{ fontSize: 14, fontWeight: 600, color: t().text }}>{props.title}</Text>
        {props.children}
      </View>
    </View>
  );
}

function inputStyle(): InputStyle {
  return {
    height: 28,
    fontSize: 12.5,
    color: t().text,
    backgroundColor: t().surfaceDim,
    borderWidth: 1,
    borderColor: t().borderStrong,
    borderRadius: 6,
    paddingLeft: 8,
    paddingRight: 8,
  };
}

function InputDialog(props: { title: string; value: string; onConfirm: () => void }) {
  keymap.bind("escape", () => closeDialog(), { when: "always" });
  return (
    <DialogFrame title={props.title}>
      <Input
        testID="dialog-input"
        autoFocus
        value={props.value}
        onChange={(e) => setDialogValue(e.value)}
        onSubmit={() => props.onConfirm()}
        style={inputStyle()}
      />
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <GhostButton testID="dialog-cancel" label={pick("取消", "Cancel")} onPress={closeDialog} />
        <PrimaryButton testID="dialog-confirm" label={pick("确定", "OK")} onPress={props.onConfirm} />
      </View>
    </DialogFrame>
  );
}

function DeleteDialog(props: { items: Item[] }) {
  return (
    <DialogFrame title={pick(`删除 ${props.items.length} 项`, `Delete ${props.items.length} items`)}>
      <Text style={{ fontSize: 12.5, color: t().text2, lineHeight: 19 }}>{deleteMessage(props.items)}</Text>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <GhostButton label={pick("取消", "Cancel")} onPress={closeDialog} />
        <View
          testID="dialog-delete-confirm"
          onPress={() => void confirmDelete()}
          style={{
            height: 28,
            paddingLeft: 12,
            paddingRight: 12,
            borderRadius: 6,
            backgroundColor: t().danger,
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: 600, color: "#ffffff" }}>{pick("删除", "Delete")}</Text>
        </View>
      </View>
    </DialogFrame>
  );
}

function deleteMessage(items: Item[]): string {
  const names = items.slice(0, 5).map((item) => item.name).join("、");
  const more = items.length > 5 ? pick(` 等 ${items.length} 项`, ` and ${items.length} more items`) : "";
  return pick(`将从设备删除：${clipText(names + more, 60)}。删除后无法恢复。`, `Will delete from device: ${clipText(names + more, 60)}. This cannot be undone.`);
}

function QuickMoveDialog() {
  keymap.bind("escape", () => closeDialog(), { when: "always" });
  keymap.bind("down", () => moveQuickIndex(1), { when: "always" });
  keymap.bind("up", () => moveQuickIndex(-1), { when: "always" });
  return (
    <DialogFrame title={pick("快速移动", "Quick move")}>
      <Input
        testID="dialog-input"
        autoFocus
        value={quickMoveQuery()}
        onChange={(e) => setDialogValue(e.value)}
        onSubmit={() => void confirmQuickMove()}
        placeholder={pick("筛选目标目录…", "Filter target folders…")}
        style={inputStyle()}
      />
      <If when={quickMoveLoading()}>
        <Text style={{ fontSize: 12, color: t().text3 }}>{pick("正在列目录…", "Listing folders…")}</Text>
      </If>
      <Scroll style={{ maxHeight: 220 }}>
        <Each of={quickMoveFiltered()} key="index">
          {(target, idx) => (
            <View
              onPress={() => void confirmQuickMove(target())}
              hoverStyle={{ backgroundColor: t().elevHover }}
              style={{
                height: 26,
                paddingLeft: 8,
                paddingRight: 8,
                borderRadius: 5,
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: quickMoveIndex() === idx() ? t().rowSel : "transparent",
              }}
            >
              <Text style={{ fontSize: 12, color: quickMoveIndex() === idx() ? t().text : t().text2 }}>
                {target().label}
              </Text>
            </View>
          )}
        </Each>
      </Scroll>
      <Text style={{ fontSize: 10.5, color: t().text3 }}>{pick("↑↓ 选择 · ⏎ 移动 · Esc 取消", "↑↓ select · ⏎ move · Esc cancel")}</Text>
    </DialogFrame>
  );
}

function quickMoveQuery(): string {
  const dialog = s().dialog;
  return dialog && dialog.kind === "quick-move" ? dialog.query : "";
}

function quickMoveIndex(): number {
  const dialog = s().dialog;
  return dialog && dialog.kind === "quick-move" ? dialog.index : 0;
}

function quickMoveLoading(): boolean {
  const dialog = s().dialog;
  return dialog !== null && dialog.kind === "quick-move" && dialog.loading;
}

function verdictText(info: Diagnostics | null): string {
  if (!info) return "";
  const v = info.verdict;
  if (typeof v === "object" && "OccupiedByApp" in v) return pick(`被 ${v.OccupiedByApp.holder} 占用`, `held by ${v.OccupiedByApp.holder}`);
  if (v === "Ready") return pick("可以连接", "Ready to connect");
  if (v === "NoDevice") return pick("没有设备", "No device");
  if (v === "NotFileTransferMode") return pick("设备没在文件传输模式", "Device is not in file transfer mode");
  if (v === "DaemonHoldsDevice") return pick("ptpcamerad 占着设备", "ptpcamerad holds the device");
  return String(v);
}

function DiagnoseDialog(props: { json: string; info: Diagnostics | null; loading: boolean; savedPath: string }) {
  return (
    <DialogFrame title={pick("诊断", "Diagnose")}>
      <If when={props.info !== null}>
        <View style={{ gap: 2 }}>
          <Text style={{ fontSize: 12, color: t().text }}>{pick(`结论：${verdictText(props.info)}`, `Verdict: ${verdictText(props.info)}`)}</Text>
          <Text style={{ fontSize: 11, color: t().text2, fontFamily: MONO }}>
            {pick(`设备 ${props.info?.devices.length ?? 0} 台 · 接口占用者 ${props.info?.mtp_interface_owner ?? pick("无", "none")} · 守护进程 ${props.info?.daemon.is_running ? pick("运行中", "running") : pick("未运行", "not running")}`, `Devices ${props.info?.devices.length ?? 0} · interface owner ${props.info?.mtp_interface_owner ?? "none"} · daemon ${props.info?.daemon.is_running ? "running" : "not running"}`)}
          </Text>
        </View>
      </If>
      <Scroll style={{ maxHeight: 240 }}>
        <Text testID="diagnose-json" style={{ fontSize: 10.5, color: t().text2, fontFamily: MONO, lineHeight: 15 }}>
          {props.loading ? pick("正在读取…", "Reading…") : props.json}
        </Text>
      </Scroll>
      <If when={props.savedPath !== ""}>
        <Text testID="diagnose-saved" style={{ fontSize: 11, color: t().ok }}>{pick(`已保存：${props.savedPath}`, `Saved: ${props.savedPath}`)}</Text>
      </If>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <GhostButton
          testID="diagnose-copy"
          label={pick("复制 JSON", "Copy JSON")}
          onPress={() => {
            void Clipboard.writeText(props.json).catch(() => {});
          }}
        />
        <GhostButton testID="diagnose-export" label={pick("导出到 Downloads", "Export to Downloads")} onPress={() => void exportDiagnostics()} />
        <PrimaryButton testID="diagnose-close" label={pick("关闭", "Close")} onPress={closeDialog} />
      </View>
    </DialogFrame>
  );
}

function Dialogs() {
  return (
    <If when={s().dialog !== null}>
      <If when={s().dialog?.kind === "new-folder"}>
        <InputDialog title={pick("新建文件夹", "New folder")} value={dialogValue()} onConfirm={() => void confirmNewFolder()} />
      </If>
      <If when={s().dialog?.kind === "rename"}>
        <InputDialog title={renameTitle()} value={dialogValue()} onConfirm={() => void confirmRename()} />
      </If>
      <If when={s().dialog?.kind === "delete"}>
        <DeleteDialog items={deleteItems()} />
      </If>
      <If when={s().dialog?.kind === "quick-move"}>
        <QuickMoveDialog />
      </If>
      <If when={s().dialog?.kind === "diagnose"}>
        <DiagnoseDialog
          json={diagnoseJson()}
          info={diagnoseInfo()}
          loading={diagnoseLoading()}
          savedPath={diagnoseSavedPath()}
        />
      </If>
    </If>
  );
}

function dialogValue(): string {
  const dialog = s().dialog;
  if (dialog && (dialog.kind === "new-folder" || dialog.kind === "rename")) return dialog.value;
  return "";
}

function renameTitle(): string {
  const dialog = s().dialog;
  return dialog && dialog.kind === "rename" ? pick(`重命名 ${clipText(dialog.oldName, 22)}`, `Rename ${clipText(dialog.oldName, 22)}`) : pick("重命名", "Rename");
}

function deleteItems(): Item[] {
  const dialog = s().dialog;
  return dialog && dialog.kind === "delete" ? dialog.items : [];
}

function diagnoseJson(): string {
  const dialog = s().dialog;
  return dialog && dialog.kind === "diagnose" ? dialog.json : "";
}

function diagnoseLoading(): boolean {
  const dialog = s().dialog;
  return dialog !== null && dialog.kind === "diagnose" && dialog.loading;
}

function diagnoseInfo(): Diagnostics | null {
  const dialog = s().dialog;
  return dialog !== null && dialog.kind === "diagnose" ? dialog.info : null;
}

function diagnoseSavedPath(): string {
  const dialog = s().dialog;
  return dialog !== null && dialog.kind === "diagnose" ? dialog.savedPath : "";
}

function Toast() {
  return (
    <If when={s().toast !== null}>
      <View style={{ position: "absolute", left: 0, right: 0, bottom: 64, alignItems: "center" }}>
        <View
          testID="toast"
          style={{
            height: 28,
            paddingLeft: 12,
            paddingRight: 12,
            borderRadius: 6,
            backgroundColor: t().elev,
            borderWidth: 1,
            borderColor: t().borderStrong,
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: 11.5, color: t().text }}>{s().toast ?? ""}</Text>
        </View>
      </View>
    </If>
  );
}

function DragOverlay() {
  return (
    <If when={s().dragOver}>
      <View
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: t().accentSoft,
          borderWidth: 2,
          borderColor: t().accent,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <View style={{ paddingLeft: 14, paddingRight: 14, paddingTop: 8, paddingBottom: 8, borderRadius: 8, backgroundColor: t().elev, borderWidth: 1, borderColor: t().accent }}>
          <Text style={{ fontSize: 12.5, color: t().text }}>{pick(`松手上传到 ${activeFolderLabel()}`, `Drop to upload to ${activeFolderLabel()}`)}</Text>
        </View>
      </View>
    </If>
  );
}

// ---------- 根 ----------

export function Root() {
  return (
    <View
      testID="root"
      ref={(r) => {
        rootRef.current = r;
        if (r) r.focus();
      }}
      focusable
      captureKeys="all"
      onKeyDown={handleKey}
      onDragEnter={(e) => {
        if (e.value == null) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.value == null) setDragOver(false);
      }}
      onFileDrop={(e) => {
        setDragOver(false);
        void dropLocalFiles(e.uris);
      }}
      style={{ flex: 1, backgroundColor: t().winBg, position: "relative" }}
    >
      <TopBar />
      <ContentArea />
      <If when={s().layout === "dual" && s().sessionState === "ready"}>
        <FnBar />
      </If>
      <QueuePanel />
      <ConflictStrip />
      <TransferStrip />
      <StatusBar />
      <Toast />
      <DragOverlay />
      <Dialogs />
    </View>
  );
}
