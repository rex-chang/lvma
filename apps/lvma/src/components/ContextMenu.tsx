import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { LvmaBridge } from "lvma-native";
import {
  accentKey,
  activeDevice,
  batchRenameOpen,
  contextMenu,
  createNewFolder,
  deleteSelected,
  entryKey,
  layoutMode,
  leftPane,
  openFolderOrPreview,
  quickLookItem,
  quickMoveOpen,
  refreshPane,
  renameTarget,
  rightPane,
  showHidden,
  showToast,
  themeMode,
  transferAcrossPanes,
  viewMode,
  windowSize,
} from "../store";
import { getTheme } from "../theme";

type MenuRow =
  | { kind: "divider" }
  | {
      kind: "item";
      label: string;
      shortcut?: string;
      danger?: boolean;
      onPress: () => void;
    };

export function ContextMenu() {
  const menu = contextMenu();
  if (!menu) return null;

  const t = getTheme(themeMode(), accentKey());
  const side = menu.side;
  const pane = side === "left" ? leftPane() : rightPane();
  const isLocal = pane.source === "mac";
  const entry = menu.entry;

  const close = () => contextMenu.set(null);

  const ensureEntrySelected = () => {
    if (!entry) return;
    const key = entryKey(entry);
    const sig = side === "left" ? leftPane : rightPane;
    const current = sig();
    if (!current.selectedKeys.includes(key)) {
      sig.set({ ...current, selectedKeys: [key] });
    }
  };

  const rows: MenuRow[] = [];

  if (entry) {
    rows.push({
      kind: "item",
      label: entry.isFolder ? "打开文件夹" : "打开",
      shortcut: "⌘O",
      onPress: () => {
        close();
        if (entry.isFolder || isLocal) {
          void openFolderOrPreview(side, entry);
        } else {
          const dev = activeDevice();
          void LvmaBridge.openItem(
            false,
            dev?.locationId ?? "0",
            dev?.serial ?? null,
            entry.storageId,
            entry.handle,
            entry.name,
            null,
          ).catch((error) => showToast(`打开失败：${String(error)}`));
        }
      },
    });

    if (!entry.isFolder) {
      rows.push({
        kind: "item",
        label: "快速预览",
        shortcut: "Space",
        onPress: () => {
          close();
          quickLookItem.set({ side, entry });
        },
      });
    }

    rows.push({ kind: "divider" });

    if (layoutMode() === "dual") {
      rows.push({
        kind: "item",
        label: "复制到对面栏",
        shortcut: "F5",
        onPress: () => {
          ensureEntrySelected();
          close();
          void transferAcrossPanes("copy", side);
        },
      });
      rows.push({
        kind: "item",
        label: "移动到对面栏",
        shortcut: "F6",
        onPress: () => {
          ensureEntrySelected();
          close();
          void transferAcrossPanes("move", side);
        },
      });
    }

    rows.push({
      kind: "item",
      label: "快速移动到…",
      shortcut: "⌘K",
      onPress: () => {
        ensureEntrySelected();
        close();
        quickMoveOpen.set(true);
      },
    });

    rows.push({
      kind: "item",
      label: "重命名…",
      shortcut: "⏎",
      onPress: () => {
        ensureEntrySelected();
        close();
        renameTarget.set({ side, entry });
      },
    });

    rows.push({
      kind: "item",
      label: "批量重命名…",
      shortcut: "⌘⇧R",
      onPress: () => {
        ensureEntrySelected();
        close();
        batchRenameOpen.set(true);
      },
    });

    if (isLocal && entry.path.length > 0) {
      rows.push({
        kind: "item",
        label: "在 Finder 中显示",
        onPress: () => {
          close();
          void LvmaBridge.revealInFinder(entry.path).catch((error) =>
            showToast(`定位失败：${String(error)}`),
          );
        },
      });
    }

    rows.push({ kind: "divider" });

    rows.push({
      kind: "item",
      label: "删除",
      shortcut: "⌘⌫",
      danger: true,
      onPress: () => {
        ensureEntrySelected();
        close();
        void deleteSelected(side);
      },
    });
  } else {
    rows.push({
      kind: "item",
      label: "新建文件夹",
      shortcut: "⌘⇧N",
      onPress: () => {
        close();
        void createNewFolder(side, "新建文件夹");
      },
    });
    rows.push({
      kind: "item",
      label: "刷新当前目录",
      shortcut: "⌘R",
      onPress: () => {
        close();
        void refreshPane(side);
      },
    });
    rows.push({
      kind: "item",
      label: "批量重命名…",
      shortcut: "⌘⇧R",
      onPress: () => {
        close();
        batchRenameOpen.set(true);
      },
    });
    rows.push({ kind: "divider" });
    rows.push({
      kind: "item",
      label: viewMode() === "list" ? "✓ 列表视图" : "列表视图",
      shortcut: "⌘1",
      onPress: () => {
        close();
        viewMode.set("list");
      },
    });
    rows.push({
      kind: "item",
      label: viewMode() === "grid" ? "✓ 图标网格视图" : "图标网格视图",
      shortcut: "⌘2",
      onPress: () => {
        close();
        viewMode.set("grid");
      },
    });
    rows.push({
      kind: "item",
      label: showHidden() ? "✓ 显示隐藏文件" : "显示隐藏文件",
      shortcut: "⌘.",
      onPress: () => {
        close();
        showHidden.update((v) => !v);
        void Promise.all([refreshPane("left"), refreshPane("right")]);
      },
    });
  }

  const menuWidth = 224;
  const menuHeight =
    rows.reduce((sum, r) => sum + (r.kind === "divider" ? 9 : 28), 0) + 12;
  const { width: winW, height: winH } = windowSize();
  const menuLeft = Math.max(8, Math.min(menu.x, Math.max(8, winW - menuWidth - 8)));
  const fitsBelow = menu.y + menuHeight <= winH - 8;
  const rawTop = fitsBelow ? menu.y : menu.y - menuHeight;
  const menuTop = Math.max(8, Math.min(rawTop, Math.max(8, winH - menuHeight - 8)));

  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 90,
      }}
    >
      <View
        onPress={close}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: "transparent",
        }}
      />

      <View
        style={{
          position: "absolute",
          left: menuLeft,
          top: menuTop,
          width: 224,
          flexDirection: "column",
          paddingVertical: 4,
          borderRadius: 8,
          backgroundColor: t.menuBg,
          borderWidth: 1,
          borderColor: t.borderStrong,
          boxShadow: [{ x: 0, y: 10, blur: 28, color: "rgba(0,0,0,0.45)" }],
        }}
      >
        {rows.map((row) => {
          if (row.kind === "divider") {
            return (
              <View
                style={{
                  height: 1,
                  backgroundColor: t.border,
                  marginVertical: 4,
                  marginHorizontal: 8,
                }}
              />
            );
          }

          return (
            <Button
              onPress={row.onPress}
              hoverStyle={{ backgroundColor: row.danger ? "rgba(248, 113, 113, 0.14)" : t.accentSoft }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingHorizontal: 10,
                paddingVertical: 6,
                marginHorizontal: 4,
                borderRadius: 5,
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  color: row.danger ? t.danger : t.text,
                  fontWeight: row.danger ? "500" : "400",
                }}
              >
                {row.label}
              </Text>
              {row.shortcut ? (
                <Text style={{ fontSize: 11, color: t.text3, fontVariant: ["tabular-nums"] }}>
                  {row.shortcut}
                </Text>
              ) : null}
            </Button>
          );
        })}
      </View>
    </View>
  );
}
