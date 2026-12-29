// 应用状态与动作：设备、两栏、选择、操作、事件泵、对话框。
import { signal, Storage } from "nsh";
import { api, errorText, parseFailure } from "./bridge";
import { loadThemePrefs } from "./theme";
import { loadLangPrefs, pick } from "./i18n";
import { baseName, failureText, formatDeviceTime, formatHostTime, storageLabel } from "./format";
import type {
  CopyReport,
  DeviceInfo,
  Diagnostics,
  DeviceKey,
  Entry,
  Event,
  Failure,
  HomeDir,
  ItemResult,
  MoveReport,
  ObjectRef,
  SessionInfo,
  StorageInfo,
  TransferOutcome,
  TransferProgress,
  TransferReport,
} from "./types";

export type SortKey = "name" | "size" | "date";

export interface Item {
  name: string;
  isFolder: boolean;
  size: number;
  modifiedLabel: string;
  modifiedMs: number;
  hidden: boolean;
  object?: ObjectRef;
  hostPath?: string;
}

export interface FolderRef {
  name: string;
  handle?: number;
  path?: string;
}

export interface DirTab {
  label: string;
  handle?: number;
  path?: string;
  count?: number;
}

export interface PaneState {
  kind: "host" | "device";
  volumeId: string;
  storageId: number;
  dirTabs: DirTab[];
  activeTab: number;
  stack: FolderRef[];
  items: Item[];
  selected: string[];
  cursor: number;
  sortKey: SortKey;
  sortAsc: boolean;
  filter: string;
  loading: boolean;
  error: string;
}

/** 窗口内拖拽的载荷：来源栏与拖动的名字（选区或单个）。 */
export interface DragPayload {
  paneIndex: 0 | 1;
  names: string[];
}

/** 拖拽落点：目标栏；handle 是设备目录（缺省为当前目录），path 是本机目录。 */
export interface DropTarget {
  paneIndex: 0 | 1;
  handle?: number;
  path?: string;
}

/** 当前悬停的落点键（row:/tab:/pane:），只用于高亮。 */
export const dropTarget = signal<string | null>(null);

export interface TransferRec {
  id: number;
  label: string;
  progress: TransferProgress | null;
  done: boolean;
  outcome?: TransferOutcome;
  summary: string;
}

export interface QuickTarget {
  label: string;
  storageId: number;
  handle: number;
}

export type Dialog =
  | { kind: "new-folder"; value: string }
  | { kind: "rename"; value: string; object: ObjectRef; oldName: string }
  | { kind: "delete"; items: Item[] }
  | { kind: "quick-move"; query: string; targets: QuickTarget[]; index: number; loading: boolean }
  | { kind: "diagnose"; json: string; info: Diagnostics | null; loading: boolean; savedPath: string };

export interface AppState {
  layout: "single" | "dual";
  activePane: 0 | 1;
  panes: [PaneState, PaneState];
  devices: DeviceInfo[];
  device: DeviceInfo | null;
  storages: StorageInfo[];
  sessionState: "none" | "connecting" | "ready" | "disconnected";
  sessionReason: string;
  connectError: Failure | null;
  hostDirs: HomeDir[];
  showHidden: boolean;
  queueOpen: boolean;
  dragOver: boolean;
  transfers: TransferRec[];
  conflict: { request_id: number; item: string; existing_name: string; applyAll: boolean } | null;
  dialog: Dialog | null;
  toast: string | null;
}

const TOAST_MS = 3200;
const RELOAD_DEBOUNCE_MS = 180;
const MAX_RECENT_TRANSFERS = 6;
const MAX_DIR_TABS = 5;
const MAX_NAME_UNITS = 26;

function emptyPane(kind: "host" | "device", volumeId: string, storageId = 0): PaneState {
  return {
    kind,
    volumeId,
    storageId,
    dirTabs: [],
    activeTab: -1,
    stack: [],
    items: [],
    selected: [],
    cursor: 0,
    sortKey: "name",
    sortAsc: true,
    filter: "",
    loading: false,
    error: "",
  };
}

export const S = signal<AppState>({
  layout: "dual",
  activePane: 1,
  panes: [emptyPane("host", "host"), emptyPane("device", "")],
  devices: [],
  device: null,
  storages: [],
  sessionState: "none",
  sessionReason: "",
  connectError: null,
  hostDirs: [],
  showHidden: false,
  queueOpen: false,
  dragOver: false,
  transfers: [],
  conflict: null,
  dialog: null,
  toast: null,
});

export const paneListRefs: [{ scrollToIndex: (o: { index: number }) => void } | null, { scrollToIndex: (o: { index: number }) => void } | null] = [null, null];
export const filterRef: { current: { focus: () => void } | null } = { current: null };
export const rootRef: { current: { focus: () => void } | null } = { current: null };

export function focusRoot() {
  const root = rootRef.current;
  if (root) root.focus();
}

function set(patch: Partial<AppState>) {
  S.set({ ...S(), ...patch });
}

function patchPane(index: 0 | 1, patch: Partial<PaneState>) {
  const s = S();
  const panes: [PaneState, PaneState] = [s.panes[0], s.panes[1]];
  panes[index] = { ...panes[index], ...patch };
  S.set({ ...s, panes });
}

function deviceKey(): DeviceKey | null {
  const d = S().device;
  return d ? d.key : null;
}

function sameKey(a: DeviceKey, b: DeviceKey): boolean {
  return a.location_id === b.location_id && a.serial === b.serial;
}

function currentHandle(pane: PaneState): number {
  const top = pane.stack[pane.stack.length - 1];
  return top?.handle ?? 0;
}

function currentPath(pane: PaneState): string {
  const top = pane.stack[pane.stack.length - 1];
  return top?.path ?? "";
}

function currentObject(pane: PaneState): ObjectRef {
  return { storage_id: pane.storageId, handle: currentHandle(pane) };
}

export function activeFolderLabel(): string {
  const st = S();
  const pane = st.panes[st.activePane];
  const stack = pane.stack;
  const name = stack.length > 0 ? stack[stack.length - 1].name : "";
  return `${volumeLabel(pane.volumeId)}${name ? ` / ${name}` : ""}`;
}

