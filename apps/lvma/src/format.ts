export type FileKind = "folder" | "epub" | "pdf" | "mobi" | "image" | "doc";

export type ToolbarIconName =
  | "single"
  | "dual"
  | "list"
  | "grid"
  | "eye"
  | "mkdir"
  | "move"
  | "trash"
  | "more"
  | "diag"
  | "search"
  | "chev"
  | "folder"
  | "doc"
  | "image";

const BYTES_PER_KB = 1024;
const BYTES_PER_MB = 1024 * 1024;
const BYTES_PER_GB = 1024 * 1024 * 1024;

export function kindOf(name: string, isFolder: boolean): FileKind {
  if (isFolder) return "folder";
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "doc";
  const ext = name.slice(dot + 1).toLowerCase();
  switch (ext) {
    case "epub":
      return "epub";
    case "pdf":
      return "pdf";
    case "mobi":
    case "azw":
    case "azw3":
      return "mobi";
    case "png":
    case "jpg":
    case "jpeg":
    case "gif":
    case "webp":
    case "heic":
    case "bmp":
      return "image";
    default:
      return "doc";
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0.0 B";
  if (bytes >= BYTES_PER_GB) return `${(bytes / BYTES_PER_GB).toFixed(1)} GB`;
  if (bytes >= BYTES_PER_MB) return `${(bytes / BYTES_PER_MB).toFixed(1)} MB`;
  if (bytes >= BYTES_PER_KB) return `${(bytes / BYTES_PER_KB).toFixed(1)} KB`;
  return `${Math.round(bytes)} B`;
}

function pad2(value: number): string {
  return String(Math.max(0, Math.floor(value))).padStart(2, "0");
}

export function formatTimestamp(
  ts?: { year: number; month: number; day: number; hour: number; minute: number } | null,
): string {
  if (!ts) return "—";
  return `${ts.year}-${pad2(ts.month)}-${pad2(ts.day)} ${pad2(ts.hour)}:${pad2(ts.minute)}`;
}

export function truncateMiddle(text: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  if (text.length <= maxChars) return text;
  if (maxChars <= 3) return text.slice(0, maxChars);
  const available = maxChars - 1;
  const head = Math.ceil(available * 0.6);
  const tail = available - head;
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`;
}

const ICON_PATHS: Record<ToolbarIconName, string> = {
  single: "<rect x='2.5' y='3' width='11' height='10' rx='1.5'/>",
  dual: "<rect x='2' y='3' width='12' height='10' rx='1.5'/><line x1='8' y1='3' x2='8' y2='13'/>",
  list: "<line x1='3' y1='4.5' x2='13' y2='4.5'/><line x1='3' y1='8' x2='13' y2='8'/><line x1='3' y1='11.5' x2='13' y2='11.5'/>",
  grid: "<rect x='2.5' y='2.5' width='4.5' height='4.5' rx='1'/><rect x='9' y='2.5' width='4.5' height='4.5' rx='1'/><rect x='2.5' y='9' width='4.5' height='4.5' rx='1'/><rect x='9' y='9' width='4.5' height='4.5' rx='1'/>",
  eye: "<path d='M1.5 8s2.5-4.2 6.5-4.2S14.5 8 14.5 8s-2.5 4.2-6.5 4.2S1.5 8 1.5 8Z'/><circle cx='8' cy='8' r='1.8'/>",
  mkdir: "<path d='M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.3 1.6h4.7A1.5 1.5 0 0 1 14 6.1v5.4a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5Z'/><line x1='8' y1='7' x2='8' y2='11'/><line x1='6' y1='9' x2='10' y2='9'/>",
  move: "<path d='M2.5 5.5h9'/><path d='M9 3l2.5 2.5L9 8'/><path d='M13.5 10.5h-9'/><path d='M7 8l-2.5 2.5L7 13'/>",
  trash: "<line x1='2.5' y1='4.5' x2='13.5' y2='4.5'/><path d='M6 4.5V3h4v1.5'/><path d='M4 4.5l.7 8.5a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9l.7-8.5'/><line x1='6.8' y1='7' x2='6.8' y2='11.2'/><line x1='9.2' y1='7' x2='9.2' y2='11.2'/>",
  more: "<circle cx='3.5' cy='8' r='1' fill='currentColor' stroke='none'/><circle cx='8' cy='8' r='1' fill='currentColor' stroke='none'/><circle cx='12.5' cy='8' r='1' fill='currentColor' stroke='none'/>",
  diag: "<polyline points='1.5,8.5 4.5,8.5 6.3,3.5 9.4,12.5 11.3,8.5 14.5,8.5'/>",
  search: "<circle cx='7' cy='7' r='4.2'/><line x1='10.2' y1='10.2' x2='13.5' y2='13.5'/>",
  chev: "<polyline points='5.5,3.5 10,8 5.5,12.5'/>",
  folder: "<path d='M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.3 1.6h4.7A1.5 1.5 0 0 1 14 6.1v5.4a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5Z'/>",
  doc: "<path d='M4 2h5.2L12.5 5.3V13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Z'/><polyline points='9,2 9,5.5 12.5,5.5'/>",
  image: "<rect x='2.5' y='3' width='11' height='10' rx='1.5'/><circle cx='5.8' cy='6.3' r='1.1'/><path d='M3.2 11.8l3.2-3.2 2.4 2.2 2-1.8 2 2.8'/>",
};

export function iconUriFor(name: string, color: string): string {
  const path = ICON_PATHS[name as ToolbarIconName] ?? ICON_PATHS.doc;
  const resolved = path.replaceAll("currentColor", color);
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 16 16' ` +
    `fill='none' stroke='${color}' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'>` +
    `${resolved}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
