// 格式化：字节、日期、类型、图标、截断与失败文案。
import type { DeviceTimestamp, Failure, FailureKind } from "./types";
import type { Theme } from "./theme";

export type Kind = "folder" | "pdf" | "epub" | "mobi" | "image" | "other";

// 与 macOS Finder 一致：按 1000 进制显示，设备报告的字节数换算后和系统界面一致。
const KB = 1000;
const MB = KB * 1000;
const GB = MB * 1000;

export function kindOf(name: string, isFolder: boolean): Kind {
  if (isFolder) return "folder";
  const dot = name.lastIndexOf(".");
  const ext = dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
  if (ext === "pdf") return "pdf";
  if (ext === "epub") return "epub";
  if (ext === "mobi" || ext === "azw3") return "mobi";
  if (ext === "png" || ext === "jpg" || ext === "jpeg" || ext === "gif" || ext === "webp" || ext === "heic") return "image";
  return "other";
}

export function formatBytes(bytes: number): string {
  if (bytes >= GB) return `${(bytes / GB).toFixed(2)} GB`;
  if (bytes >= MB) return `${(bytes / MB).toFixed(1)} MB`;
  if (bytes >= KB) return `${Math.round(bytes / KB)} KB`;
  return `${bytes} B`;
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}

export function formatDeviceTime(t: DeviceTimestamp | null): string {
  if (!t) return "—";
  return `${pad2(t.month)}-${pad2(t.day)} ${pad2(t.hour)}:${pad2(t.minute)}`;
}

export function formatHostTime(ms: number | null): string {
  if (!ms) return "—";
  const d = new Date(ms);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

// 以“一个汉字宽”为 1 个单位估算宽度，行内超长名字用省略号收尾（macOS 目标不支持 numberOfLines）。
export function clipText(text: string, maxUnits: number): string {
  let units = 0;
  let out = "";
  for (const ch of text) {
    const wide = ch.codePointAt(0)! > 0x2e7f;
    units += wide ? 1 : 0.55;
    if (units > maxUnits) return `${out}…`;
    out += ch;
  }
  return out;
}

export function storageLabel(description: string, full: boolean): string {
  if (description === "内部共享存储空间") return full ? description : "内置";
  if (description.length <= 6) return description;
  return full ? description : `${description.slice(0, 6)}…`;
}

const SHAPES: Record<Kind, string> = {
  folder: "<path d='M1.5 4.2c0-.7.5-1.2 1.2-1.2h3.4l1.5 1.6h6.4c.7 0 1.2.5 1.2 1.2v6.1c0 .7-.5 1.2-1.2 1.2H2.7c-.7 0-1.2-.5-1.2-1.2z'/>",
  pdf: "<path d='M3.2 1.6h6.2l3.4 3.4v9.4H3.2z'/><path d='M9.4 1.6v3.4h3.4' fill='none' stroke='rgba(0,0,0,.35)' stroke-width='.9'/>",
  epub: "<path d='M8 2.2l5.6 5.6L8 13.4 2.4 7.8z'/>",
  mobi: "<rect x='2.4' y='2.2' width='11.2' height='11.2' rx='2.6'/>",
  image: "<rect x='1.8' y='2.4' width='12.4' height='11.2' rx='1.8'/><circle cx='5.6' cy='6.2' r='1.3' fill='rgba(255,255,255,.75)'/>",
  other: "<path d='M3.2 1.6h6.2l3.4 3.4v9.4H3.2z'/>",
};

export function iconUri(kind: Kind, t: Theme): string {
  const color =
    kind === "folder" ? t.iconFolder
    : kind === "epub" ? t.iconEpub
    : kind === "pdf" ? t.iconPdf
    : kind === "mobi" ? t.iconMobi
    : t.text3;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='${color}'>${SHAPES[kind]}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export function baseName(path: string): string {
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  const slash = trimmed.lastIndexOf("/");
  return slash < 0 ? trimmed : trimmed.slice(slash + 1);
}

export function failureText(f: Failure): string {
  const kind: FailureKind = f.kind;
  if (typeof kind === "object" && "OccupiedByApp" in kind) {
    return `设备正被 ${kind.OccupiedByApp.holder || "别的程序"} 占用，请退出后再试。`;
  }
  switch (kind) {
    case "DeviceAbsent":
      return "设备不在了，请检查数据线或重新插入。";
    case "DaemonHoldsDevice":
      return "系统的照相机守护进程占着设备。先退出「照片」等应用，或结束 ptpcamerad 后重试连接；驴马不会替你停用系统进程。";
    case "NotFileTransferMode":
      return "设备连着，但没在提供文件传输。请在设备下拉通知栏点 USB 选项，选择「文件传输」。";
    case "StorageFull":
      return "设备存储空间不够了。";
    case "DeviceRefused":
      return "设备拒绝了这个操作。";
    case "Cancelled":
      return "已取消。";
    case "Disconnected":
      return "会话断开了，请在设备重新连接后重试。";
    case "TimedOut":
      return "设备迟迟没有响应。";
    case "LocalIo":
      return "读写本机文件失败。";
    case "NameConflict":
      return "目标已有同名条目。";
    case "InvalidName":
      return "名字不合法：不能为空、不能含路径分隔符、不能超过 254 个字符。";
    default:
      return f.detail || "引擎内部出错。";
  }
}