export function volumeLabel(volumeId: string): string {
  if (volumeId === "host") return pick("Mac 本地", "Mac");
  const id = Number(volumeId.slice(2));
  const storage = S().storages.find((s) => s.id === id);
  return storage ? storageLabel(storage.description, false) : pick("存储", "Storage");
}

export function visibleItems(pane: PaneState, showHidden: boolean): Item[] {
  const needle = pane.filter.trim().toLowerCase();
  const list = pane.items.filter(
    (item) => (showHidden || !item.hidden) && (needle === "" || item.name.toLowerCase().includes(needle)),
  );
  const dir = pane.sortAsc ? 1 : -1;
  return [...list].sort((a, b) => {
    if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
    let cmp = 0;
    if (pane.sortKey === "name") cmp = a.name.localeCompare(b.name, "zh-CN", { numeric: true });
    else if (pane.sortKey === "size") cmp = a.size - b.size;
    else cmp = a.modifiedMs - b.modifiedMs;
    return cmp * dir;
  });
}

export function selectedItems(): Item[] {
  const s = S();
  const pane = s.panes[s.activePane];
  const chosen = new Set(pane.selected);
  return visibleItems(pane, s.showHidden).filter((item) => chosen.has(item.name));
}

let toastSeq = 0;

function showToast(text: string) {
  const seq = ++toastSeq;
  set({ toast: text });
  setTimeout(() => {
    if (toastSeq === seq) set({ toast: null });
  }, TOAST_MS);
}

// ---------- 列目录 ----------

const loadSeq: [number, number] = [0, 0];

function toItem(entry: Entry): Item {
  const ts = entry.modified;
  return {
    name: entry.name,
    isFolder: entry.is_folder,
    size: entry.size,
    modifiedLabel: formatDeviceTime(ts),
    modifiedMs: ts ? Date.UTC(ts.year, ts.month - 1, ts.day, ts.hour, ts.minute, ts.second) : 0,
    hidden: entry.name.startsWith("."),
    object: entry.object,
  };
}

async function loadPane(index: 0 | 1) {
  const pane = S().panes[index];
  const seq = ++loadSeq[index];
  patchPane(index, { loading: true, error: "" });
  try {
    let items: Item[];
    if (pane.kind === "host") {
      const path = currentPath(pane);
      const list = await api.hostList(path);
      items = list.map((h) => ({
        name: h.name,
        isFolder: h.is_dir,
        size: h.size,
        modifiedLabel: formatHostTime(h.modified_ms),
        modifiedMs: h.modified_ms ?? 0,
        hidden: h.name.startsWith("."),
        hostPath: `${path === "/" ? "" : path}/${h.name}`,
      }));
    } else {
      const key = deviceKey();
      if (!key) {
        patchPane(index, { items: [], loading: false });
        return;
      }
      const list = await api.list(key, pane.storageId, currentHandle(pane), S().showHidden);
      items = list.map(toItem);
    }
    if (seq !== loadSeq[index]) return;
    const cur = S().panes[index];
    const names = new Set(items.map((item) => item.name));
    patchPane(index, {
      items,
      loading: false,
      selected: cur.selected.filter((name) => names.has(name)),
      cursor: 0,
    });
  } catch (e) {
    if (seq !== loadSeq[index]) return;
    const failure = parseFailure(e);
    let text = failure ? failureText(failure) : errorText(e);
    if (pane.kind === "host" && /Operation not permitted|Permission denied|errno 1\b/i.test(text)) {
      const path = currentPath(pane);
      text = pick(`没有权限读取「${baseName(path) || path}」。在「系统设置 › 隐私与安全性 › 完全磁盘访问权限」里允许骡子后重试，或切到别的本机目录。`, `Cannot read "${baseName(path) || path}" (permission denied). Allow mule in System Settings › Privacy & Security › Full Disk Access, or pick another folder.`);
    }
    patchPane(index, { items: [], loading: false, error: text });
  }
}

function clearDevicePanes(panes: [PaneState, PaneState]): [PaneState, PaneState] {
  const cleared = (pane: PaneState): PaneState =>
    pane.kind === "device" ? { ...pane, items: [], selected: [], cursor: 0, loading: false } : pane;
  return [cleared(panes[0]), cleared(panes[1])];
}

async function openHostPane(index: 0 | 1, path: string, name: string) {
  const dirs = S().hostDirs.map((d): DirTab => ({ label: d.name, path: d.path }));
  const tabIndex = S().hostDirs.findIndex((d) => d.path === path);
  patchPane(index, {
    kind: "host",
    volumeId: "host",
    storageId: 0,
    dirTabs: dirs,
    activeTab: tabIndex,
    stack: [{ name, path }],
    selected: [],
    cursor: 0,
    filter: "",
    items: [],
  });
  await loadPane(index);
}

async function openDeviceVolume(index: 0 | 1, storageId: number) {
  const key = deviceKey();
  const storage = S().storages.find((s) => s.id === storageId);
  const volumeId = `s:${storageId}`;
  patchPane(index, {
    kind: "device",
    volumeId,
    storageId,
    dirTabs: [],
    activeTab: -1,
    stack: [{ name: storage ? storageLabel(storage.description, false) : pick("存储", "Storage"), handle: 0 }],
    selected: [],
    cursor: 0,
    filter: "",
    items: [],
  });
  await loadPane(index);
  if (!key) return;
  try {
    const root = await api.list(key, storageId, 0, true);
    if (S().panes[index].volumeId !== volumeId) return;
    const folders = root
      .filter((e) => e.is_folder && !e.name.startsWith("."))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }))
      .slice(0, MAX_DIR_TABS);
    const tabs: DirTab[] = folders.map((f) => ({ label: f.name, handle: f.object.handle }));
    patchPane(index, { dirTabs: tabs });
    void fillTabCounts(index, volumeId, tabs);
  } catch {
    // 根目录列不出时，当前目录的列表会显示错误
  }
}

