import { computed, signal } from "nsh";
import {
  MuleBridge,
  type DeviceView,
  type DiagnosticsView,
  type EventView,
  type FileEntryView,
  type LocalVolumeView,
  type RenamePair,
  type StorageView,
} from "mule-native";
import type { AccentKey, ThemeMode } from "./theme";

export type Side = "left" | "right";
export type LayoutMode = "single" | "dual";
export type ViewMode = "list" | "grid";
export type ConnectionState = "ready" | "daemon" | "occupied" | "mode" | "gone" | "empty";
export type SortKey = "name" | "size" | "date";
export type ConflictChoice = "overwrite" | "skip" | "keep_both";
export type TransferMode = "copy" | "move";
export type AppLanguage = "zh" | "en";

export interface BreadcrumbItem {
  name: string;
  handle: number;
  path?: string;
}

export interface PaneState {
  source: "mac" | number;
  localPath: string;
  folderHandle: number;
  folderName: string;
  breadcrumbs: BreadcrumbItem[];
  pinnedDirs: BreadcrumbItem[];
  entries: FileEntryView[];
  selectedKeys: string[];
  sortKey: SortKey;
  sortAsc: boolean;
}

export interface ActiveTransferState {
  transferId: number;
  fileIndex: number;
  fileCount: number;
  fileName: string;
  fileBytes: number;
  fileTotalBytes: number;
  totalBytes: number;
  grandTotalBytes: number;
  bytesPerSecond: number;
  outcome?: string;
}

export interface PendingConflictState {
  requestId: number;
  item: string;
  existingName: string;
}

export interface ContextMenuState {
  side: Side;
  x: number;
  y: number;
  entry: FileEntryView | null;
}

const DEFAULT_LOCAL_PATH = "~/Downloads";
const DEFAULT_LOCAL_PINNED: BreadcrumbItem[] = [
  { name: "Downloads", handle: 0, path: "~/Downloads" },
  { name: "Desktop", handle: 0, path: "~/Desktop" },
  { name: "Documents", handle: 0, path: "~/Documents" },
];
const EVENT_POLL_MS = 150;
const TOAST_DURATION_MS = 2800;

function createInitialPane(source: "mac" | number): PaneState {
  if (source === "mac") {
    return {
      source: "mac",
      localPath: DEFAULT_LOCAL_PATH,
      folderHandle: 0,
      folderName: "Downloads",
      breadcrumbs: [{ name: "Downloads", handle: 0, path: DEFAULT_LOCAL_PATH }],
      pinnedDirs: DEFAULT_LOCAL_PINNED,
      entries: [],
      selectedKeys: [],
      sortKey: "name",
      sortAsc: true,
    };
  }
  return {
    source,
    localPath: "",
    folderHandle: 0,
    folderName: "根目录",
    breadcrumbs: [{ name: "根目录", handle: 0 }],
    pinnedDirs: [],
    entries: [],
    selectedKeys: [],
    sortKey: "name",
    sortAsc: true,
  };
}

// --- UI preferences & transient feedback ---
export const themeMode = signal<ThemeMode>("dark");
export const accentKey = signal<AccentKey>("sky");
export const appLanguage = signal<AppLanguage>("zh");
export const layoutMode = signal<LayoutMode>("dual");
export const viewMode = signal<ViewMode>("list");
export const activeSide = signal<Side>("right");
export const showHidden = signal(false);
export const verifyHash = signal(false);
export const searchQueries = signal<Record<Side, string>>({ left: "", right: "" });
export const searchFocusSide = signal<Side | null>(null);
export const selectionAnchors = signal<Record<Side, string | null>>({ left: null, right: null });
export const toastMessage = signal<string | null>(null);
export const windowSize = signal<{ width: number; height: number }>({
  width: 1024,
  height: 640,
});

// --- Device & connection state ---
export const devices = signal<DeviceView[]>([]);
export const activeDevice = signal<DeviceView | null>(null);
export const storages = signal<StorageView[]>([]);
export const localVolumes = signal<LocalVolumeView[]>([]);
export const editingAddressSide = signal<Side | null>(null);
export const connectionState = signal<ConnectionState>("empty");
export const occupiedHolder = signal<string | null>(null);
export const homeDir = signal("");

// --- Dual panes ---
export const leftPane = signal<PaneState>(createInitialPane("mac"));
export const rightPane = signal<PaneState>(createInitialPane(0));

// --- Transfers & conflicts ---
export const transfers = signal<ActiveTransferState[]>([]);
export const transferQueueOpen = signal(false);
export const pendingConflicts = signal<PendingConflictState[]>([]);
export const activeTransfer = computed<ActiveTransferState | null>(() => {
  const list = transfers();
  return list.length > 0 ? list[list.length - 1] ?? null : null;
});
export const pendingConflict = computed<PendingConflictState | null>(() => pendingConflicts()[0] ?? null);
/** Mac→设备「移动」的本地源路径，仅在对应传输 completed 且条目已复制后才删除。 */
export const pendingMoveDeletes = new Map<number, string[]>();

// --- Modals & overlays ---
export const quickLookItem = signal<{ side: Side; entry: FileEntryView } | null>(null);
export const renameTarget = signal<{ side: Side; entry: FileEntryView } | null>(null);
export const quickMoveOpen = signal(false);
export const batchRenameOpen = signal(false);
export const batchRenameSide = signal<Side>("right");
export interface PendingDeleteState {
  side: Side;
  entries: FileEntryView[];
  isLocal: boolean;
  source: "mac" | number;
}
export const pendingDelete = signal<PendingDeleteState | null>(null);
export const settingsOpen = signal(false);
export const diagnosticsOpen = signal(false);
export const diagnosticsData = signal<DiagnosticsView | null>(null);
export const contextMenu = signal<ContextMenuState | null>(null);

