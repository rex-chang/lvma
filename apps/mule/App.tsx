import { mount, Text, View, type KeyEvent, type ViewRef } from "nsh";
import { Application, Window, type WindowRef } from "nsh/desktop";
import { MuleBridge } from "mule-native";
import { BatchRenameModal } from "./src/components/BatchRenameModal";
import { ConfirmDeleteModal } from "./src/components/ConfirmDeleteModal";
import { ContextMenu } from "./src/components/ContextMenu";
import { DiagnosticsModal } from "./src/components/DiagnosticsModal";
import { FilePane } from "./src/components/FilePane";
import { QuickLookModal } from "./src/components/QuickLookModal";
import { QuickMoveModal } from "./src/components/QuickMoveModal";
import { RenameModal } from "./src/components/RenameModal";
import { SettingsModal } from "./src/components/SettingsModal";
import { StateOverlay } from "./src/components/StateOverlay";
import { TcBridge, TcFnBar } from "./src/components/TcBridge";
import { Topbar } from "./src/components/Topbar";
import { TransferDock } from "./src/components/TransferDock";
import { formatBytes } from "./src/format";
import { installAppMenus } from "./src/menus";
import {
  accentKey,
  activeDevice,
  activeSide,
  batchRenameOpen,
  bootApp,
  clearSearch,
  connectionState,
  contextMenu,
  createNewFolder,
  deleteSelected,
  diagnosticsOpen,
  editingAddressSide,
  entryKey,
  goUp,
  layoutMode,
  leftPane,
  movePaneSelection,
  openBatchRename,
  openDiagnostics,
  openEntry,
  pendingConflicts,
  pendingDelete,
  previewEntry,
  quickLookItem,
  quickMoveOpen,
  renameTarget,
  rightPane,
  searchFocusSide,
  setLayout,
  settingsOpen,
  showHidden,
  startEventLoop,
  storages,
  themeMode,
  toastMessage,
  transferAcrossPanes,
  transfers,
  viewMode,
  windowSize,
} from "./src/store";
import { getTheme } from "./src/theme";

const WINDOW_WIDTH = 1024;
const WINDOW_HEIGHT = 640;

let rootRef: ViewRef | undefined;
let mainWindowRef: WindowRef | undefined;

function activePaneSignal() {
  return activeSide() === "left" ? leftPane : rightPane;
}

function isOverlayOpen(): boolean {
  return (
    editingAddressSide() !== null ||
    renameTarget() !== null ||
    quickLookItem() !== null ||
    quickMoveOpen() ||
    batchRenameOpen() ||
    settingsOpen() ||
    diagnosticsOpen() ||
    contextMenu() !== null ||
    pendingDelete() !== null
  );
}

function firstSelectedEntry() {
  const pane = activePaneSignal()();
  return pane.entries.find((item) => pane.selectedKeys.includes(entryKey(item))) ?? null;
}