async function fillTabCounts(index: 0 | 1, volumeId: string, tabs: DirTab[]) {
  const key = deviceKey();
  if (!key) return;
  for (const tab of tabs) {
    if (tab.handle === undefined) continue;
    try {
      const children = await api.list(key, S().panes[index].storageId, tab.handle, false);
      const cur = S().panes[index];
      if (cur.volumeId !== volumeId) return;
      patchPane(index, {
        dirTabs: cur.dirTabs.map((t) => (t.handle === tab.handle ? { ...t, count: children.length } : t)),
      });
    } catch {
      // 计数失败不影响浏览
    }
  }
}

export async function openDirTab(index: 0 | 1, tabIndex: number) {
  focusRoot();
  const pane = S().panes[index];
  const tab = pane.dirTabs[tabIndex];
  if (!tab) return;
  if (pane.kind === "host") {
    await openHostPane(index, tab.path ?? "", tab.label);
    return;
  }
  const root = pane.stack[0] ?? { name: volumeLabel(pane.volumeId), handle: 0 };
  patchPane(index, {
    activeTab: tabIndex,
    stack: [root, { name: tab.label, handle: tab.handle }],
    selected: [],
    cursor: 0,
    items: [],
  });
  await loadPane(index);
}

export async function openFolderItem(index: 0 | 1, item: Item) {
  if (!item.isFolder) return;
  focusRoot();
  const pane = S().panes[index];
  if (pane.kind === "host") {
    patchPane(index, {
      stack: [...pane.stack, { name: item.name, path: item.hostPath }],
      activeTab: -1,
      selected: [],
      cursor: 0,
      items: [],
    });
  } else {
    patchPane(index, {
      stack: [...pane.stack, { name: item.name, handle: item.object?.handle ?? 0 }],
      activeTab: -1,
      selected: [],
      cursor: 0,
      items: [],
    });
  }
  await loadPane(index);
}

export async function goUp(index: 0 | 1) {
  focusRoot();
  const pane = S().panes[index];
  if (pane.stack.length <= 1) return;
  const stack = pane.stack.slice(0, -1);
  let activeTab = -1;
  if (stack.length === 2) {
    const top = stack[1];
    activeTab = pane.dirTabs.findIndex((t) => t.handle === top.handle && t.handle !== undefined);
  }
  patchPane(index, { stack, activeTab, selected: [], cursor: 0, items: [] });
  await loadPane(index);
}

export async function switchVolume(index: 0 | 1, volumeId: string) {
  if (S().panes[index].volumeId === volumeId) return;
  focusRoot();
  set({ activePane: index });
  if (volumeId === "host") {
    const first = S().hostDirs[0];
    if (first) await openHostPane(index, first.path, first.name);
    return;
  }
  await openDeviceVolume(index, Number(volumeId.slice(2)));
}

// ---------- 选择与排序 ----------

const anchors: [number, number] = [0, 0];

function scrollPaneTo(index: 0 | 1, row: number) {
  paneListRefs[index]?.scrollToIndex({ index: row });
}

export function selectRow(index: 0 | 1, row: number, mods: { platform: boolean; control: boolean; shift: boolean }, clickCount: number) {
  focusRoot();
  const s = S();
  const pane = s.panes[index];
  const items = visibleItems(pane, s.showHidden);
  const item = items[row];
  if (!item) return;
  if (s.activePane !== index) set({ activePane: index });
  if (clickCount >= 2) {
    if (item.isFolder) {
      void openFolderItem(index, item);
    } else {
      if (s.activePane !== index) set({ activePane: index });
      patchPane(index, { selected: [item.name], cursor: row });
      anchors[index] = row;
    }
    return;
  }
  const cmd = mods.platform || mods.control;
  if (mods.shift) {
    const a = Math.min(anchors[index], row);
    const b = Math.max(anchors[index], row);
    patchPane(index, { cursor: row, selected: items.slice(a, b + 1).map((i) => i.name) });
    return;
  }
  if (cmd) {
    const has = pane.selected.includes(item.name);
    const next = has ? pane.selected.filter((n) => n !== item.name) : [...pane.selected, item.name];
    patchPane(index, { cursor: row, selected: next });
    anchors[index] = row;
    return;
  }
  patchPane(index, { cursor: row, selected: [item.name] });
  anchors[index] = row;
}

export function moveCursor(delta: number, extend: boolean) {
  const s = S();
  const index = s.activePane;
  const pane = s.panes[index];
  const items = visibleItems(pane, s.showHidden);
  if (items.length === 0) return;
  const cur = Math.min(Math.max(pane.cursor, 0), items.length - 1);
  const next = Math.min(items.length - 1, Math.max(0, cur + delta));
  if (extend) {
    const a = Math.min(anchors[index], next);
    const b = Math.max(anchors[index], next);
    patchPane(index, { cursor: next, selected: items.slice(a, b + 1).map((i) => i.name) });
  } else {
    patchPane(index, { cursor: next, selected: [items[next].name] });
    anchors[index] = next;
  }
  scrollPaneTo(index, next);
}

const SHOW_HIDDEN_KEY = "mule.showHidden";
const SORT_PREF_KEY = "mule.sort";

export function toggleSort(index: 0 | 1, key: SortKey) {
  focusRoot();
  const pane = S().panes[index];
  const asc = pane.sortKey === key ? !pane.sortAsc : key === "name";
  patchPane(index, pane.sortKey === key ? { sortAsc: asc } : { sortKey: key, sortAsc: asc });
  void Storage.setItem(SORT_PREF_KEY, JSON.stringify({ key, asc })).catch(() => {});
}

export function setFilter(index: 0 | 1, value: string) {
  patchPane(index, { filter: value, cursor: 0 });
}

export function toggleHidden() {
  focusRoot();
  const next = !S().showHidden;
  set({ showHidden: next });
  void Storage.setItem(SHOW_HIDDEN_KEY, next ? "1" : "0").catch(() => {});
  void reloadDevicePanes();
}

export function toggleLayout() {
  focusRoot();
  const next = S().layout === "dual" ? "single" : "dual";
  set({ layout: next });
  if (next === "dual") {
    const s = S();
    if (s.panes[0].stack.length === 0 && s.hostDirs.length > 0) {
      void openHostPane(0, s.hostDirs[0].path, s.hostDirs[0].name);
    }
    if (s.panes[1].stack.length === 0 && s.device && s.storages.length > 0) {
      void openDeviceVolume(1, defaultStorageId());
    }
  }
}

