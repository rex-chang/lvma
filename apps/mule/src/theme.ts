export type ThemeMode = "dark" | "light";
export type AccentKey = "sky" | "emerald" | "amber" | "graphite";

export interface ThemeTokens {
  winBg: string;
  chrome: string;
  tabbarBg: string;
  surface: string;
  surfaceDim: string;
  elev: string;
  elevHover: string;
  elevActive: string;
  menuBg: string;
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
  icFolder: string;
  icEpub: string;
  icPdf: string;
  icMobi: string;
}

interface AccentPalette {
  accent: string;
  accentFg: string;
  accentSoft: string;
  accentLine: string;
  rowSel: string;
  rowSelDim: string;
}

const DARK_BASE: Omit<ThemeTokens, keyof AccentPalette> = {
  winBg: "#1c1d21",
  chrome: "#23252a",
  tabbarBg: "#202227",
  surface: "#1e2025",
  surfaceDim: "#1a1c20",
  elev: "#282b31",
  elevHover: "#30343c",
  elevActive: "#3b404b",
  menuBg: "#26282e",
  text: "#eceef2",
  text2: "#a0a6b3",
  text3: "#727988",
  border: "#2e3138",
  borderStrong: "#3d414b",
  rowLine: "#262930",
  rowHover: "#252830",
  ok: "#34d399",
  warn: "#fbbf24",
  warnBg: "rgba(251, 191, 36, 0.12)",
  warnBorder: "rgba(251, 191, 36, 0.35)",
  warnText: "#fde68a",
  danger: "#f87171",
  icFolder: "#60a5fa",
  icEpub: "#34d399",
  icPdf: "#f87171",
  icMobi: "#c084fc",
};

const LIGHT_BASE: Omit<ThemeTokens, keyof AccentPalette> = {
  winBg: "#f5f6f8",
  chrome: "#eceef2",
  tabbarBg: "#f0f1f4",
  surface: "#ffffff",
  surfaceDim: "#f7f8fa",
  elev: "#ffffff",
  elevHover: "#eef0f4",
  elevActive: "#dfe3ea",
  menuBg: "#ffffff",
  text: "#18181b",
  text2: "#52525b",
  text3: "#71717a",
  border: "#dcdde2",
  borderStrong: "#c4c6ce",
  rowLine: "#eceef2",
  rowHover: "#f5f6f8",
  ok: "#16a34a",
  warn: "#b45309",
  warnBg: "rgba(180, 83, 9, 0.08)",
  warnBorder: "rgba(180, 83, 9, 0.28)",
  warnText: "#92400e",
  danger: "#dc2626",
  icFolder: "#2563eb",
  icEpub: "#16a34a",
  icPdf: "#dc2626",
  icMobi: "#7c3aed",
};

const DARK_ACCENTS: Record<AccentKey, AccentPalette> = {
  sky: {
    accent: "#38bdf8",
    accentFg: "#082f49",
    accentSoft: "rgba(56, 189, 248, 0.14)",
    accentLine: "rgba(56, 189, 248, 0.42)",
    rowSel: "rgba(56, 189, 248, 0.18)",
    rowSelDim: "rgba(56, 189, 248, 0.08)",
  },
  emerald: {
    accent: "#34d399",
    accentFg: "#052e16",
    accentSoft: "rgba(52, 211, 153, 0.14)",
    accentLine: "rgba(52, 211, 153, 0.42)",
    rowSel: "rgba(52, 211, 153, 0.18)",
    rowSelDim: "rgba(52, 211, 153, 0.08)",
  },
  amber: {
    accent: "#fbbf24",
    accentFg: "#451a03",
    accentSoft: "rgba(251, 191, 36, 0.14)",
    accentLine: "rgba(251, 191, 36, 0.42)",
    rowSel: "rgba(251, 191, 36, 0.18)",
    rowSelDim: "rgba(251, 191, 36, 0.08)",
  },
  graphite: {
    accent: "#94a3b8",
    accentFg: "#0f172a",
    accentSoft: "rgba(148, 163, 184, 0.16)",
    accentLine: "rgba(148, 163, 184, 0.45)",
    rowSel: "rgba(148, 163, 184, 0.20)",
    rowSelDim: "rgba(148, 163, 184, 0.09)",
  },
};

const LIGHT_ACCENTS: Record<AccentKey, AccentPalette> = {
  sky: {
    accent: "#0284c7",
    accentFg: "#ffffff",
    accentSoft: "rgba(2, 132, 199, 0.10)",
    accentLine: "rgba(2, 132, 199, 0.35)",
    rowSel: "rgba(2, 132, 199, 0.13)",
    rowSelDim: "rgba(2, 132, 199, 0.06)",
  },
  emerald: {
    accent: "#059669",
    accentFg: "#ffffff",
    accentSoft: "rgba(5, 150, 105, 0.10)",
    accentLine: "rgba(5, 150, 105, 0.35)",
    rowSel: "rgba(5, 150, 105, 0.13)",
    rowSelDim: "rgba(5, 150, 105, 0.06)",
  },
  amber: {
    accent: "#d97706",
    accentFg: "#ffffff",
    accentSoft: "rgba(217, 119, 6, 0.10)",
    accentLine: "rgba(217, 119, 6, 0.35)",
    rowSel: "rgba(217, 119, 6, 0.13)",
    rowSelDim: "rgba(217, 119, 6, 0.06)",
  },
  graphite: {
    accent: "#475569",
    accentFg: "#ffffff",
    accentSoft: "rgba(71, 85, 105, 0.10)",
    accentLine: "rgba(71, 85, 105, 0.35)",
    rowSel: "rgba(71, 85, 105, 0.13)",
    rowSelDim: "rgba(71, 85, 105, 0.06)",
  },
};

export function getTheme(mode: ThemeMode, accent: AccentKey): ThemeTokens {
  if (mode === "light") {
    return { ...LIGHT_BASE, ...LIGHT_ACCENTS[accent] };
  }
  return { ...DARK_BASE, ...DARK_ACCENTS[accent] };
}

export type ButtonFeedbackKind = "primary" | "danger" | "surface" | "ghost" | "row";

export const BTN_INTERACTIVE = {
  cursor: "pointer" as const,
  transitionProperty: "opacity, transform, background-color, border-color",
  transitionDuration: 80,
};

export function btnHoverStyle(t: ThemeTokens, kind: ButtonFeedbackKind = "surface") {
  switch (kind) {
    case "primary":
      return { opacity: 0.9 };
    case "danger":
      return { opacity: 0.9 };
    case "row":
      return { backgroundColor: t.accentSoft };
    case "ghost":
    case "surface":
    default:
      return { backgroundColor: t.elevHover };
  }
}

export function btnActiveStyle(t: ThemeTokens, kind: ButtonFeedbackKind = "surface") {
  switch (kind) {
    case "primary":
      return { opacity: 0.72, scale: 0.96 };
    case "danger":
      return { opacity: 0.72, scale: 0.96 };
    case "row":
      return { backgroundColor: t.rowSel, opacity: 0.88 };
    case "ghost":
      return { backgroundColor: t.elevActive, opacity: 0.84, scale: 0.95 };
    case "surface":
    default:
      return { backgroundColor: t.elevActive, opacity: 0.88, scale: 0.96 };
  }
}
