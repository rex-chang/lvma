// 主题令牌：深/浅两套中性色 + 四个强调色，数值与 design-demos/mule-ui-spec.md 一致。
import { setColorScheme, signal, Storage } from "nsh";

export type ThemeMode = "dark" | "light";
export type AccentName = "sky" | "emerald" | "amber" | "graphite";

export interface Theme {
  mode: ThemeMode;
  accentName: AccentName;
  winBg: string;
  chrome: string;
  tabbarBg: string;
  surface: string;
  surfaceDim: string;
  elev: string;
  elevHover: string;
  text: string;
  text2: string;
  text3: string;
  border: string;
  borderStrong: string;
  rowLine: string;
  rowHover: string;
  accent: string;
  accentFg: string;
  accentSoft: string;
  accentLine: string;
  rowSel: string;
  rowSelDim: string;
  ok: string;
  warn: string;
  warnBg: string;
  warnBorder: string;
  warnText: string;
  danger: string;
  iconFolder: string;
  iconEpub: string;
  iconPdf: string;
  iconMobi: string;
}

interface AccentColors {
  accent: string;
  soft: string;
  line: string;
  rowSel: string;
}

const DARK_ACCENTS: Record<AccentName, AccentColors> = {
  sky: { accent: "#38bdf8", soft: "rgba(56,189,248,0.14)", line: "rgba(56,189,248,0.45)", rowSel: "rgba(56,189,248,0.17)" },
  emerald: { accent: "#34d399", soft: "rgba(52,211,153,0.15)", line: "rgba(52,211,153,0.45)", rowSel: "rgba(52,211,153,0.16)" },
  amber: { accent: "#f59e0b", soft: "rgba(245,158,11,0.15)", line: "rgba(245,158,11,0.45)", rowSel: "rgba(245,158,11,0.17)" },
  graphite: { accent: "#94a3b8", soft: "rgba(148,163,184,0.16)", line: "rgba(148,163,184,0.45)", rowSel: "rgba(148,163,184,0.18)" },
};

const LIGHT_ACCENTS: Record<AccentName, AccentColors> = {
  sky: { accent: "#0284c7", soft: "rgba(2,132,199,0.10)", line: "rgba(2,132,199,0.45)", rowSel: "rgba(2,132,199,0.12)" },
  emerald: { accent: "#059669", soft: "rgba(5,150,105,0.10)", line: "rgba(5,150,105,0.45)", rowSel: "rgba(5,150,105,0.12)" },
  amber: { accent: "#d97706", soft: "rgba(217,119,6,0.10)", line: "rgba(217,119,6,0.45)", rowSel: "rgba(217,119,6,0.12)" },
  graphite: { accent: "#475569", soft: "rgba(71,85,105,0.10)", line: "rgba(71,85,105,0.45)", rowSel: "rgba(71,85,105,0.12)" },
};

const DARK_BASE = {
  winBg: "#1c1d21",
  chrome: "#23252a",
  tabbarBg: "#18191d",
  surface: "#1e2025",
  surfaceDim: "#191b20",
  elev: "#282b31",
  elevHover: "#32363f",
  text: "#eceef2",
  text2: "#a0a6b3",
  text3: "#6e7585",
  border: "#2e3138",
  borderStrong: "#3b3f49",
  rowLine: "rgba(255,255,255,0.035)",
  rowHover: "rgba(255,255,255,0.045)",
  accentFg: "#08121a",
  rowSelDim: "rgba(255,255,255,0.065)",
  ok: "#34d399",
  warn: "#fbbf24",
  warnBg: "#2c2314",
  warnBorder: "#5e471c",
  warnText: "#fde68a",
  danger: "#f87171",
  iconFolder: "#60a5fa",
  iconEpub: "#34d399",
  iconPdf: "#fb923c",
  iconMobi: "#a78bfa",
};

const LIGHT_BASE = {
  winBg: "#f5f6f8",
  chrome: "#eceef2",
  tabbarBg: "#e7e9ee",
  surface: "#ffffff",
  surfaceDim: "#f9fafb",
  elev: "#ffffff",
  elevHover: "#f3f4f6",
  text: "#18181b",
  text2: "#52525b",
  text3: "#71717a",
  border: "#dcdde2",
  borderStrong: "#c8cbd2",
  rowLine: "#f1f2f5",
  rowHover: "#f4f6f9",
  accentFg: "#ffffff",
  rowSelDim: "rgba(0,0,0,0.045)",
  ok: "#16a34a",
  warn: "#b45309",
  warnBg: "#fffbeb",
  warnBorder: "#fcd34d",
  warnText: "#78350f",
  danger: "#dc2626",
  iconFolder: "#2563eb",
  iconEpub: "#0f766e",
  iconPdf: "#c2410c",
  iconMobi: "#4f46e5",
};

export function buildTheme(mode: ThemeMode, accentName: AccentName): Theme {
  const base = mode === "dark" ? DARK_BASE : LIGHT_BASE;
  const acc = (mode === "dark" ? DARK_ACCENTS : LIGHT_ACCENTS)[accentName];
  return {
    mode,
    accentName,
    ...base,
    accent: acc.accent,
    accentSoft: acc.soft,
    accentLine: acc.line,
    rowSel: acc.rowSel,
  };
}

export const theme = signal<Theme>(buildTheme("dark", "sky"));

const THEME_KEY = "mule.theme";
const ACCENT_KEY = "mule.accent";
const ACCENTS: AccentName[] = ["sky", "emerald", "amber", "graphite"];

/** 启动时读回上次的主题与强调色；读不到或值不认识就用默认（深色 + 冰蓝）。 */
export async function loadThemePrefs() {
  try {
    const mode = await Storage.getItem(THEME_KEY);
    const accent = await Storage.getItem(ACCENT_KEY);
    const parsedMode = mode === "light" || mode === "dark" ? mode : null;
    const parsedAccent = ACCENTS.includes(accent as AccentName) ? (accent as AccentName) : null;
    if (parsedMode || parsedAccent) {
      theme.set(buildTheme(parsedMode ?? theme().mode, parsedAccent ?? theme().accentName));
    }
  } catch {
    // 存储不可用时保持默认
  }
  setColorScheme(theme().mode);
}

export function setThemeMode(mode: ThemeMode) {
  theme.set(buildTheme(mode, theme().accentName));
  setColorScheme(mode);
  void Storage.setItem(THEME_KEY, mode).catch(() => {});
}

export function setAccent(accentName: AccentName) {
  theme.set(buildTheme(theme().mode, accentName));
  void Storage.setItem(ACCENT_KEY, accentName).catch(() => {});
}

export function toggleThemeMode() {
  setThemeMode(theme().mode === "dark" ? "light" : "dark");
}