export function selectPane(index: 0 | 1) {
  if (S().activePane !== index) set({ activePane: index });
  focusRoot();
}

export function switchActivePane() {
  if (S().layout !== "dual") return;
  set({ activePane: S().activePane === 0 ? 1 : 0 });
}

// ---------- 设备与会话 ----------

const EXTERNAL_CARD_LABEL = "boox";

function defaultStorageId(): number {
  const storages = S().storages;
  const card = storages.find((s) => s.description.toLowerCase().includes(EXTERNAL_CARD_LABEL));
  return (card ?? storages[storages.length - 1]).id;
}

async function setupDevicePane() {
  if (S().storages.length === 0) return;
  await openDeviceVolume(1, defaultStorageId());
}

async function connectDevice(device: DeviceInfo) {
  set({ device, sessionState: "connecting", sessionReason: "", connectError: null });
  try {
    const info: SessionInfo = await api.connect(device.key);
    set({ storages: info.storages, sessionState: "ready", sessionReason: "", connectError: null });
    await setupDevicePane();
  } catch (e) {
    const failure = parseFailure(e);
    set({
      sessionState: "disconnected",
      sessionReason: failure ? failureText(failure) : errorText(e),
      connectError: failure,
    });
  }
}

async function refreshStorages() {
  const key = deviceKey();
  if (!key || S().sessionState !== "ready") return;
  try {
    const storages = await api.storages(key);
    set({ storages });
  } catch {
    // 状态事件会负责断开提示
  }
}

let reloadTimer: number | null = null;

function scheduleReloadDevicePanes() {
  if (reloadTimer !== null) return;
  reloadTimer = setTimeout(() => {
    reloadTimer = null;
    void reloadDevicePanes();
  }, RELOAD_DEBOUNCE_MS);
}

async function reloadDevicePanes() {
  const s = S();
  const tasks: Promise<void>[] = [];
  for (const index of [0, 1] as const) {
    if (s.panes[index].kind === "device" && s.panes[index].stack.length > 0) {
      tasks.push(loadPane(index));
      if (s.panes[index].stack.length === 1) tasks.push(refreshDirTabs(index));
    }
  }
  await Promise.all(tasks);
}

/** 根目录变化后重建目录 Tab（新建/删除/移动都会走这里）。 */
async function refreshDirTabs(index: 0 | 1): Promise<void> {
  const key = deviceKey();
  if (!key) return;
  const pane = S().panes[index];
  if (pane.kind !== "device" || pane.stack.length !== 1) return;
  const volumeId = pane.volumeId;
  const storageId = pane.storageId;
  try {
    const root = await api.list(key, storageId, 0, true);
    const cur = S().panes[index];
    if (cur.volumeId !== volumeId || cur.stack.length !== 1) return;
    const folders = root
      .filter((e) => e.is_folder && !e.name.startsWith("."))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }))
      .slice(0, MAX_DIR_TABS);
    const tabs: DirTab[] = folders.map((f) => ({ label: f.name, handle: f.object.handle }));
    patchPane(index, { dirTabs: tabs, activeTab: -1 });
    void fillTabCounts(index, volumeId, tabs);
  } catch {
    // 根目录列不出时保留现有 Tab
  }
}

// ---------- 操作 ----------

function summarizeReport(items: { name: string; outcome: string }[]): string {
  const moved = items.filter((i) => i.outcome !== "Skipped" && !i.outcome.startsWith("Failed")).length;
  const skipped = items.filter((i) => i.outcome === "Skipped").length;
  const failed = items.length - moved - skipped;
  const parts = [pick(`完成 ${moved} 项`, `${moved} done`)];
  if (skipped > 0) parts.push(pick(`跳过 ${skipped} 项`, `${skipped} skipped`));
  if (failed > 0) parts.push(pick(`失败 ${failed} 项`, `${failed} failed`));
  return parts.join("，");
}

function outcomeKind(outcome: unknown): { kind: "ok" | "skip" | "fail"; text: string } {
  if (outcome === "Skipped") return { kind: "skip", text: "Skipped" };
  if (typeof outcome === "string" && outcome.startsWith("Failed")) return { kind: "fail", text: outcome };
  if (outcome && typeof outcome === "object") {
    if ("Failed" in outcome) return { kind: "fail", text: "Failed" };
    if ("Moved" in outcome || "Copied" in outcome) return { kind: "ok", text: "Done" };
  }
  return { kind: "ok", text: String(outcome) };
}

function summarizeCopy(report: CopyReport): string {
  const flat = report.items.map((item) => ({ name: item.name, outcome: outcomeKind(item.outcome).text }));
  return pick(`复制：${summarizeReport(flat)}`, `Copy: ${summarizeReport(flat)}`);
}

function summarizeMove(report: MoveReport): string {
  const flat = report.items.map((item) => ({ name: item.name, outcome: outcomeKind(item.outcome).text }));
  return pick(`移动：${summarizeReport(flat)}`, `Move: ${summarizeReport(flat)}`);
}

// 小文件可能在 api.upload/download 返回 id 之前就传完；先到的完成报告暂存在这里，注册时再补提示。
const orphanReports = new Map<number, TransferReport>();

function registerTransfer(id: number, label: string) {
  const orphan = orphanReports.get(id);
  if (orphan) {
    orphanReports.delete(id);
    applyFinished(orphan, label);
    return;
  }
  const rec: TransferRec = { id, label, progress: null, done: false, summary: "" };
  set({ transfers: [...S().transfers, rec].slice(-MAX_RECENT_TRANSFERS) });
}

