# Frontend Quality, Packaging & Release Guidelines

> UX baselines, macOS packaging discipline, and open-source release hygiene for `lvma`.

---

## 1. Desktop File Manager UX Baseline

Before considering any file-manager UI iteration complete, verify all 7 core desktop expectations:
1. **Icon-first toolbar** (no walls of text buttons; unified 1.5px SVG icons with tooltips/shortcuts).
2. **Native macOS Menu Bar** (`Menu.setApplicationMenu`) housing low-frequency toggles and diagnostics.
3. **Right-click Context Menu** differentiating Mac local vs. device entries, and item vs. blank-area clicks.
4. **Single & Batch Rename** (`Enter` for single inline/modal rename; `⌘⇧R` for multi-rename with live diff & conflict blocking).
5. **Editable Address Bar** (`⌘L` or click path pill to type/paste any local or `/Volumes/*` path).
6. **List + Icon Grid views** (`⌘1` / `⌘2`) and **Single + TC Dual-Pane** (`⌘\`) with `Tab` / `F5`–`F8`.
7. **Internal & External Drag-and-Drop** (rows → subfolders, rows → volume/folder tabs, cross-pane drag, and Finder → app upload).

---

## 2. Atomic macOS Packaging & Icon Embedding

`nsh package --target macos` does not automatically copy `assets/lvma.icns` into `Contents/Resources/` or write `CFBundleIconFile` into `Info.plist`. Always run packaging, icon embedding, and signing as one atomic chain:

```sh
cd apps/lvma
nsh package --target macos
cp assets/lvma.icns .nsh/out/lvma.app/Contents/Resources/lvma.icns
/usr/libexec/PlistBuddy -c "Add :CFBundleIconFile string lvma.icns" .nsh/out/lvma.app/Contents/Info.plist
codesign --force --deep --sign - .nsh/out/lvma.app
```

For public notarized builds, use `Developer ID Application`, `--options runtime --timestamp`, and `entitlements.plist` with `com.apple.security.cs.allow-jit = true` (required for QuickJS JIT).

---

## 3. UI Entry Removal vs. Feature Removal

When a request asks to remove or hide a UI element (e.g. a toolbar pill or status button), **explicitly distinguish** between:
- Hiding only that specific toolbar entry while keeping the underlying feature & menu bar entry intact; vs.
- Deleting the feature and all entry points entirely.

Clarify before deleting menu entries or backing modals if ambiguous.

---

## 4. Open-Source Sanitization Gate

Before committing public docs, screenshots, or demo fixtures:
- Use only synthetic/generic filenames (no copyrighted book titles, real author names, personal `/Volumes/*` names, or real device serial numbers).
- Run a quick `grep` check on `README.md` and `docs/` for local usernames (`/Users/...`), personal volume names, and real device serials.