function handleGlobalKey(e: KeyEvent) {
  const key = e.key;
  const meta = Boolean(e.modifiers.platform || e.modifiers.control);
  const shift = Boolean(e.modifiers.shift);

  if (key === "Escape") {
    editingAddressSide.set(null);
    renameTarget.set(null);
    contextMenu.set(null);
    quickLookItem.set(null);
    quickMoveOpen.set(false);
    batchRenameOpen.set(false);
    settingsOpen.set(false);
    diagnosticsOpen.set(false);
    pendingDelete.set(null);
    searchFocusSide.set(null);
    clearSearch(activeSide());
    return;
  }

  // 任何浮层打开时（除 Escape 外）不拦截全局快捷键
  if (isOverlayOpen()) return;

  const isNavKey =
    key === "ArrowUp" || key === "ArrowDown" || key === "Home" || key === "End";

  // 自动重复只允许方向键移动选择，其余破坏/切换类快捷键不重复触发
  if (e.repeat) {
    if (!meta && isNavKey) {
      const target =
        key === "ArrowUp" ? "prev" : key === "ArrowDown" ? "next" : key === "Home" ? "first" : "last";
      movePaneSelection(activeSide(), target, shift);
    }
    return;
  }

  if (!meta && isNavKey) {
    const target =
      key === "ArrowUp" ? "prev" : key === "ArrowDown" ? "next" : key === "Home" ? "first" : "last";
    movePaneSelection(activeSide(), target, shift);
    return;
  }

  if (key === "Enter" && !meta && !shift) {
    const target = firstSelectedEntry();
    if (target) {
      renameTarget.set({ side: activeSide(), entry: target });
    }
    return;
  }

  if (meta && key.toLowerCase() === "l") {
    editingAddressSide.set(activeSide());
    return;
  }

  if (meta && key === ",") {
    settingsOpen.set(!settingsOpen());
    return;
  }
  if (meta && key === "\\") {
    setLayout(layoutMode() === "dual" ? "single" : "dual");
    return;
  }
  if (meta && key === "1") {
    viewMode.set("list");
    return;
  }
  if (meta && key === "2") {
    viewMode.set("grid");
    return;
  }
  if (meta && key.toLowerCase() === "f") {
    searchFocusSide.set(activeSide());
    return;
  }
  if (meta && key.toLowerCase() === "k") {
    quickMoveOpen.set(true);
    return;
  }
  if (meta && key.toLowerCase() === "o") {
    const target = firstSelectedEntry();
    if (target) void openEntry(activeSide(), target);
    return;
  }
  if (meta && shift && key.toLowerCase() === "r") {
    openBatchRename(activeSide());
    return;
  }
  if (meta && shift && key.toLowerCase() === "n") {
    void createNewFolder(activeSide(), "新建文件夹");
    return;
  }
  if (meta && key.toLowerCase() === "d") {
    void openDiagnostics();
    return;
  }
  if (meta && key === ".") {
    showHidden.set(!showHidden());
    return;
  }
  if (meta && key === "Backspace") {
    void deleteSelected(activeSide());
    return;
  }
  if (meta && key === "ArrowUp") {
    void goUp(activeSide());
    return;
  }
  if (key === "Tab" && layoutMode() === "dual") {
    activeSide.set(activeSide() === "left" ? "right" : "left");
    return;
  }
  if (key === "F5" && layoutMode() === "dual") {
    void transferAcrossPanes("copy");
    return;
  }
  if (key === "F6" && layoutMode() === "dual") {
    void transferAcrossPanes("move");
    return;
  }
  if (key === "F7") {
    void createNewFolder(activeSide(), "新建文件夹");
    return;
  }
  if (key === "F8") {
    void deleteSelected(activeSide());
    return;
  }
  if (key === " ") {
    const side = activeSide();
    const target = firstSelectedEntry();
    if (!target) return;
    if (target.isFolder) {
      void openEntry(side, target);
    } else {
      void previewEntry(side, target);
    }
  }
}

function Statusbar() {
  const t = () => getTheme(themeMode(), accentKey());
  const summary = () => {
    const dev = activeDevice();
    const label = dev ? `${dev.manufacturer ? `${dev.manufacturer} ` : ""}${dev.model ?? "MTP 设备"}` : "未连接设备";
    const caps = storages()
      .map((s) => `${s.description} 余 ${formatBytes(s.freeBytes)}`)
      .join(" · ");
    return caps ? `${label} · ${caps}` : label;
  };

  return (
    <View
      style={{
        height: 24,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingLeft: 12,
        paddingRight: 12,
        backgroundColor: t().tabbarBg,
        borderTopWidth: 1,
        borderTopColor: t().border,
      }}
    >
      <Text style={{ fontSize: 11, color: t().text3 }}>{summary}</Text>
      <Text style={{ fontSize: 11, color: t().text3 }}>
        ⌘1/2 列表·图标 · ⌘\ 单·双栏 · Space 预览 · ⌘K 速移 · ⌘⇧R 批改名
      </Text>
    </View>
  );
}

