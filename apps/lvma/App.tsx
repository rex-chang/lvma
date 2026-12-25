import { mount, Text, View, type KeyEvent, type ViewRef } from "nsh";
import { Application, Window, type WindowRef } from "nsh/desktop";
import { LvmaBridge } from "lvma-native";
import { BatchRenameModal } from "./src/components/BatchRenameModal";
import { ContextMenu } from "./src/components/ContextMenu";
import { DiagnosticsModal } from "./src/components/DiagnosticsModal";
import { FilePane } from "./src/components/FilePane";
import { QuickLookModal } from "./src/components/QuickLookModal";
import { QuickMoveModal } from "./src/components/QuickMoveModal";
import { RenameModal } from "./src/components/RenameModal";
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
  openDiagnostics,
  openFolderOrPreview,
  quickLookItem,
  quickMoveOpen,
  renameTarget,
  rightPane,
  showHidden,
  startEventLoop,
  storages,
  themeMode,
  toastMessage,
  transferAcrossPanes,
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
    diagnosticsOpen.set(false);
    return;
  }

  // 若当前有输入框/弹窗打开，不拦截 Enter / Space 等普通按键
  const hasOverlay =
    editingAddressSide() !== null ||
    renameTarget() !== null ||
    quickLookItem() !== null ||
    quickMoveOpen() ||
    batchRenameOpen() ||
    diagnosticsOpen();

  if (key === "Enter" && !meta && !shift && !hasOverlay) {
    const side = activeSide();
    const pane = activePaneSignal()();
    const target = pane.entries.find((item) => pane.selectedKeys.includes(entryKey(item)));
    if (target) {
      renameTarget.set({ side, entry: target });
    }
    return;
  }

  if (meta && key.toLowerCase() === "l") {
    editingAddressSide.set(activeSide());
    return;
  }

  if (meta && key === "\\") {
    layoutMode.set(layoutMode() === "dual" ? "single" : "dual");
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
  if (meta && key.toLowerCase() === "k") {
    quickMoveOpen.set(true);
    return;
  }
  if (meta && shift && key.toLowerCase() === "r") {
    batchRenameOpen.set(true);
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
    const pane = activePaneSignal()();
    const target = pane.entries.find((item) => pane.selectedKeys.includes(entryKey(item))) ?? pane.entries[0];
    if (target) {
      void openFolderOrPreview(side, target);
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
      title="驴马 (lvma)"
      defaultSize={{ width: WINDOW_WIDTH, height: WINDOW_HEIGHT }}
      minSize={{ width: 880, height: 540 }}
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
              <TransferDock />
            </View>
          )
        }

        <Statusbar />

        {() => (quickLookItem() ? <QuickLookModal /> : null)}
        {() => (renameTarget() ? <RenameModal /> : null)}
        {() => (quickMoveOpen() ? <QuickMoveModal /> : null)}
        {() => (batchRenameOpen() ? <BatchRenameModal /> : null)}
        {() => (diagnosticsOpen() ? <DiagnosticsModal /> : null)}
        {() => (contextMenu() ? <ContextMenu /> : null)}
        <ToastBanner />
      </View>
    </Window>
  );
}

Application.on("reopen", () => {
  mainWindowRef?.focus();
});
Application.on("secondInstance", () => {
  mainWindowRef?.focus();
});

installAppMenus();
startEventLoop();
mount(App);

void LvmaBridge.acquireSingleInstance()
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
