//! 界面语言：中文 / English，选择保存在 nsh Storage 里。
import { signal, Storage } from "nsh";

export type Lang = "zh" | "en";

const LANG_KEY = "lvma.lang";
export const lang = signal<Lang>("zh");

export function setLang(next: Lang): void {
  lang.set(next);
  void Storage.setItem(LANG_KEY, next).catch(() => {});
}

export function toggleLang(): void {
  setLang(lang() === "zh" ? "en" : "zh");
}

/** 按当前语言取字面量。在 JSX 里调用时会随 lang() 一起更新。 */
export function pick(zh: string, en: string): string {
  return lang() === "en" ? en : zh;
}

export async function loadLangPrefs(): Promise<void> {
  try {
    const saved = await Storage.getItem(LANG_KEY);
    if (saved === "zh" || saved === "en") lang.set(saved);
  } catch {
    // 读不到就用默认中文
  }
}
