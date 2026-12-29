// 原生应用菜单：标准角色（关于/隐藏/退出/编辑/关闭/窗口）+ 与界面一致的快捷动作。
import { Menu } from "nsh/desktop";
import { pick, toggleLang } from "./i18n";
import { toggleThemeMode } from "./theme";
import { openDiagnose, openNewFolder, openQuickMove, toggleHidden, toggleLayout } from "./state";

/** 安装应用菜单；读取当前语言信号，语言切换时由 effect 重新调用。 */
export function installMenu(): void {
  Menu.setApplicationMenu([
    {
      label: "骡子",
      submenu: [
        { role: "about" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "showAll" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: pick("文件", "File"),
      submenu: [
        { label: pick("新建文件夹", "New folder"), shortcut: "mod+shift+n", onSelect: () => openNewFolder() },
        { label: pick("快速移动…", "Go to…"), shortcut: "mod+k", onSelect: () => void openQuickMove() },
        { type: "separator" },
        { label: pick("诊断", "Diagnose"), shortcut: "mod+d", onSelect: () => void openDiagnose() },
        { type: "separator" },
        { role: "close" },
      ],
    },
    {
      label: pick("编辑", "Edit"),
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: pick("显示", "View"),
      submenu: [
        { label: pick("切换深浅色", "Toggle theme"), shortcut: "mod+shift+t", onSelect: () => toggleThemeMode() },
        { label: pick("显示隐藏项", "Show hidden items"), shortcut: "mod+.", onSelect: () => toggleHidden() },
        { label: pick("切换语言", "Switch language"), onSelect: () => toggleLang() },
        { type: "separator" },
        { label: pick("单栏 / 双栏", "Single / Dual pane"), onSelect: () => toggleLayout() },
        { type: "separator" },
        { role: "toggleFullScreen" },
      ],
    },
    {
      label: pick("窗口", "Window"),
      submenu: [{ role: "minimize" }, { role: "zoom" }, { type: "separator" }, { role: "toggleFullScreen" }],
    },
  ]);
}