export async function copyToOther() {
  focusRoot();
  const s = S();
  const from = s.activePane;
  const to: 0 | 1 = from === 0 ? 1 : 0;
  const src = s.panes[from];
  const dst = s.panes[to];
  const items = selectedItems();
  if (items.length === 0) {
    showToast(pick("先选中要复制的条目", "Select items to copy first"));
    return;
  }
  if (s.layout === "single") {
    showToast(pick("双栏下才能复制到对面（⌘\\ 切换）", "Copy across needs dual pane (⌘\\ toggles)"));
    return;
  }
  const key = deviceKey();
  try {
    if (src.kind === "host" && dst.kind === "device") {
      if (!key) return;
      const paths = items.map((i) => i.hostPath ?? "");
      const id = await api.upload(key, paths, currentObject(dst), "ask");
      registerTransfer(id, pick(`上传 ${items.length} 项到 ${volumeLabel(dst.volumeId)}`, `Upload ${items.length} items to ${volumeLabel(dst.volumeId)}`));
    } else if (src.kind === "device" && dst.kind === "host") {
      if (!key) return;
      const objects = items.map((i) => i.object!);
      const id = await api.download(key, objects, currentPath(dst), "ask");
      registerTransfer(id, pick(`下载 ${items.length} 项到 ${baseName(currentPath(dst)) || pick("本机", "Mac")}`, `Download ${items.length} items to ${baseName(currentPath(dst)) || "Mac"}`));
    } else if (src.kind === "device" && dst.kind === "device") {
      if (!key) return;
      const objects = items.map((i) => i.object!);
      const report = await api.copy(key, objects, currentObject(dst), "ask");
      showToast(summarizeCopy(report));
      scheduleReloadDevicePanes();
    } else {
      showToast(pick("本机栏之间请用 Finder 复制", "Use Finder to copy between Mac folders"));
    }
  } catch (e) {
    showToast(errorText(e));
  }
}

export async function moveToOther() {
  focusRoot();
  const s = S();
  const from = s.activePane;
  const to: 0 | 1 = from === 0 ? 1 : 0;
  const src = s.panes[from];
  const dst = s.panes[to];
  const items = selectedItems();
  if (items.length === 0) {
    showToast(pick("先选中要移动的条目", "Select items to move first"));
    return;
  }
  if (s.layout === "single") {
    showToast(pick("双栏下才能移动到对面（⌘\\ 切换）", "Move across needs dual pane (⌘\\ toggles)"));
    return;
  }
  if (src.kind === "host") {
    showToast(pick("本机文件到设备是复制（上传）；移动只在设备内进行", "Mac to device is a copy (upload); move works inside the device only"));
    return;
  }
  if (dst.kind !== "device") {
    showToast(pick("移动到本机请先用 ⌘C 下载，再在设备上删除", "To move to Mac, download with ⌘C first, then delete on the device"));
    return;
  }
  const key = deviceKey();
  if (!key) return;
  try {
    const objects = items.map((i) => i.object!);
    const report = await api.move(key, objects, currentObject(dst), "ask");
    showToast(summarizeMove(report));
    scheduleReloadDevicePanes();
  } catch (e) {
    showToast(errorText(e));
  }
}

export function cancelTransfer(id: number) {
  void api.cancel(id).catch((e) => showToast(errorText(e)));
}

// ---------- 对话框 ----------

export function openDialog(dialog: Dialog) {
  set({ dialog });
}

export function closeDialog() {
  set({ dialog: null });
  setTimeout(focusRoot, 0);
}

export function setDialogValue(value: string) {
  const dialog = S().dialog;
  if (!dialog) return;
  if (dialog.kind === "new-folder" || dialog.kind === "rename") set({ dialog: { ...dialog, value } });
  else if (dialog.kind === "quick-move") set({ dialog: { ...dialog, query: value, index: 0 } });
}

export async function copyFromPane(from: 0 | 1) {
  if (S().activePane !== from) set({ activePane: from });
  await copyToOther();
}

export function openNewFolder() {
  const s = S();
  const pane = s.panes[s.activePane];
  if (pane.kind !== "device") {
    showToast(pick("本机栏请用 Finder 新建文件夹", "Create folders on Mac in Finder"));
    return;
  }
  if (!deviceKey()) {
    showToast(pick("设备未连接", "Device not connected"));
    return;
  }
  set({ dialog: { kind: "new-folder", value: pick("新建文件夹", "New folder") } });
}

export async function confirmNewFolder() {
  const dialog = S().dialog;
  if (!dialog || dialog.kind !== "new-folder") return;
  const name = dialog.value.trim();
  set({ dialog: null });
  setTimeout(focusRoot, 0);
  const s = S();
  const pane = s.panes[s.activePane];
  const key = deviceKey();
  if (!key || pane.kind !== "device") return;
  try {
    await api.createFolder(key, currentObject(pane), name);
    showToast(pick(`已新建文件夹 ${name}`, `Created folder ${name}`));
    scheduleReloadDevicePanes();
  } catch (e) {
    const failure = parseFailure(e);
    showToast(failure ? failureText(failure) : errorText(e));
  }
}

export function openRename() {
  const s = S();
  const pane = s.panes[s.activePane];
  if (pane.kind !== "device") {
    showToast(pick("本机栏请在 Finder 里重命名", "Rename Mac items in Finder"));
    return;
  }
  const items = selectedItems();
  if (items.length !== 1) {
    showToast(pick("重命名要正好选中一项", "Select exactly one item to rename"));
    return;
  }
  const item = items[0];
  if (!item.object) return;
  set({ dialog: { kind: "rename", value: item.name, object: item.object, oldName: item.name } });
}

export async function confirmRename() {
  const dialog = S().dialog;
  if (!dialog || dialog.kind !== "rename") return;
  const name = dialog.value.trim();
  set({ dialog: null });
  setTimeout(focusRoot, 0);
  const key = deviceKey();
  if (!key) return;
  try {
    await api.rename(key, dialog.object, name);
    showToast(pick(`已重命名为 ${name}`, `Renamed to ${name}`));
    scheduleReloadDevicePanes();
  } catch (e) {
    const failure = parseFailure(e);
    showToast(failure ? failureText(failure) : errorText(e));
  }
}

