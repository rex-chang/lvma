import { signal } from "nsh";
import {
  LvmaBridge,
  type DeviceView,
  type DiagnosticsView,
  type EventView,
  type FileEntryView,
  type LocalVolumeView,
  type RenamePair,
  type StorageView,
} from "lvma-native";
import type { AccentKey, ThemeMode } from "./theme";

export type Side = "left" | "right";
export type LayoutMode = "single" | "dual";
export type ViewMode = "list" | "grid";
export type ConnectionState = "ready" | "daemon" | "occupied" | "mode" | "gone" | "empty";
export type SortKey = "name" | "size" | "date";
export type ConflictChoice = "overwrite" | "skip" | "keep_both";
export type TransferMode = "copy" | "move";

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
export const layoutMode = signal<LayoutMode>("dual");
export const viewMode = signal<ViewMode>("list");
export const activeSide = signal<Side>("right");
export const showHidden = signal(false);
export const verifyHash = signal(false);
export const searchQuery = signal("");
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

// --- Dual panes ---
export const leftPane = signal<PaneState>(createInitialPane("mac"));
export const rightPane = signal<PaneState>(createInitialPane(0));

// --- Transfers & conflicts ---
export const activeTransfer = signal<ActiveTransferState | null>(null);
export const transferQueueOpen = signal(false);
export const pendingConflict = signal<PendingConflictState | null>(null);

// --- Modals & overlays ---
export const quickLookItem = signal<{ side: Side; entry: FileEntryView } | null>(null);
export const renameTarget = signal<{ side: Side; entry: FileEntryView } | null>(null);
export const quickMoveOpen = signal(false);
export const batchRenameOpen = signal(false);
export const diagnosticsOpen = signal(false);
export const diagnosticsData = signal<DiagnosticsView | null>(null);
export const contextMenu = signal<ContextMenuState | null>(null);