function ToastBanner() {
  const t = () => getTheme(themeMode(), accentKey());
  return () => {
    const msg = toastMessage();
    if (!msg) return null;
    return (
      <View
        style={{
          position: "absolute",
          right: 14,
          bottom: 34,
          backgroundColor: t().elev,
          borderWidth: 1,
          borderColor: t().accentLine,
          borderRadius: 7,
          paddingTop: 6,
          paddingBottom: 6,
          paddingLeft: 12,
          paddingRight: 12,
        }}
      >
        <Text style={{ fontSize: 12, color: t().text }}>{msg}</Text>
      </View>
    );
  };
}

export function App() {
  const t = () => getTheme(themeMode(), accentKey());

  return (
    <Window
      ref={(w: WindowRef) => {
        mainWindowRef = w;
      }}
      id="main"
      title="骡子 (mule)"
      defaultSize={{ width: WINDOW_WIDTH, height: WINDOW_HEIGHT }}
      minSize={{ width: 880, height: 540 }}
      sizeToContent={false}
      closeOnPress={false}
      onClosePress={() => {
        // macOS 关闭主窗口改为隐藏，点 Dock 图标或再次打开时由 reopen 恢复，避免窗口销毁后无法唤回
        mainWindowRef?.hide();
      }}
      onFocusChange={(e) => {
        if (e.focused) {
          rootRef?.focus();
        }
      }}
      onModeChange={(e) => {
        // 规避 NSH v0.11.0 在 macOS 原生 Fullscreen Space 切后台回前台时的黑屏问题：
        // 进入原生全屏时自动转为当前桌面铺满（maximized）
        if (e.mode === "fullScreen") {
          mainWindowRef?.setMode("maximized");
        }
      }}
    >
      <View
        ref={(el: ViewRef) => {
          rootRef = el;
          rootRef?.focus();
        }}
        focusable
        onLayout={(e) => {
          if (e.bounds.size.width > 0 && e.bounds.size.height > 0) {
            windowSize.set({ width: e.bounds.size.width, height: e.bounds.size.height });
          }
        }}
        onKeyDown={handleGlobalKey}
        style={{
          flex: 1,
          flexDirection: "column",
          backgroundColor: t().winBg,
        }}
      >
        <Topbar />

        {() =>
          connectionState() !== "ready" ? (
            <StateOverlay />
          ) : (
            <View style={{ flex: 1, flexDirection: "column", minHeight: 0 }}>
              <View style={{ flex: 1, flexDirection: "row", minHeight: 0 }}>
                <FilePane side="left" />
                {() => (layoutMode() === "dual" ? <TcBridge /> : null)}
                {() => (layoutMode() === "dual" ? <FilePane side="right" /> : null)}
              </View>
              {() => (layoutMode() === "dual" ? <TcFnBar /> : null)}
              {() =>
                transfers().length > 0 || pendingConflicts().length > 0 ? (
                  <TransferDock />
                ) : null
              }
            </View>
          )
        }

        <Statusbar />

        {() => (quickLookItem() ? <QuickLookModal /> : null)}
        {() => (renameTarget() ? <RenameModal /> : null)}
        {() => (quickMoveOpen() ? <QuickMoveModal /> : null)}
        {() => (batchRenameOpen() ? <BatchRenameModal /> : null)}
        {() => (settingsOpen() ? <SettingsModal /> : null)}
        {() => (diagnosticsOpen() ? <DiagnosticsModal /> : null)}
        {() => (contextMenu() ? <ContextMenu /> : null)}
        {() => (pendingDelete() ? <ConfirmDeleteModal /> : null)}
        <ToastBanner />
      </View>
    </Window>
  );
}

Application.on("reopen", () => {
  mainWindowRef?.show();
  mainWindowRef?.focus();
});
Application.on("secondInstance", () => {
  mainWindowRef?.show();
  mainWindowRef?.focus();
});

installAppMenus();
startEventLoop();
mount(App);

void MuleBridge.acquireSingleInstance()
  .then((isPrimary) => {
    if (!isPrimary) {
      Application.quit();
      return;
    }
    void bootApp();
  })
  .catch(() => {
    void bootApp();
  });