export function openDelete() {
  const s = S();
  const pane = s.panes[s.activePane];
  if (pane.kind !== "device") {
    showToast(pick("本机栏请在 Finder 里删除", "Delete Mac items in Finder"));
    return;
  }
  const items = selectedItems();
  if (items.length === 0) {
    showToast(pick("先选中要删除的条目", "Select items to delete first"));
    return;
  }
  set({ dialog: { kind: "delete", items } });
}

export async function confirmDelete() {
  const dialog = S().dialog;
  if (!dialog || dialog.kind !== "delete") return;
  set({ dialog: null });
  setTimeout(focusRoot, 0);
  const key = deviceKey();
  if (!key) return;
  try {
    const report = await api.remove(key, dialog.items.map((i) => i.object!));
    const failed = report.failure ? pick(`；失败：${failureText(report.failure)}`, `; failed: ${failureText(report.failure)}`) : "";
    showToast(pick(`已删除 ${report.deleted.length} 项${failed}`, `Deleted ${report.deleted.length} items${failed}`));
    scheduleReloadDevicePanes();
  } catch (e) {
    showToast(errorText(e));
  }
}

export async function openQuickMove() {
  const s = S();
  const pane = s.panes[s.activePane];
  if (pane.kind !== "device") {
    showToast(pick("快速移动只在设备内进行", "Quick move works inside the device only"));
    return;
  }
  if (selectedItems().length === 0) {
    showToast(pick("先选中要移动的条目", "Select items to move first"));
    return;
  }
  const key = deviceKey();
  if (!key) return;
  const current = currentObject(pane);
  set({ dialog: { kind: "quick-move", query: "", targets: [], index: 0, loading: true } });
  const targets: QuickTarget[] = [];
  for (const storage of S().storages) {
    const label = storageLabel(storage.description, false);
    const isCurrentStorage = storage.id === current.storage_id;
    // 当前目录本身不能作为移动目标；当前目录为存储根时排除该根目录条目。
    if (!(isCurrentStorage && current.handle === 0)) {
      targets.push({ label: pick(`${label} / 根目录`, `${label} / Root`), storageId: storage.id, handle: 0 });
    }
    try {
      const root = await api.list(key, storage.id, 0, false);
      for (const entry of root.filter((e) => e.is_folder)) {
        if (isCurrentStorage && entry.object.handle === current.handle) continue;
        targets.push({ label: `${label} / ${entry.name}`, storageId: storage.id, handle: entry.object.handle });
      }
    } catch {
      // 该存储的目录列不出时只保留（未被排除的）根目录
    }
  }
  const dialog = S().dialog;
  if (dialog && dialog.kind === "quick-move") {
    set({ dialog: { ...dialog, targets, loading: false, index: 0 } });
  }
}

export function quickMoveFiltered(): QuickTarget[] {
  const dialog = S().dialog;
  if (!dialog || dialog.kind !== "quick-move") return [];
  const q = dialog.query.trim().toLowerCase();
  return dialog.targets.filter((t) => q === "" || t.label.toLowerCase().includes(q));
}

export function setQuickMoveQuery(value: string) {
  const dialog = S().dialog;
  if (dialog && dialog.kind === "quick-move") set({ dialog: { ...dialog, query: value, index: 0 } });
}

export function moveQuickIndex(delta: number) {
  const dialog = S().dialog;
  if (!dialog || dialog.kind !== "quick-move") return;
  const count = Math.max(1, quickMoveFiltered().length);
  set({ dialog: { ...dialog, index: Math.min(count - 1, Math.max(0, dialog.index + delta)) } });
}

export async function confirmQuickMove(target?: QuickTarget) {
  const dialog = S().dialog;
  if (!dialog || dialog.kind !== "quick-move") return;
  const chosen = target ?? quickMoveFiltered()[dialog.index];
  if (!chosen) return;
  const pane = S().panes[S().activePane];
  const items = selectedItems();
  const source = currentObject(pane);
  // 目标是源所在文件夹（同目录）：拒绝。
  if (chosen.storageId === source.storage_id && chosen.handle === source.handle) {
    showToast(pick("目标就是当前目录", "Already in that folder"));
    return;
  }
  // 目标只来自存储根与根目录的直接子目录，除选中文件夹自身外不可能是其子孙目录；
  // 这里拦截把文件夹移进它自己的操作。
  const intoSelf = items.some(
    (item) => item.isFolder && item.object !== undefined && item.object.storage_id === chosen.storageId && item.object.handle === chosen.handle,
  );
  if (intoSelf) {
    showToast(pick("不能把文件夹移到它自己里面", "Cannot move a folder into itself"));
    return;
  }
  set({ dialog: null });
  setTimeout(focusRoot, 0);
  const key = deviceKey();
  if (!key) return;
  try {
    const report = await api.move(
      key,
      items.map((i) => i.object!),
      { storage_id: chosen.storageId, handle: chosen.handle },
      "ask",
    );
    showToast(summarizeMove(report));
    scheduleReloadDevicePanes();
  } catch (e) {
    showToast(errorText(e));
  }
}

export async function openDiagnose() {
  set({ dialog: { kind: "diagnose", json: "", info: null, loading: true, savedPath: "" } });
  try {
    const json = await api.diagnose();
    let info: Diagnostics | null = null;
    try {
      info = JSON.parse(json) as Diagnostics;
    } catch {
      info = null;
    }
    const dialog = S().dialog;
    if (dialog && dialog.kind === "diagnose") {
      set({ dialog: { ...dialog, json, info, loading: false } });
    }
  } catch (e) {
    const dialog = S().dialog;
    if (dialog && dialog.kind === "diagnose") {
      set({ dialog: { ...dialog, json: pick(`诊断失败：${errorText(e)}`, `Diagnose failed: ${errorText(e)}`), loading: false } });
    }
  }
}

export async function exportDiagnostics() {
  const dialog = S().dialog;
  if (!dialog || dialog.kind !== "diagnose" || dialog.json === "") return;
  try {
    const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const path = await api.saveText(`mule-diagnostics-${stamp}.json`, dialog.json);
    const current = S().dialog;
    if (current && current.kind === "diagnose") {
      set({ dialog: { ...current, savedPath: path } });
      showToast(pick(`诊断已保存到 ${path}`, `Diagnostics saved to ${path}`));
    }
  } catch (e) {
    showToast(errorText(e));
  }
}