let toastTimer: number | undefined;
let eventTimer: number | undefined;
let eventPollInFlight = false;
let connectInFlight: Promise<void> | null = null;
const loadSeq: Record<Side, number> = { left: 0, right: 0 };

export function entryKey(entry: FileEntryView): string {
  return entry.path.length > 0 ? entry.path : `${entry.storageId}:${entry.handle}`;
}

function getPaneSignal(side: Side) {
  return side === "left" ? leftPane : rightPane;
}

function oppositeSide(side: Side): Side {
  return side === "left" ? "right" : "left";
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function baseNameOfPath(path: string): string {
  const cleaned = path.replace(/\/+$/, "");
  if (cleaned.length === 0) return "/";
  const slash = cleaned.lastIndexOf("/");
  return slash < 0 ? cleaned : cleaned.slice(slash + 1);
}

function parentDirOfPath(path: string): string {
  const cleaned = path.replace(/\/+$/, "");
  if (cleaned.length === 0 || cleaned === "/") return "/";
  const slash = cleaned.lastIndexOf("/");
  if (slash <= 0) return "/";
  return cleaned.slice(0, slash);
}

function fileUriToPath(uri: string): string {
  try {
    const url = new URL(uri);
    if (url.protocol !== "file:") return "";
    return decodeURIComponent(url.pathname);
  } catch {
    return "";
  }
}

/** 将本地路径逐段编码为 file URI，正确处理空格、#、?、% 等字符。 */
export function pathToFileUri(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  const segments = normalized.split("/").map((segment) => encodeURIComponent(segment));
  return `file://${segments.join("/")}`;
}

function expandWithHome(raw: string, home: string): string {
  if (home.length === 0) return raw;
  if (raw === "~") return home;
  if (raw.startsWith("~/")) return `${home}${raw.slice(1)}`;
  return raw;
}

/** 将 `~/X` 展开为基于 bootApp 获取的 homeDir 的绝对路径。 */
export function expandLocalPath(raw: string): string {
  return expandWithHome(raw, homeDir());
}

export function setLayout(mode: LayoutMode): void {
  layoutMode.set(mode);
  if (mode === "single") {
    activeSide.set("left");
  }
}

export function setSearchQuery(side: Side, value: string): void {
  searchQueries.update((queries) => ({ ...queries, [side]: value }));
}

export function clearSearch(side: Side): void {
  setSearchQuery(side, "");
}

export function searchQueryFor(side: Side): string {
  return searchQueries()[side];
}

export function visibleEntriesForSide(side: Side): FileEntryView[] {
  const pane = getPaneSignal(side)();
  const q = searchQueries()[side].trim().toLowerCase();
  if (q.length === 0) return pane.entries;
  return pane.entries.filter((entry) => entry.name.toLowerCase().includes(q));
}

function setSelectionAnchor(side: Side, key: string | null): void {
  selectionAnchors.update((anchors) => ({ ...anchors, [side]: key }));
}

/** 单击/⌘ 单击/⇧ 单击选择条目，并维护范围选择的锚点。 */
export function selectPaneEntry(
  side: Side,
  entry: FileEntryView,
  options: { toggle?: boolean; range?: boolean } = {},
): void {
  const sig = getPaneSignal(side);
  const current = sig();
  const key = entryKey(entry);
  activeSide.set(side);

  if (options.range) {
    const list = visibleEntriesForSide(side);
    const targetIndex = list.findIndex((item) => entryKey(item) === key);
    if (targetIndex < 0) return;
    const anchorKey = selectionAnchors()[side];
    let anchorIndex = anchorKey ? list.findIndex((item) => entryKey(item) === anchorKey) : -1;
    if (anchorIndex < 0) {
      anchorIndex = targetIndex;
      setSelectionAnchor(side, key);
    }
    const start = Math.min(anchorIndex, targetIndex);
    const end = Math.max(anchorIndex, targetIndex);
    sig.set({
      ...current,
      selectedKeys: list.slice(start, end + 1).map(entryKey),
    });
    return;
  }

  if (options.toggle) {
    const next = new Set(current.selectedKeys);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    sig.set({ ...current, selectedKeys: Array.from(next) });
    setSelectionAnchor(side, key);
    return;
  }

  sig.set({ ...current, selectedKeys: [key] });
  setSelectionAnchor(side, key);
}

export function movePaneSelection(
  side: Side,
  target: "prev" | "next" | "first" | "last",
  extend: boolean,
): void {
  const list = visibleEntriesForSide(side);
  if (list.length === 0) return;
  const sig = getPaneSignal(side);
  const current = sig();
  const selectedSet = new Set(current.selectedKeys);
  const currentIndex = list.findIndex((entry) => selectedSet.has(entryKey(entry)));

  let nextIndex: number;
  if (target === "first") {
    nextIndex = 0;
  } else if (target === "last") {
    nextIndex = list.length - 1;
  } else if (target === "next") {
    nextIndex = currentIndex < 0 ? 0 : Math.min(list.length - 1, currentIndex + 1);
  } else {
    nextIndex = currentIndex < 0 ? list.length - 1 : Math.max(0, currentIndex - 1);
  }

  const nextEntry = list[nextIndex];
  if (!nextEntry) return;
  const nextKey = entryKey(nextEntry);
  activeSide.set(side);

  if (!extend) {
    sig.set({ ...current, selectedKeys: [nextKey] });
    setSelectionAnchor(side, nextKey);
    return;
  }

  const anchorKey = selectionAnchors()[side];
  let anchorIndex = anchorKey ? list.findIndex((entry) => entryKey(entry) === anchorKey) : -1;
  if (anchorIndex < 0) {
    anchorIndex = currentIndex >= 0 ? currentIndex : nextIndex;
    const anchorEntry = list[anchorIndex];
    if (anchorEntry) setSelectionAnchor(side, entryKey(anchorEntry));
  }
  const start = Math.min(anchorIndex, nextIndex);
  const end = Math.max(anchorIndex, nextIndex);
  sig.set({
    ...current,
    selectedKeys: list.slice(start, end + 1).map(entryKey),
  });
}

export function showToast(msg: string): void {
  toastMessage.set(msg);
  if (toastTimer !== undefined) {
    clearTimeout(toastTimer);
  }
  toastTimer = setTimeout(() => {
    toastMessage.set(null);
    toastTimer = undefined;
  }, TOAST_DURATION_MS);
}

export function sortEntries(entries: FileEntryView[], sortKey: SortKey, sortAsc: boolean): FileEntryView[] {
  const dir = sortAsc ? 1 : -1;
  return [...entries].sort((a, b) => {
    if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
    let cmp = 0;
    if (sortKey === "size") {
      cmp = a.size - b.size;
    } else if (sortKey === "date") {
      cmp = (a.modified ?? "").localeCompare(b.modified ?? "");
    }
    if (cmp === 0) {
      cmp = a.name.localeCompare(b.name, "zh-Hans-CN");
    }
    return cmp * dir;
  });
}

function buildPinnedForDevice(entries: FileEntryView[]): BreadcrumbItem[] {
  const folders = entries.filter((e) => e.isFolder).slice(0, 6);
  return folders.map((f) => ({ name: f.name, handle: f.handle }));
}

function applyVerdictToState(diag: DiagnosticsView): void {
  diagnosticsData.set(diag);
  switch (diag.verdict) {
    case "ready":
      connectionState.set("ready");
      occupiedHolder.set(null);
      break;
    case "daemon_holds_device":
      connectionState.set("daemon");
      occupiedHolder.set(diag.holder ?? "ptpcamerad");
      break;
    case "occupied_by_app":
      connectionState.set("occupied");
      occupiedHolder.set(diag.holder ?? null);
      break;
    case "not_file_transfer_mode":
      connectionState.set("mode");
      occupiedHolder.set(null);
      break;
    case "no_device":
    default:
      connectionState.set("empty");
      occupiedHolder.set(null);
      break;
  }
}

/** 连接失败后的诊断映射：即使 diagnose 返回 `ready` 也不能置回 ready。 */
function applyFailureVerdict(diag: DiagnosticsView): void {
  diagnosticsData.set(diag);
  switch (diag.verdict) {
    case "daemon_holds_device":
      connectionState.set("daemon");
      occupiedHolder.set(diag.holder ?? "ptpcamerad");
      break;
    case "occupied_by_app":
      connectionState.set("occupied");
      occupiedHolder.set(diag.holder ?? null);
      break;
    case "not_file_transfer_mode":
      connectionState.set("mode");
      occupiedHolder.set(null);
      break;
    default:
      connectionState.set("empty");
      occupiedHolder.set(null);
      break;
  }
}

export async function refreshPane(side: Side): Promise<void> {
  const sig = getPaneSignal(side);
  const pane = sig();
  const hidden = showHidden();
  const seq = ++loadSeq[side];
  const expectedSource = pane.source;
  const expectedLocalPath = pane.localPath;
  const expectedFolderHandle = pane.folderHandle;

  try {
    if (pane.source === "mac") {
      const targetPath = pane.localPath.length > 0 ? pane.localPath : DEFAULT_LOCAL_PATH;
      const result = await MuleBridge.listLocalDir(targetPath, hidden);
      if (seq !== loadSeq[side]) return;
      const latest = sig();
      if (
        latest.source !== "mac" ||
        latest.localPath !== expectedLocalPath ||
        latest.folderHandle !== expectedFolderHandle
      ) {
        return;
      }
      const sorted = sortEntries(result.entries, latest.sortKey, latest.sortAsc);
      const name = baseNameOfPath(result.path);
      const nextBreadcrumbs =
        latest.breadcrumbs.length === 0
          ? [{ name, handle: 0, path: result.path }]
          : latest.breadcrumbs.map((b, idx) =>
              idx === latest.breadcrumbs.length - 1 ? { ...b, name, path: result.path } : b,
            );
      const validKeys = new Set(sorted.map(entryKey));
      sig.set({
        ...latest,
        localPath: result.path,
        folderName: name,
        breadcrumbs: nextBreadcrumbs,
        entries: sorted,
        selectedKeys: latest.selectedKeys.filter((key) => validKeys.has(key)),
      });
      return;
    }

    const dev = activeDevice();
    if (!dev) {
      if (seq !== loadSeq[side]) return;
      const latest = sig();
      sig.set({ ...latest, entries: [], selectedKeys: [] });
      return;
    }

    const entries = await MuleBridge.listDeviceDir(
      dev.locationId,
      dev.serial ?? null,
      typeof expectedSource === "number" ? expectedSource : 0,
      expectedFolderHandle,
      hidden,
    );
    if (seq !== loadSeq[side]) return;
    const latest = sig();
    if (
      latest.source !== expectedSource ||
      latest.folderHandle !== expectedFolderHandle
    ) {
      return;
    }
    const sorted = sortEntries(entries, latest.sortKey, latest.sortAsc);
    const pinnedDirs =
      expectedFolderHandle === 0 ? buildPinnedForDevice(sorted) : latest.pinnedDirs;
    const validKeys = new Set(sorted.map(entryKey));
    sig.set({
      ...latest,
      entries: sorted,
      pinnedDirs,
      selectedKeys: latest.selectedKeys.filter((key) => validKeys.has(key)),
    });
  } catch (error) {
    if (seq !== loadSeq[side]) return;
    showToast(`读取目录失败：${errorMessage(error)}`);
  }
}

export async function refreshLocalVolumes(): Promise<void> {
  try {
    const vols = await MuleBridge.listLocalVolumes();
    localVolumes.set(vols);
  } catch {
    localVolumes.set([]);
  }
}

export async function navigateLocalPath(side: Side, rawPath: string): Promise<void> {
  const trimmed = rawPath.trim();
  if (!trimmed) return;
  const sig = getPaneSignal(side);
  const current = sig();
  const label = baseNameOfPath(trimmed);
  sig.set({
    ...createInitialPane("mac"),
    localPath: trimmed,
    folderName: label,
    breadcrumbs: [{ name: label, handle: 0, path: trimmed }],
    sortKey: current.sortKey,
    sortAsc: current.sortAsc,
  });
  activeSide.set(side);
  editingAddressSide.set(null);
  await refreshPane(side);
}

async function connectFirstDevice(found: DeviceView[]): Promise<void> {
  if (connectInFlight) return connectInFlight;

  const task = (async () => {
    if (found.length === 0) {
      activeDevice.set(null);
      storages.set([]);
      try {
        const diag = await MuleBridge.diagnose();
        applyFailureVerdict(diag);
      } catch {
        connectionState.set("empty");
      }
      return;
    }

    const first = found[0];
    if (!first) return;
    activeDevice.set(first);

    try {
      const session = await MuleBridge.connect(first.locationId, first.serial ?? null);
      storages.set(session.storages);
      connectionState.set("ready");
      occupiedHolder.set(null);

      if (session.storages.length > 0) {
        const firstStorageId = session.storages[0]?.id ?? 0;
        const existing = rightPane();
        if (existing.source === firstStorageId && existing.localPath === "") {
          await refreshPane("right");
        } else {
          rightPane.set(createInitialPane(firstStorageId));
          await refreshPane("right");
        }
      }
    } catch (error) {
      activeDevice.set(null);
      storages.set([]);
      try {
        const diag = await MuleBridge.diagnose();
        applyFailureVerdict(diag);
      } catch {
        connectionState.set("empty");
      }
      showToast(`连接设备失败：${errorMessage(error)}`);
    }
  })();

  connectInFlight = task.finally(() => {
    connectInFlight = null;
  });
  return connectInFlight;
}

export async function bootApp(): Promise<void> {
  startEventLoop();
  await Promise.all([
    refreshPane("left"),
    refreshLocalVolumes(),
    (async () => {
      try {
        const home = await MuleBridge.listLocalDir("", false);
        homeDir.set(home.path);
      } catch {
        // homeDir 保持为空时回退为 ~ 比较
      }
    })(),
  ]);

  try {
    const found = await MuleBridge.listDevices();
    devices.set(found);
    await connectFirstDevice(found);
  } catch (error) {
    try {
      const diag = await MuleBridge.diagnose();
      applyFailureVerdict(diag);
    } catch {
      connectionState.set("empty");
    }
    showToast(`连接设备失败：${errorMessage(error)}`);
  }
}

export async function switchPaneSource(side: Side, source: "mac" | number): Promise<void> {
  const sig = getPaneSignal(side);
  const current = sig();
  if (source === "mac") {
    sig.set({
      ...createInitialPane("mac"),
      sortKey: current.sortKey,
      sortAsc: current.sortAsc,
    });
  } else {
    sig.set({
      ...createInitialPane(source),
      sortKey: current.sortKey,
      sortAsc: current.sortAsc,
    });
  }
  activeSide.set(side);
  await refreshPane(side);
}

/** 打开条目：文件夹进入，文件用系统默认应用打开。 */
export async function openEntry(side: Side, entry: FileEntryView): Promise<void> {
  const sig = getPaneSignal(side);
  const pane = sig();

  if (entry.isFolder) {
    if (pane.source === "mac") {
      const nextPath = entry.path;
      const nextName = entry.name || baseNameOfPath(nextPath);
      sig.set({
        ...pane,
        localPath: nextPath,
        folderHandle: 0,
        folderName: nextName,
        breadcrumbs: [...pane.breadcrumbs, { name: nextName, handle: 0, path: nextPath }],
        selectedKeys: [],
      });
    } else {
      sig.set({
        ...pane,
        folderHandle: entry.handle,
        folderName: entry.name,
        breadcrumbs: [...pane.breadcrumbs, { name: entry.name, handle: entry.handle }],
        selectedKeys: [],
      });
    }
    await refreshPane(side);
    return;
  }

  try {
    if (pane.source === "mac") {
      await MuleBridge.openItem(true, "0", null, 0, 0, "", entry.path);
    } else {
      const dev = activeDevice();
      if (!dev) {
        showToast("当前未连接设备");
        return;
      }
      await MuleBridge.openItem(
        false,
        dev.locationId,
        dev.serial ?? null,
        entry.storageId,
        entry.handle,
        entry.name,
        null,
      );
    }
  } catch (error) {
    showToast(`打开失败：${errorMessage(error)}`);
  }
}

/** 快速预览：文件打开 QuickLook，文件夹进入。 */
export async function previewEntry(side: Side, entry: FileEntryView): Promise<void> {
  if (entry.isFolder) {
    await openEntry(side, entry);
    return;
  }
  quickLookItem.set({ side, entry });
}

export async function goUp(side: Side): Promise<void> {
  const sig = getPaneSignal(side);
  const pane = sig();

  if (pane.source === "mac") {
    const parent = parentDirOfPath(pane.localPath);
    if (parent === pane.localPath) return;
    const nextCrumbs =
      pane.breadcrumbs.length > 1
        ? pane.breadcrumbs.slice(0, -1)
        : [{ name: baseNameOfPath(parent), handle: 0, path: parent }];
    sig.set({
      ...pane,
      localPath: parent,
      folderName: baseNameOfPath(parent),
      breadcrumbs: nextCrumbs,
      selectedKeys: [],
    });
    await refreshPane(side);
    return;
  }

  if (pane.breadcrumbs.length <= 1) return;
  const nextCrumbs = pane.breadcrumbs.slice(0, -1);
  const target = nextCrumbs[nextCrumbs.length - 1];
  sig.set({
    ...pane,
    folderHandle: target.handle,
    folderName: target.name,
    breadcrumbs: nextCrumbs,
    selectedKeys: [],
  });
  await refreshPane(side);
}

function getSelectedEntries(pane: PaneState): FileEntryView[] {
  const selected = new Set(pane.selectedKeys);
  return pane.entries.filter((e) => selected.has(entryKey(e)));
}

export function summarizeMoveCopyReport(
  items: Array<{ status: string }>,
  verb: "移动" | "复制",
  targetLabel?: string,
): string {
  let ok = 0;
  let skipped = 0;
  let failed = 0;
  for (const item of items) {
    if (item.status === "moved" || item.status === "copied") {
      ok += 1;
    } else if (item.status === "skipped") {
      skipped += 1;
    } else {
      failed += 1;
    }
  }
  const parts: string[] = [];
  const dest = targetLabel ? `到「${targetLabel}」` : "";
  if (ok > 0 || (skipped === 0 && failed === 0)) {
    parts.push(`已${verb} ${ok} 项${dest}`);
  }
  if (skipped > 0) parts.push(`跳过 ${skipped} 项`);
  if (failed > 0) parts.push(`失败 ${failed} 项`);
  return parts.join("，");
}

export async function transferAcrossPanes(
  mode: TransferMode,
  forcedFrom?: Side,
): Promise<void> {
  const fromSide = forcedFrom ?? activeSide();
  const toSide = oppositeSide(fromSide);
  const fromPane = getPaneSignal(fromSide)();
  const toPane = getPaneSignal(toSide)();
  const selected = getSelectedEntries(fromPane);

  if (selected.length === 0) {
    showToast("请先选择要传输的项目");
    return;
  }

  const dev = activeDevice();
  if (fromPane.source !== toPane.source && !dev) {
    showToast("当前未连接设备");
    return;
  }

  try {
    if (fromPane.source === "mac" && typeof toPane.source === "number" && dev) {
      const localPaths = selected.map((e) => e.path).filter((p) => p.length > 0);
      if (localPaths.length === 0) return;
      const transferId = await MuleBridge.uploadPaths(
        dev.locationId,
        dev.serial ?? null,
        localPaths,
        toPane.source,
        toPane.folderHandle,
        "ask",
        verifyHash(),
      );
      if (mode === "move") {
        // 绝不提前删除本地源；等 transfer_finished 确认完成且条目已复制后再删
        pendingMoveDeletes.set(transferId, localPaths);
        showToast(`移动 ${localPaths.length} 项已开始`);
      } else {
        showToast(`上传 ${localPaths.length} 项已开始`);
      }
      return;
    }

    if (typeof fromPane.source === "number" && toPane.source === "mac" && dev) {
      const handles = selected.map((e) => e.handle);
      await MuleBridge.downloadItems(
        dev.locationId,
        dev.serial ?? null,
        fromPane.source,
        handles,
        toPane.localPath,
        "ask",
        verifyHash(),
      );
      if (mode === "move") {
        showToast("已开始下载；完成后请按需删除设备原件");
      } else {
        showToast(`下载 ${selected.length} 项已开始`);
      }
      return;
    }

    if (typeof fromPane.source === "number" && typeof toPane.source === "number" && dev) {
      if (
        fromPane.source === toPane.source &&
        fromPane.folderHandle === toPane.folderHandle
      ) {
        showToast("源与目标为同一文件夹");
        return;
      }
      const handles = selected.map((e) => e.handle);
      if (mode === "move") {
        const report = await MuleBridge.moveDeviceItems(
          dev.locationId,
          dev.serial ?? null,
          fromPane.source,
          handles,
          toPane.source,
          toPane.folderHandle,
          "ask",
        );
        showToast(summarizeMoveCopyReport(report.items, "移动", toPane.folderName));
      } else {
        const report = await MuleBridge.copyDeviceItems(
          dev.locationId,
          dev.serial ?? null,
          fromPane.source,
          handles,
          toPane.source,
          toPane.folderHandle,
          "ask",
        );
        showToast(summarizeMoveCopyReport(report.items, "复制", toPane.folderName));
      }
      await Promise.all([refreshPane(fromSide), refreshPane(toSide)]);
      return;
    }

    // Mac -> Mac（支持本地与外置卷如 /Volumes/HALFDAY 之间移动）
    if (fromPane.source === "mac" && toPane.source === "mac") {
      if (fromPane.localPath === toPane.localPath) {
        showToast("源与目标为同一文件夹");
        return;
      }
      const paths = selected.map((e) => e.path).filter((p) => p.length > 0);
      if (paths.length === 0) return;
      if (mode === "move") {
        const count = await MuleBridge.moveLocalItems(paths, toPane.localPath);
        showToast(`已移动 ${count} 项到 ${toPane.folderName}`);
        await Promise.all([refreshPane(fromSide), refreshPane(toSide)]);
      } else {
        showToast("本地目录之间请使用 F6 移动或在 Finder 中复制");
      }
      return;
    }
  } catch (error) {
    showToast(`传输失败：${errorMessage(error)}`);
  }
}

export interface DropTarget {
  side: Side;
  source: "mac" | number;
  folderHandle: number;
  localPath: string;
  label: string;
}

export async function handleInternalDrop(rawValue: string, target: DropTarget): Promise<void> {
  let payload: { side?: Side; key?: string };
  try {
    payload = JSON.parse(rawValue) as { side?: Side; key?: string };
  } catch {
    return;
  }
  const fromSide = payload.side;
  const draggedKey = payload.key;
  if ((fromSide !== "left" && fromSide !== "right") || !draggedKey) return;

  const fromPane = getPaneSignal(fromSide)();
  const dragged = fromPane.entries.find((e) => entryKey(e) === draggedKey);
  if (!dragged) return;

  const isInSelection = fromPane.selectedKeys.includes(draggedKey);
  const items = isInSelection
    ? fromPane.entries.filter((e) => fromPane.selectedKeys.includes(entryKey(e)))
    : [dragged];
  if (items.length === 0) return;

  const dev = activeDevice();

  try {
    // 1. 设备 -> 设备文件夹 / 存储卷
    if (fromPane.source !== "mac" && target.source !== "mac") {
      if (!dev) {
        showToast("当前未连接设备");
        return;
      }
      const handles = items
        .filter((e) => !(fromPane.source === target.source && e.isFolder && e.handle === target.folderHandle))
        .map((e) => e.handle);
      if (handles.length === 0) return;
      if (fromPane.source === target.source && fromPane.folderHandle === target.folderHandle) {
        showToast("源与目标为同一文件夹");
        return;
      }
      const report = await MuleBridge.moveDeviceItems(
        dev.locationId,
        dev.serial ?? null,
        fromPane.source,
        handles,
        target.source,
        target.folderHandle,
        "ask",
      );
      showToast(summarizeMoveCopyReport(report.items, "移动", target.label));
      await Promise.all([refreshPane("left"), refreshPane("right")]);
      return;
    }

    // 2. Mac/外置卷 -> Mac/外置卷 文件夹
    if (fromPane.source === "mac" && target.source === "mac") {
      if (fromPane.localPath === target.localPath) return;
      const paths = items
        .map((e) => e.path)
        .filter((p) => p.length > 0 && p !== target.localPath);
      if (paths.length === 0) return;
      const count = await MuleBridge.moveLocalItems(paths, target.localPath);
      showToast(`已移入「${target.label}」（${count} 项）`);
      await Promise.all([refreshPane("left"), refreshPane("right")]);
      return;
    }

    // 3. Mac/外置卷 -> 设备文件夹
    if (fromPane.source === "mac" && target.source !== "mac") {
      if (!dev) {
        showToast("当前未连接设备");
        return;
      }
      const paths = items.map((e) => e.path).filter((p) => p.length > 0);
      if (paths.length === 0) return;
      await MuleBridge.uploadPaths(
        dev.locationId,
        dev.serial ?? null,
        paths,
        target.source,
        target.folderHandle,
        "ask",
        verifyHash(),
      );
      showToast(`已加入上传队列 → ${target.label}（${paths.length} 项）`);
      return;
    }

    // 4. 设备 -> Mac/外置卷 文件夹
    if (fromPane.source !== "mac" && target.source === "mac") {
      if (!dev) {
        showToast("当前未连接设备");
        return;
      }
      const handles = items.map((e) => e.handle);
      await MuleBridge.downloadItems(
        dev.locationId,
        dev.serial ?? null,
        fromPane.source,
        handles,
        target.localPath,
        "ask",
        verifyHash(),
      );
      showToast(`已加入下载队列 → ${target.label}（${handles.length} 项）`);
    }
  } catch (error) {
    showToast(`拖放移动失败：${errorMessage(error)}`);
  }
}

export async function uploadDroppedFiles(side: Side, uris: string[]): Promise<void> {
  if (uris.length === 0) return;
  const targetPane = getPaneSignal(side)();
  const dev = activeDevice();

  if (targetPane.source === "mac") {
    showToast("当前栏位为 Mac 本地目录，请拖放到设备栏");
    return;
  }
  if (!dev) {
    showToast("当前未连接设备");
    return;
  }

  const paths = uris.map(fileUriToPath).filter((path) => path.length > 0);
  if (paths.length === 0) {
    showToast("未识别到有效的本地文件路径");
    return;
  }
  try {
    await MuleBridge.uploadPaths(
      dev.locationId,
      dev.serial ?? null,
      paths,
      targetPane.source,
      targetPane.folderHandle,
      "ask",
      verifyHash(),
    );
    showToast(`已加入上传队列：${paths.length} 项`);
  } catch (error) {
    showToast(`拖放上传失败：${errorMessage(error)}`);
  }
}

export async function createNewFolder(side: Side, name: string): Promise<void> {
  const trimmed = name.trim();
  if (trimmed.length === 0) return;
  const pane = getPaneSignal(side)();
  const isLocal = pane.source === "mac";
  const dev = activeDevice();

  if (!isLocal && !dev) {
    showToast("当前未连接设备");
    return;
  }

  try {
    await MuleBridge.createFolder(
      isLocal,
      dev?.locationId ?? "0",
      dev?.serial ?? null,
      typeof pane.source === "number" ? pane.source : 0,
      pane.folderHandle,
      isLocal ? pane.localPath : null,
      trimmed,
    );
    showToast(`已创建文件夹「${trimmed}」`);
    await refreshPane(side);
  } catch (error) {
    showToast(`创建文件夹失败：${errorMessage(error)}`);
  }
}

export async function renameSelected(
  side: Side,
  entry: FileEntryView,
  newName: string,
): Promise<void> {
  const trimmed = newName.trim();
  if (trimmed.length === 0 || trimmed === entry.name) return;
  const pane = getPaneSignal(side)();
  const isLocal = pane.source === "mac";
  const dev = activeDevice();

  if (!isLocal && !dev) {
    showToast("当前未连接设备");
    return;
  }

  try {
    await MuleBridge.renameItem(
      isLocal,
      dev?.locationId ?? "0",
      dev?.serial ?? null,
      typeof pane.source === "number" ? pane.source : 0,
      entry.handle,
      isLocal ? entry.path : null,
      trimmed,
    );
    showToast(`已重命名为「${trimmed}」`);
    await refreshPane(side);
  } catch (error) {
    showToast(`重命名失败：${errorMessage(error)}`);
  }
}

export function openBatchRename(side: Side = activeSide()): void {
  batchRenameSide.set(side);
  batchRenameOpen.set(true);
}

export async function applyBatchRename(side: Side, pairs: RenamePair[]): Promise<void> {
  if (pairs.length === 0) return;
  const pane = getPaneSignal(side)();
  const isLocal = pane.source === "mac";
  const dev = activeDevice();

  if (!isLocal && !dev) {
    showToast("当前未连接设备");
    return;
  }

  try {
    const report = await MuleBridge.batchRename(
      isLocal,
      dev?.locationId ?? "0",
      dev?.serial ?? null,
      typeof pane.source === "number" ? pane.source : 0,
      pairs,
    );
    batchRenameOpen.set(false);
    if (report.failed > 0) {
      showToast(`已重命名 ${report.succeeded} 项，失败 ${report.failed} 项`);
    } else {
      showToast(`批量重命名完成（${report.succeeded} 项）`);
    }
    await refreshPane(side);
  } catch (error) {
    showToast(`批量重命名失败：${errorMessage(error)}`);
  }
}

export async function deleteSelected(side: Side): Promise<void> {
  const pane = getPaneSignal(side)();
  const selected = getSelectedEntries(pane);
  if (selected.length === 0) {
    showToast("请先选择要删除的项目");
    return;
  }

  const isLocal = pane.source === "mac";
  const dev = activeDevice();
  if (!isLocal && !dev) {
    showToast("当前未连接设备");
    return;
  }

  pendingDelete.set({ side, entries: selected, isLocal, source: pane.source });
}

export function cancelPendingDelete(): void {
  pendingDelete.set(null);
}

export async function confirmPendingDelete(): Promise<void> {
  const pending = pendingDelete();
  if (!pending) return;
  pendingDelete.set(null);

  const { side, entries, isLocal, source } = pending;
  const dev = activeDevice();
  if (!isLocal && !dev) {
    showToast("当前未连接设备");
    return;
  }

  const sig = getPaneSignal(side);
  const deletingKeys = new Set(entries.map(entryKey));
  try {
    const report = await MuleBridge.deleteItems(
      isLocal,
      dev?.locationId ?? "0",
      dev?.serial ?? null,
      typeof source === "number" ? source : 0,
      isLocal ? [] : entries.map((e) => e.handle),
      isLocal ? entries.map((e) => e.path) : [],
    );
    const latest = sig();
    sig.set({
      ...latest,
      selectedKeys: latest.selectedKeys.filter((key) => !deletingKeys.has(key)),
    });
    if (report.error) {
      showToast(`删除部分失败：${report.error}`);
    } else {
      showToast(`已删除 ${report.deleted.length} 项`);
    }
    await refreshPane(side);
  } catch (error) {
    showToast(`删除失败：${errorMessage(error)}`);
  }
}

export async function resolvePendingConflict(
  requestId: number,
  choice: ConflictChoice,
  applyAll: boolean,
): Promise<void> {
  const conflict = pendingConflicts().find((item) => item.requestId === requestId);
  if (!conflict) return;

  try {
    await MuleBridge.resolveConflict(requestId, choice, applyAll);
    pendingConflicts.update((list) => list.filter((item) => item.requestId !== requestId));
  } catch (error) {
    showToast(`处理冲突失败：${errorMessage(error)}`);
  }
}

export async function cancelActiveTransfer(transferId?: number): Promise<void> {
  const list = transfers();
  const id = transferId ?? (list.length > 0 ? list[list.length - 1]?.transferId : undefined);
  if (id === undefined) return;

  try {
    await MuleBridge.cancelTransfer(id);
    showToast("已请求取消传输");
  } catch (error) {
    showToast(`取消传输失败：${errorMessage(error)}`);
  }
}

/** 取 serde 序列化结果里的结果类型名（`"Copied"`、`"Skipped"`、`"Failed"`）。 */
function resultKind(result: unknown): string {
  if (typeof result === "string") return result;
  if (result && typeof result === "object") {
    const keys = Object.keys(result as Record<string, unknown>);
    return keys[0] ?? "";
  }
  return "";
}

/**
 * 上传结束后决定哪些本地源可以删除：
 * - 报告无法解析或缺失：一个都不删（安全优先）；
 * - 没有 Skipped/Failed（含空文件夹）：全部源可删；
 * - 有跳过/失败：只删报告里明确 Copied 的顶层文件，文件夹与失败项保留。
 */
function completedUploadPaths(
  payloadJson: string | null | undefined,
  localPaths: string[],
): string[] {
  if (!payloadJson) return [];
  try {
    const report = JSON.parse(payloadJson) as {
      items?: Array<{ name?: string; result?: unknown }>;
    };
    if (!Array.isArray(report.items)) return [];
    const copiedNames = new Set<string>();
    let hasIncomplete = false;
    for (const item of report.items) {
      const kind = resultKind(item.result);
      if (kind === "Copied" && typeof item.name === "string") {
        copiedNames.add(item.name);
      } else if (kind === "Skipped" || kind === "Failed") {
        hasIncomplete = true;
      }
    }
    if (!hasIncomplete) return localPaths;
    return localPaths.filter((path) => copiedNames.has(baseNameOfPath(path)));
  } catch {
    return [];
  }
}

export async function openDiagnostics(): Promise<void> {
  diagnosticsOpen.set(true);
  try {
    const diag = await MuleBridge.diagnose();
    applyVerdictToState(diag);
  } catch (error) {
    showToast(`读取诊断失败：${errorMessage(error)}`);
  }
}

export async function exportDiagnosticsFile(): Promise<void> {
  try {
    const path = await MuleBridge.exportDiagnostics(null);
    showToast(`诊断快照已导出至 ${baseNameOfPath(path)}`);
  } catch (error) {
    showToast(`导出诊断失败：${errorMessage(error)}`);
  }
}

async function handleEngineEvent(event: EventView): Promise<void> {
  try {
    switch (event.kind) {
      case "devices_changed": {
        const found = await MuleBridge.listDevices();
        devices.set(found);
        if (found.length === 0) {
          activeDevice.set(null);
          storages.set([]);
          connectionState.set("empty");
        } else if (!activeDevice()) {
          await connectFirstDevice(found);
        }
        break;
      }
      case "session_changed": {
        if (event.sessionState === "ready") {
          connectionState.set("ready");
          occupiedHolder.set(null);
          const dev = activeDevice();
          if (dev) {
            try {
              const list = await MuleBridge.storages(dev.locationId, dev.serial ?? null);
              storages.set(list);
            } catch {
              // 保留旧 storage 列表
            }
          }
          await Promise.all([refreshPane("left"), refreshPane("right")]);
        } else if (event.sessionState === "disconnected") {
          connectionState.set("gone");
          showToast(event.reason ? `设备已断开：${event.reason}` : "设备已断开");
        }
        break;
      }
      case "storages_changed": {
        const dev = activeDevice();
        if (dev) {
          const list = await MuleBridge.storages(dev.locationId, dev.serial ?? null);
          storages.set(list);
        }
        break;
      }
      case "directory_changed": {
        await Promise.all([refreshPane("left"), refreshPane("right")]);
        break;
      }
      case "transfer_progress": {
        const id = event.transferId ?? 0;
        const next: ActiveTransferState = {
          transferId: id,
          fileIndex: event.fileIndex ?? 0,
          fileCount: event.fileCount ?? 0,
          fileName: event.fileName ?? "",
          fileBytes: event.fileBytes ?? 0,
          fileTotalBytes: event.fileTotalBytes ?? 0,
          totalBytes: event.totalBytes ?? 0,
          grandTotalBytes: event.grandTotalBytes ?? 0,
          bytesPerSecond: event.bytesPerSecond ?? 0,
        };
        transfers.update((list) => {
          const index = list.findIndex((item) => item.transferId === id);
          if (index < 0) return [...list, next];
          const copy = list.slice();
          copy[index] = next;
          return copy;
        });
        break;
      }
      case "conflict_raised": {
        if (event.requestId !== null && event.requestId !== undefined) {
          const requestId = event.requestId;
          pendingConflicts.update((list) => {
            if (list.some((item) => item.requestId === requestId)) return list;
            return [
              ...list,
              {
                requestId,
                item: event.conflictItem ?? "",
                existingName: event.existingName ?? "",
              },
            ];
          });
        }
        break;
      }
      case "conflict_resolved": {
        if (event.requestId !== null && event.requestId !== undefined) {
          const requestId = event.requestId;
          pendingConflicts.update((list) => list.filter((item) => item.requestId !== requestId));
        }
        break;
      }
      case "transfer_finished": {
        const transferId = event.transferId;
        if (transferId !== null && transferId !== undefined) {
          transfers.update((list) => list.filter((item) => item.transferId !== transferId));
        }
        const pendingPaths =
          transferId !== null && transferId !== undefined
            ? pendingMoveDeletes.get(transferId)
            : undefined;
        if (transferId !== null && transferId !== undefined) {
          pendingMoveDeletes.delete(transferId);
        }
        const outcome = event.transferOutcome ?? "";
        if (outcome === "completed") {
          if (pendingPaths && pendingPaths.length > 0) {
            const completed = completedUploadPaths(event.payloadJson, pendingPaths);
            if (completed.length > 0) {
              try {
                await MuleBridge.deleteItems(true, "0", null, 0, [], completed);
                showToast(`移动完成，已删除本地源 ${completed.length} 项`);
              } catch (error) {
                showToast(`传输完成，但删除本地源文件失败：${errorMessage(error)}`);
              }
            } else {
              showToast("传输完成（存在跳过项，未删除本地源文件）");
            }
          } else {
            showToast("传输完成");
          }
        } else if (outcome === "cancelled") {
          showToast("传输已取消");
        } else if (outcome === "disconnected") {
          showToast("设备断开，传输已中止");
        } else {
          showToast("传输失败");
        }
        await Promise.all([refreshPane("left"), refreshPane("right")]);
        break;
      }
      default:
        break;
    }
  } catch {
    // 单条事件处理失败不应中断后续事件处理
  }
}

export function startEventLoop(): () => void {
  if (eventTimer !== undefined) {
    return () => {
      if (eventTimer !== undefined) {
        clearInterval(eventTimer);
        eventTimer = undefined;
      }
    };
  }

  eventTimer = setInterval(() => {
    if (eventPollInFlight) return;
    eventPollInFlight = true;
    void MuleBridge.pollEvents()
      .then(async (events) => {
        for (const event of events) {
          try {
            await handleEngineEvent(event);
          } catch {
            // 单条事件失败继续处理后续事件
          }
        }
      })
      .catch(() => {
        // Ignore transient polling errors so the loop keeps running cleanly.
      })
      .finally(() => {
        eventPollInFlight = false;
      });
  }, EVENT_POLL_MS);

  return () => {
    if (eventTimer !== undefined) {
      clearInterval(eventTimer);
      eventTimer = undefined;
    }
  };
}
