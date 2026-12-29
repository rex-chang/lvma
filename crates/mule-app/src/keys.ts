// 键盘：根视图收到按键后按活动栏与对话框分发。
import type { KeyEvent } from "nsh";
import {
  closeDialog,
  confirmDelete,
  confirmNewFolder,
  confirmQuickMove,
  confirmRename,
  copyToOther,
  filterRef,
  goUp,
  moveCursor,
  moveQuickIndex,
  moveToOther,
  openDelete,
  openDiagnose,
  openFolderItem,
  openNewFolder,
  openQuickMove,
  openRename,
  S,
  selectedItems,
  switchActivePane,
  toggleHidden,
  toggleLayout,
} from "./state";

function handleDialogKey(key: KeyEvent): boolean {
  const dialog = S().dialog;
  if (!dialog) return false;
  if (key.key === "Escape") {
    closeDialog();
    return true;
  }
  if (dialog.kind === "quick-move") {
    if (key.key === "ArrowDown") {
      moveQuickIndex(1);
      return true;
    }
    if (key.key === "ArrowUp") {
      moveQuickIndex(-1);
      return true;
    }
    if (key.key === "Enter") {
      void confirmQuickMove();
      return true;
    }
  }
  if (dialog.kind === "new-folder" && key.key === "Enter") {
    void confirmNewFolder();
    return true;
  }
  if (dialog.kind === "rename" && key.key === "Enter") {
    void confirmRename();
    return true;
  }
  if (dialog.kind === "delete" && key.key === "Enter") {
    void confirmDelete();
    return true;
  }
  if (dialog.kind === "diagnose" && (key.key === "Enter" || key.key === "Escape")) {
    closeDialog();
    return true;
  }
  return false;
}

export function handleKey(e: KeyEvent): void {
  if (handleDialogKey(e)) return;

  const mod = e.modifiers;
  const cmd = mod.platform || mod.control;
  const key = e.key;

  if (key === "ArrowDown") {
    moveCursor(1, mod.shift);
    return;
  }
  if (key === "ArrowUp") {
    if (cmd) void goUp(S().activePane);
    else moveCursor(-1, mod.shift);
    return;
  }
  if (key === "Tab") {
    if (!mod.shift) switchActivePane();
    return;
  }
  if (key === "Enter") {
    if (mod.shift) {
      openRename();
      return;
    }
    const items = selectedItems();
    if (items.length === 1 && items[0].isFolder) void openFolderItem(S().activePane, items[0]);
    return;
  }
  if (key === "F2") {
    openRename();
    return;
  }
  if (key === "F5") {
    void copyToOther();
    return;
  }
  if (key === "F6") {
    void moveToOther();
    return;
  }
  if (key === "F7") {
    openNewFolder();
    return;
  }
  if (key === "F8") {
    openDelete();
    return;
  }
  if (!cmd) return;

  const lower = key.toLowerCase();
  if (lower === "\\") {
    toggleLayout();
    return;
  }
  if (mod.alt && lower === "v") {
    void moveToOther();
    return;
  }
  if (lower === "c") {
    void copyToOther();
    return;
  }
  if (lower === "n" && mod.shift) {
    openNewFolder();
    return;
  }
  if (lower === "k") {
    void openQuickMove();
    return;
  }
  if (lower === "d") {
    void openDiagnose();
    return;
  }
  if (lower === ".") {
    toggleHidden();
    return;
  }
  if (lower === "f") {
    filterRef.current?.focus();
    return;
  }
  if (key === "Backspace") {
    openDelete();
  }
}