export function toggleQueue() {
  set({ queueOpen: !S().queueOpen });
}

export function cancelAllTransfers() {
  const ids = S().transfers.map((t) => t.id);
  if (S().conflict !== null) set({ conflict: null });
  for (const id of ids) cancelTransfer(id);
}

export function setDragOver(value: boolean) {
  if (S().dragOver !== value) set({ dragOver: value });
}

/** Finder 拖入：把 file: URI 转成路径，上传到活动栏（必须是设备栏）当前目录。 */
export async function dropLocalFiles(uris: string[]) {
  set({ dragOver: false });
  const s = S();
  const pane = s.panes[s.activePane];
  if (pane.kind !== "device") {
    showToast(pick("请先点一下设备栏，再往窗口里拖文件", "Click the device pane first, then drop files into the window"));
    return;
  }
  const key = deviceKey();
  if (!key || s.sessionState !== "ready") {
    showToast(pick("设备未连接", "Device not connected"));
    return;
  }
  const paths: string[] = [];
  for (const uri of uris) {
    try {
      const url = new URL(uri);
      if (url.protocol !== "file:") continue;
      paths.push(decodeURIComponent(url.pathname));
    } catch {
      // 不是 URL 的条目跳过
    }
  }
  if (paths.length === 0) {
    showToast(pick("只支持拖入本机文件", "Only local files can be dropped"));
    return;
  }
  try {
    const id = await api.upload(key, paths, currentObject(pane), "ask");
    registerTransfer(id, pick(`拖入 ${paths.length} 项到 ${volumeLabel(pane.volumeId)}`, `Upload ${paths.length} dropped items to ${volumeLabel(pane.volumeId)}`));
  } catch (e) {
    showToast(errorText(e));
  }
}

export function setDropTarget(key: string | null): void {
  if (dropTarget() !== key) dropTarget.set(key);
}

export function clearDropTarget(key: string): void {
  if (dropTarget() === key) dropTarget.set(null);
}

/** 拖动某一行时带的载荷：这一行在选区里就整选区一起拖，否则只拖它自己。 */
export function dragPayloadFor(paneIndex: 0 | 1, name: string): DragPayload {
  const pane = S().panes[paneIndex];
  return { paneIndex, names: pane.selected.includes(name) ? pane.selected : [name] };
}

function dragPayload(value: unknown): DragPayload | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { paneIndex?: unknown; names?: unknown };
  if ((raw.paneIndex !== 0 && raw.paneIndex !== 1) || !Array.isArray(raw.names)) return null;
  const names = raw.names.filter((n): n is string => typeof n === "string");
  return names.length > 0 ? { paneIndex: raw.paneIndex, names } : null;
}

async function reloadAllPanes() {
  const tasks: Promise<void>[] = [];
  for (const index of [0, 1] as const) {
    const pane = S().panes[index];
    if (pane.stack.length > 0) tasks.push(loadPane(index));
  }
  await Promise.all(tasks);
}

/** 顶栏刷新：重新列当前聚焦栏所在目录；设备栏同时在根目录时重建目录 Tab 并刷新容量。 */
export async function refreshActivePane(): Promise<void> {
  const index = S().activePane;
  const pane = S().panes[index];
  if (pane.stack.length === 0) return;
  if (pane.kind === "device") await refreshStorages();
  await loadPane(index);
  if (pane.kind === "device" && S().panes[index].stack.length === 1) {
    await refreshDirTabs(index);
  }
}

/** 窗口内拖放：Mac→设备上传、设备→Mac 下载、设备→设备（含同栏）移动到目标目录。 */
export async function dropItems(value: unknown, target: DropTarget) {
  setDropTarget(null);
  focusRoot();
  const payload = dragPayload(value);
  if (!payload) return;
  const s = S();
  const src = s.panes[payload.paneIndex];
  const dst = s.panes[target.paneIndex];
  const items = src.items.filter((item) => payload.names.includes(item.name));
  if (items.length === 0) return;
  if (src.kind === "host" && dst.kind === "host") {
    showToast(pick("本机栏之间请用 Finder 复制", "Use Finder to copy between Mac folders"));
    return;
  }
  const key = deviceKey();
  if (!key || s.sessionState !== "ready") {
    showToast(pick("设备未连接", "Device not connected"));
    return;
  }
  if (src.kind === "host") {
    const dest = { storage_id: dst.storageId, handle: target.handle ?? currentHandle(dst) };
    try {
      const paths = items.map((item) => item.hostPath!);
      const id = await api.upload(key, paths, dest, "ask");
      registerTransfer(id, pick(`拖入 ${paths.length} 项到 ${volumeLabel(dst.volumeId)}`, `Upload ${paths.length} dropped items to ${volumeLabel(dst.volumeId)}`));
    } catch (e) {
      showToast(errorText(e));
    }
    return;
  }
  if (dst.kind === "host") {
    const outDir = target.path ?? currentPath(dst);
    try {
      const objects = items.map((item) => item.object!);
      const id = await api.download(key, objects, outDir, "ask");
      registerTransfer(id, pick(`下载 ${items.length} 项到 ${baseName(outDir) || pick("本机", "Mac")}`, `Download ${items.length} items to ${baseName(outDir) || "Mac"}`));
    } catch (e) {
      showToast(errorText(e));
    }
    return;
  }
  const dest = { storage_id: dst.storageId, handle: target.handle ?? currentHandle(dst) };
  // 拖到同一存储的当前所在目录本身：什么也不做
  if (src.storageId === dst.storageId && dest.handle === currentHandle(src)) return;
  // 不能把一个文件夹移进它自己
  const objects = items.filter((item) => item.object && item.object.handle !== dest.handle).map((item) => item.object!);
  if (objects.length === 0) return;
  try {
    const report = await api.move(key, objects, dest, "ask");
    showToast(summarizeMove(report));
    scheduleReloadDevicePanes();
  } catch (e) {
    showToast(errorText(e));
  }
}

