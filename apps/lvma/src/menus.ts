import { effect } from "nsh";
import { Application, isAvailable, Menu, type MenuItem } from "nsh/desktop";
import {
  activeSide,
  batchRenameOpen,
  bootApp,
  createNewFolder,
  deleteSelected,
  entryKey,
  exportDiagnosticsFile,
  goUp,
  layoutMode,
  leftPane,
  openDiagnostics,
  openFolderOrPreview,
  quickLookItem,
  quickMoveOpen,
  refreshPane,
  rightPane,
  showHidden,
  showToast,
  transferAcrossPanes,
  transferQueueOpen,
  verifyHash,
  viewMode,
} from "./store";

function activePane() {
  return activeSide() === "left" ? leftPane() : rightPane();
}

function firstSelectedEntry() {
  const pane = activePane();
  if (pane.selectedKeys.length === 0) return null;
  const firstKey = pane.selectedKeys[0];
  return pane.entries.find((e) => entryKey(e) === firstKey) ?? null;
}

function swapPanes(): void {
  const left = leftPane();
  const right = rightPane();
  leftPane.set(right);
  rightPane.set(left);
  showToast("已互换左右栏");
}

function selectAllInActivePane(): void {
  const side = activeSide();
  const sig = side === "left" ? leftPane : rightPane;
  const pane = sig();
  sig.set({ ...pane, selectedKeys: pane.entries.map(entryKey) });
}

export function buildAppMenus(): MenuItem[] {
  const isDual = layoutMode() === "dual";
  const currentView = viewMode();
  const hiddenShown = showHidden();
  const hashEnabled = verifyHash();
  const queueOpen = transferQueueOpen();

  return [
    {
      label: "驴马",
      submenu: [
        { role: "about", label: "关于 驴马" },
        { type: "separator" },
        {
          label: "偏好设置…",
          shortcut: "mod+,",
          onSelect: () => showToast("偏好设置将在后续版本提供"),
        },
        { type: "separator" },
        { role: "hide", label: "隐藏 驴马" },
        { role: "hideOthers", label: "隐藏其他" },
        { role: "showAll", label: "全部显示" },
        { type: "separator" },
        {
          role: "quit",
          label: "退出 驴马",
          onSelect: () => Application.quit(),
        },
      ],
    },
    {
      label: "文件",
      submenu: [
        {
          label: "打开",
          shortcut: "mod+o",
          onSelect: () => {
            const entry = firstSelectedEntry();
            if (entry) void openFolderOrPreview(activeSide(), entry);
          },
        },
        {
          label: "快速预览",
          shortcut: "space",
          when: "notEditing",
          onSelect: () => {
            const entry = firstSelectedEntry();
            if (entry && !entry.isFolder) {
              quickLookItem.set({ side: activeSide(), entry });
            }
          },
        },
        { type: "separator" },
        {
          label: "新建文件夹",
          shortcut: "mod+shift+n",
          onSelect: () => void createNewFolder(activeSide(), "新建文件夹"),
        },
        {
          label: "返回上级目录",
          shortcut: "mod+up",
          onSelect: () => void goUp(activeSide()),
        },
        {
          label: "批量重命名…",
          shortcut: "mod+shift+r",
          onSelect: () => batchRenameOpen.set(true),
        },
        {
          label: "快速移动到…",
          shortcut: "mod+k",
          onSelect: () => quickMoveOpen.set(true),
        },
        { type: "separator" },
        {
          label: "删除",
          shortcut: "mod+backspace",
          destructive: true,
          onSelect: () => void deleteSelected(activeSide()),
        },
      ],
    },
    {
      label: "编辑",
      submenu: [
        {
          label: "全选当前目录",
          shortcut: "mod+a",
          when: "notEditing",
          onSelect: selectAllInActivePane,
        },
        { type: "separator" },
        { role: "cut", label: "剪切" },
        { role: "copy", label: "拷贝" },
        { role: "paste", label: "粘贴" },
        { role: "selectAll", label: "全选文本" },
      ],
    },
    {
      label: "显示",
      submenu: [
        {
          label: "列表视图",
          shortcut: "mod+1",
          checked: currentView === "list",
          onSelect: () => viewMode.set("list"),
        },
        {
          label: "图标网格视图",
          shortcut: "mod+2",
          checked: currentView === "grid",
          onSelect: () => viewMode.set("grid"),
        },
        { type: "separator" },
        {
          label: isDual ? "切换为单栏模式" : "切换为 TC 双栏模式",
          shortcut: "mod+\\",
          onSelect: () => layoutMode.update((m) => (m === "dual" ? "single" : "dual")),
        },
        {
          label: "互换左右栏",
          shortcut: "mod+u",
          disabled: !isDual,
          onSelect: swapPanes,
        },
        { type: "separator" },
        {
          label: "显示隐藏文件",
          shortcut: "mod+.",
          checked: hiddenShown,
          onSelect: () => {
            showHidden.update((v) => !v);
            void Promise.all([refreshPane("left"), refreshPane("right")]);
          },
        },
      ],
    },
    {
      label: "传输",
      submenu: [
        {
          label: "复制到对面栏",
          shortcut: "f5",
          onSelect: () => void transferAcrossPanes("copy"),
        },
        {
          label: "移动到对面栏",
          shortcut: "f6",
          onSelect: () => void transferAcrossPanes("move"),
        },
        { type: "separator" },
        {
          label: "上传后校验 SHA-256",
          checked: hashEnabled,
          onSelect: () => verifyHash.update((v) => !v),
        },
        {
          label: queueOpen ? "收起传输队列" : "展开传输队列",
          onSelect: () => transferQueueOpen.update((v) => !v),
        },
      ],
    },
    {
      label: "设备",
      submenu: [
        {
          label: "重新扫描 USB 设备",
          shortcut: "mod+r",
          onSelect: () => void bootApp(),
        },
        {
          label: "刷新当前目录",
          onSelect: () => void Promise.all([refreshPane("left"), refreshPane("right")]),
        },
        { type: "separator" },
        {
          label: "查看诊断快照…",
          shortcut: "mod+d",
          onSelect: () => void openDiagnostics(),
        },
        {
          label: "导出诊断 JSON…",
          onSelect: () => void exportDiagnosticsFile(),
        },
      ],
    },
  ];
}

export function installAppMenus(): void {
  if (!isAvailable) return;
  effect(() => {
    Menu.setApplicationMenu(buildAppMenus());
  });
}