let toastTimer: number | undefined;
let eventTimer: number | undefined;
let eventPollInFlight = false;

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
    return decodeURIComponent(new URL(uri).pathname);
  } catch {
    return uri.replace(/^file:\/\//, "");
  }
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

function sortEntries(entries: FileEntryView[], sortKey: SortKey, sortAsc: boolean): FileEntryView[] {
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

export async function refreshPane(side: Side): Promise<void> {
  const sig = getPaneSignal(side);
  const pane = sig();
  const hidden = showHidden();

  try {
    if (pane.source === "mac") {
      const targetPath = pane.localPath.length > 0 ? pane.localPath : DEFAULT_LOCAL_PATH;
      const result = await LvmaBridge.listLocalDir(targetPath, hidden);
      const sorted = sortEntries(result.entries, pane.sortKey, pane.sortAsc);
      const name = baseNameOfPath(result.path);
      const nextBreadcrumbs =
        pane.breadcrumbs.length === 0
          ? [{ name, handle: 0, path: result.path }]
          : pane.breadcrumbs.map((b, idx) =>
              idx === pane.breadcrumbs.length - 1 ? { ...b, name, path: result.path } : b,
            );
      sig.set({
        ...pane,
        localPath: result.path,
        folderName: name,
        breadcrumbs: nextBreadcrumbs,
        entries: sorted,
      });
      return;
    }

    const dev = activeDevice();
    if (!dev) {
      sig.set({ ...pane, entries: [], selectedKeys: [] });
      return;
    }

    const entries = await LvmaBridge.listDeviceDir(
      dev.locationId,
      dev.serial ?? null,
      pane.source,
      pane.folderHandle,
      hidden,
    );
    const sorted = sortEntries(entries, pane.sortKey, pane.sortAsc);
    const pinnedDirs = pane.folderHandle === 0 ? buildPinnedForDevice(sorted) : pane.pinnedDirs;
    sig.set({
      ...pane,
      entries: sorted,
      pinnedDirs,
    });
  } catch (error) {
    showToast(`读取目录失败：${errorMessage(error)}`);
  }
}

export async function refreshLocalVolumes(): Promise<void> {
  try {
    const vols = await LvmaBridge.listLocalVolumes();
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

export async function bootApp(): Promise<void> {
  startEventLoop();
  await Promise.all([refreshPane("left"), refreshLocalVolumes()]);

  try {
    const found = await LvmaBridge.listDevices();
    devices.set(found);

    if (found.length === 0) {
      activeDevice.set(null);
      storages.set([]);
      const diag = await LvmaBridge.diagnose();
      applyVerdictToState(diag);
      return;
    }

    const first = found[0];
    activeDevice.set(first);
    const session = await LvmaBridge.connect(first.locationId, first.serial ?? null);
    storages.set(session.storages);
    connectionState.set("ready");
    occupiedHolder.set(null);

    if (session.storages.length > 0) {
      const firstStorageId = session.storages[0].id;
      rightPane.set(createInitialPane(firstStorageId));
      await refreshPane("right");
    }
  } catch (error) {
    try {
      const diag = await LvmaBridge.diagnose();
      applyVerdictToState(diag);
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

export async function openFolderOrPreview(side: Side, entry: FileEntryView): Promise<void> {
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
      const localPaths = selected.map((e) => e.path);
      await LvmaBridge.uploadPaths(
        dev.locationId,
        dev.serial ?? null,
        localPaths,
        toPane.source,
        toPane.folderHandle,
        "ask",
        verifyHash(),
      );
      if (mode === "move") {
        await LvmaBridge.deleteItems(true, "0", null, 0, [], localPaths);
      }
      showToast(`${mode === "move" ? "移动" : "上传"} ${selected.length} 项已开始`);
      return;
    }

    if (typeof fromPane.source === "number" && toPane.source === "mac" && dev) {
      const handles = selected.map((e) => e.handle);
      await LvmaBridge.downloadItems(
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
      const handles = selected.map((e) => e.handle);
      if (mode === "move") {
        await LvmaBridge.moveDeviceItems(
          dev.locationId,
          dev.serial ?? null,
          fromPane.source,
          handles,
          toPane.source,
          toPane.folderHandle,
          "ask",
        );
        showToast(`已移动 ${selected.length} 项`);
      } else {
        await LvmaBridge.copyDeviceItems(
          dev.locationId,
          dev.serial ?? null,
          fromPane.source,
          handles,
          toPane.source,
          toPane.folderHandle,
          "ask",
        );
        showToast(`已复制 ${selected.length} 项`);
      }
      await Promise.all([refreshPane(fromSide), refreshPane(toSide)]);
      return;
    }

    // Mac -> Mac（支持本地与外置卷如 /Volumes/HALFDAY 之间移动）
    if (fromPane.source === "mac" && toPane.source === "mac") {
      const paths = selected.map((e) => e.path).filter((p) => p.length > 0);
      if (paths.length === 0) return;
      if (mode === "move") {
        const count = await LvmaBridge.moveLocalItems(paths, toPane.localPath);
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
        return;
      }
      await LvmaBridge.moveDeviceItems(
        dev.locationId,
        dev.serial ?? null,
        fromPane.source,
        handles,
        target.source,
        target.folderHandle,
        "ask",
      );
      showToast(`已移入「${target.label}」（${handles.length} 项）`);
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
      const count = await LvmaBridge.moveLocalItems(paths, target.localPath);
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
      await LvmaBridge.uploadPaths(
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
      await LvmaBridge.downloadItems(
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

  const paths = uris.map(fileUriToPath);
  try {
    await LvmaBridge.uploadPaths(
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
    await LvmaBridge.createFolder(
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
    await LvmaBridge.renameItem(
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

export async function applyBatchRename(pairs: RenamePair[]): Promise<void> {
  if (pairs.length === 0) return;
  const side = activeSide();
  const pane = getPaneSignal(side)();
  const isLocal = pane.source === "mac";
  const dev = activeDevice();

  if (!isLocal && !dev) {
    showToast("当前未连接设备");
    return;
  }

  try {
    const report = await LvmaBridge.batchRename(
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
  const sig = getPaneSignal(side);
  const pane = sig();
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

  try {
    const report = await LvmaBridge.deleteItems(
      isLocal,
      dev?.locationId ?? "0",
      dev?.serial ?? null,
      typeof pane.source === "number" ? pane.source : 0,
      isLocal ? [] : selected.map((e) => e.handle),
      isLocal ? selected.map((e) => e.path) : [],
    );
    sig.set({ ...pane, selectedKeys: [] });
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
  choice: ConflictChoice,
  applyAll: boolean,
): Promise<void> {
  const conflict = pendingConflict();
  if (!conflict) return;

  try {
    await LvmaBridge.resolveConflict(conflict.requestId, choice, applyAll);
    pendingConflict.set(null);
  } catch (error) {
    showToast(`处理冲突失败：${errorMessage(error)}`);
  }
}

export async function cancelActiveTransfer(): Promise<void> {
  const current = activeTransfer();
  if (!current) return;

  try {
    await LvmaBridge.cancelTransfer(current.transferId);
    showToast("已请求取消传输");
  } catch (error) {
    showToast(`取消传输失败：${errorMessage(error)}`);
  }
}

export async function openDiagnostics(): Promise<void> {
  diagnosticsOpen.set(true);
  try {
    const diag = await LvmaBridge.diagnose();
    applyVerdictToState(diag);
  } catch (error) {
    showToast(`读取诊断失败：${errorMessage(error)}`);
  }
}

export async function exportDiagnosticsFile(): Promise<void> {
  try {
    const path = await LvmaBridge.exportDiagnostics(null);
    showToast(`诊断快照已导出至 ${baseNameOfPath(path)}`);
  } catch (error) {
    showToast(`导出诊断失败：${errorMessage(error)}`);
  }
}

async function handleEngineEvent(event: EventView): Promise<void> {
  switch (event.kind) {
    case "devices_changed": {
      const found = await LvmaBridge.listDevices();
      devices.set(found);
      if (found.length === 0) {
        activeDevice.set(null);
        storages.set([]);
        connectionState.set("empty");
      }
      break;
    }
    case "session_changed": {
      if (event.sessionState === "ready") {
        connectionState.set("ready");
        occupiedHolder.set(null);
      } else if (event.sessionState === "disconnected") {
        connectionState.set("gone");
        showToast(event.reason ? `设备已断开：${event.reason}` : "设备已断开");
      }
      break;
    }
    case "storages_changed": {
      const dev = activeDevice();
      if (dev) {
        const list = await LvmaBridge.storages(dev.locationId, dev.serial ?? null);
        storages.set(list);
      }
      break;
    }
    case "directory_changed": {
      await Promise.all([refreshPane("left"), refreshPane("right")]);
      break;
    }
    case "transfer_progress": {
      activeTransfer.set({
        transferId: event.transferId ?? 0,
        fileIndex: event.fileIndex ?? 0,
        fileCount: event.fileCount ?? 0,
        fileName: event.fileName ?? "",
        fileBytes: event.fileBytes ?? 0,
        fileTotalBytes: event.fileTotalBytes ?? 0,
        totalBytes: event.totalBytes ?? 0,
        grandTotalBytes: event.grandTotalBytes ?? 0,
        bytesPerSecond: event.bytesPerSecond ?? 0,
      });
      break;
    }
    case "conflict_raised": {
      if (event.requestId !== null && event.requestId !== undefined) {
        pendingConflict.set({
          requestId: event.requestId,
          item: event.conflictItem ?? "",
          existingName: event.existingName ?? "",
        });
      }
      break;
    }
    case "conflict_resolved": {
      const current = pendingConflict();
      if (current && current.requestId === event.requestId) {
        pendingConflict.set(null);
      }
      break;
    }
    case "transfer_finished": {
      const current = activeTransfer();
      if (current && current.transferId === event.transferId) {
        activeTransfer.set(null);
      }
      pendingConflict.set(null);
      const outcome = event.transferOutcome;
      if (outcome === "completed") {
        showToast("传输完成");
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
    void LvmaBridge.pollEvents()
      .then(async (events) => {
        for (const event of events) {
          await handleEngineEvent(event);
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