export function answerConflict(choice: "keep_both" | "overwrite" | "skip") {
  const conflict = S().conflict;
  if (!conflict) return;
  const applyAll = conflict.applyAll;
  set({ conflict: null });
  void api.resolveConflict(conflict.request_id, choice, applyAll).catch((e) => showToast(errorText(e)));
}

export function setConflictApplyAll(value: boolean) {
  const conflict = S().conflict;
  if (conflict) set({ conflict: { ...conflict, applyAll: value } });
}

// ---------- 事件泵 ----------

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function summarizeTransferReport(report: TransferReport): string {
  const copied = report.items.filter((item) => typeof item.result === "object" && "Copied" in item.result).length;
  const failed = report.items.filter((item) => typeof item.result === "object" && "Failed" in item.result).length;
  const skipped = report.items.length - copied - failed;
  const outcomeLabel =
    report.outcome === "Completed" ? pick(`完成 ${copied} 项`, `${copied} done`) : report.outcome === "Cancelled" ? pick("已取消", "Cancelled") : report.outcome === "Disconnected" ? pick("设备断开，已中止", "Device disconnected, aborted") : pick(`失败 ${failed} 项`, `${failed} failed`);
  const extra = skipped > 0 ? pick(`，跳过 ${skipped} 项`, `, ${skipped} skipped`) : "";
  return `${outcomeLabel}${extra}`;
}

function applyFinished(report: TransferReport, label: string) {
  const patch: Partial<AppState> = { transfers: S().transfers.filter((t) => t.id !== report.transfer_id) };
  if (report.outcome === "Cancelled" && S().conflict !== null) patch.conflict = null;
  set(patch);
  showToast(`${label}：${summarizeTransferReport(report)}`);
  void reloadAllPanes();
  void refreshStorages();
}

function handleTransferFinished(report: TransferReport) {
  const rec = S().transfers.find((t) => t.id === report.transfer_id);
  if (!rec) {
    orphanReports.set(report.transfer_id, report);
    return;
  }
  applyFinished(report, rec.label);
}

function handleEvent(ev: Event) {
  if ("DevicesChanged" in ev) {
    const devices = ev.DevicesChanged.devices;
    const cur = S().device;
    set({ devices });
    if (!cur && devices.length > 0) void connectDevice(devices[0]);
    if (cur && !devices.some((d) => sameKey(d.key, cur.key))) {
      set({ sessionState: "disconnected", sessionReason: pick("设备已拔出", "Device unplugged") });
    }
  } else if ("SessionChanged" in ev) {
    const state = ev.SessionChanged.state;
    if (state === "Ready") {
      set({ sessionState: "ready", sessionReason: "" });
      void refreshStorages();
      scheduleReloadDevicePanes();
    } else if (typeof state === "object" && "Disconnected" in state) {
      set({
        sessionState: "disconnected",
        sessionReason: state.Disconnected.reason,
        connectError: null,
        panes: clearDevicePanes(S().panes),
      });
    } else {
      set({ sessionState: "connecting" });
    }
  } else if ("StoragesChanged" in ev) {
    void refreshStorages();
  } else if ("DirectoryChanged" in ev) {
    scheduleReloadDevicePanes();
  } else if ("TransferProgress" in ev) {
    const p = ev.TransferProgress;
    set({ transfers: S().transfers.map((t) => (t.id === p.transfer_id ? { ...t, progress: p } : t)) });
  } else if ("ConflictRaised" in ev) {
    const c = ev.ConflictRaised;
    set({ conflict: { request_id: c.request_id, item: c.item, existing_name: c.existing_name, applyAll: false } });
  } else if ("ConflictResolved" in ev) {
    const c = S().conflict;
    if (c && c.request_id === ev.ConflictResolved.request_id) set({ conflict: null });
  } else if ("TransferFinished" in ev) {
    handleTransferFinished(ev.TransferFinished);
  }
}

let pumpStarted = false;

async function startEventPump() {
  if (pumpStarted) return;
  pumpStarted = true;
  for (;;) {
    let ev: Event | null = null;
    try {
      ev = await api.nextEvent();
    } catch {
      await wait(500);
      continue;
    }
    if (ev === null) {
      await wait(250);
      continue;
    }
    handleEvent(ev);
  }
}

export async function loadViewPrefs() {
  try {
    const hidden = await Storage.getItem(SHOW_HIDDEN_KEY);
    if (hidden === "1") set({ showHidden: true });
    const rawSort = await Storage.getItem(SORT_PREF_KEY);
    if (rawSort) {
      const parsed = JSON.parse(rawSort) as { key?: unknown; asc?: unknown };
      const key = parsed.key;
      if ((key === "name" || key === "size" || key === "date") && typeof parsed.asc === "boolean") {
        patchPane(0, { sortKey: key, sortAsc: parsed.asc });
        patchPane(1, { sortKey: key, sortAsc: parsed.asc });
      }
    }
  } catch {
    // 读不到或值不认识就用默认（隐藏项关闭、按名称升序）
  }
}

export async function init() {
  await loadViewPrefs();
  void loadThemePrefs();
  void loadLangPrefs();
  void startEventPump();
  let home: HomeDir[] = [];
  try {
    home = await api.homeDirs();
  } catch {
    home = [];
  }
  set({ hostDirs: home });
  if (home.length > 0) {
    await openHostPane(0, home[0].path, home[0].name);
  }
  let devices: DeviceInfo[] = [];
  try {
    devices = await api.devices();
  } catch {
    devices = [];
  }
  set({ devices });
  if (devices.length > 0) {
    await connectDevice(devices[0]);
  }
  // 首次布局完成后把键盘焦点交给根视图，方向键与快捷键立即可用
  setTimeout(focusRoot, 60);
}

export function refreshDevices() {
  void api
    .rescan()
    .then((devices) => {
      set({ devices });
      const cur = S().device;
      if (!cur && devices.length > 0) void connectDevice(devices[0]);
    })
    .catch((e) => showToast(errorText(e)));
}

export async function reconnect() {
  const device = S().device ?? S().devices[0];
  if (!device) {
    refreshDevices();
    return;
  }
  await connectDevice(device);
}

export { MAX_NAME_UNITS };
