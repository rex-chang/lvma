export type RenameMode = "replace" | "affix" | "sequence";

export type RenameRule =
  | { mode: "replace"; find: string; replaceWith: string }
  | { mode: "affix"; prefix: string; suffix: string }
  | { mode: "sequence"; template: string; start: number; padding: number };

export interface RenamePreviewRow {
  key: string;
  oldName: string;
  newName: string;
  isChanged: boolean;
  isConflict: boolean;
}

function splitName(name: string, isFolder: boolean): { stem: string; ext: string } {
  if (isFolder) return { stem: name, ext: "" };
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return { stem: name, ext: "" };
  return { stem: name.slice(0, dot), ext: name.slice(dot) };
}

function isInvalidName(name: string): boolean {
  const trimmed = name.trim();
  if (trimmed.length === 0) return true;
  if (trimmed === "." || trimmed === "..") return true;
  if (name.includes("/") || name.includes("\\") || name.includes("\0")) return true;
  return false;
}

export function computeBatchRename(
  items: Array<{ key: string; name: string; isFolder: boolean }>,
  rule: RenameRule,
  existingNames: string[] = [],
): RenamePreviewRow[] {
  const drafts = items.map((item, index) => {
    const { stem, ext } = splitName(item.name, item.isFolder);
    let nextStem = stem;

    if (rule.mode === "replace") {
      if (rule.find.length > 0) {
        nextStem = stem.replaceAll(rule.find, rule.replaceWith);
      }
    } else if (rule.mode === "affix") {
      nextStem = `${rule.prefix}${stem}${rule.suffix}`;
    } else {
      const startNum = Number.isFinite(rule.start) ? Math.floor(rule.start) : 1;
      const padWidth = Number.isFinite(rule.padding) ? Math.max(0, Math.floor(rule.padding)) : 0;
      const numStr = String(startNum + index).padStart(padWidth, "0");
      nextStem = `${rule.template}${numStr}`;
    }

    const newName = `${nextStem}${ext}`;
    return {
      key: item.key,
      oldName: item.name,
      newName,
      isChanged: newName !== item.name,
    };
  });

  const counts = new Map<string, number>();
  for (const draft of drafts) {
    const normalized = draft.newName.toLowerCase();
    counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
  }
  // 目录里已有的名字（含未选中的条目）：改名目标不得与它们重名（自己原名除外）。
  const existing = new Set(existingNames.map((name) => name.toLowerCase()));

  return drafts.map((draft) => {
    const normalized = draft.newName.toLowerCase();
    const duplicate = (counts.get(normalized) ?? 0) > 1;
    const invalid = isInvalidName(draft.newName) || [...draft.newName.trim()].length > 254;
    const collidesWithExisting =
      existing.has(normalized) && normalized !== draft.oldName.toLowerCase();
    return {
      ...draft,
      isConflict: duplicate || invalid || collidesWithExisting,
    };
  });
}
