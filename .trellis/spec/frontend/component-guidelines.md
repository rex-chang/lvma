# Frontend Component Guidelines (Native Shell `nsh` v0.11.1 · macOS)

> Concrete rules learned from building and testing `apps/mule` on macOS AppKit with Native Shell (`nsh` v0.11.1).

---

## 1. Fine-Grained Reactivity & Conditional Mounting

**Rule:** Native Shell components run **once** on mount (SolidJS-style fine-grained reactivity). Conditional modals, overlays, and mode branches **MUST** be wrapped in a parent reactive closure `{() => cond() ? <Comp /> : null}`.

```tsx
// GOOD: apps/mule/App.tsx
{() => (diagnosticsOpen() ? <DiagnosticsModal /> : null)}
{() => (batchRenameOpen() ? <BatchRenameModal /> : null)}
```

**Forbidden:** Mounting `<DiagnosticsModal />` unconditionally and relying on `if (!diagnosticsOpen()) return null;` inside the child component — that check only runs once at initial mount and will never re-render when the signal flips to `true`.

---

## 2. Synchronous `mount(App)` & Fullscreen Workaround

1. **Always call `mount(App)` synchronously at module top level.** Never defer `mount(App)` behind an `await` (e.g. `await MuleBridge.acquireSingleInstance()`), which causes a blank/black first frame in release builds. Run async boot/single-instance checks right after `mount(App)`.
2. **macOS Fullscreen Space & Dock reopen black-screen rules (`nsh` v0.11.1+):**
   - Always set `sizeToContent={false}` on `<Window>`, and intercept `e.mode === "fullScreen"` in `onModeChange` to switch to `mainWindowRef?.setMode("maximized")` until upstream `nsh-platform-macos` fixes Fullscreen Space occlusion redraw.
   - Use **`nsh` v0.11.1+** (v0.11.0 had regression #7599 / fixed in #7582 & #7709 where clicking the Dock icon while the app's `<Window>` was hidden/minimized/closed surfaced the blank black 1200×800 host window).
   - Set `closeOnPress={false}` + `onClosePress={() => mainWindowRef?.hide()}` on the main `<Window>`, and call `mainWindowRef?.show(); mainWindowRef?.focus();` inside `Application.on("reopen")` / `Application.on("secondInstance")` so closing the window hides rather than destroys it.

---

## 3. Unsupported macOS Props & Visual-Width Truncation

- **Never use `numberOfLines` or `pointerEvents`** on NSH macOS views (unsupported props in v0.11.0).
- **CJK visual-width truncation:** Never truncate Chinese/CJK filenames by `string.length` alone inside fixed-height list rows — CJK characters are ~2x wider than ASCII and will wrap into 2 cramped lines.
  - Always use `truncateMiddleVisual(text, maxUnits)` (CJK = 2 units, ASCII = 1 unit) computed dynamically from live `windowSize().width` and `layoutMode()`.
  - Set `overflow: "hidden"` on fixed-height (`28px`) row containers.

---

## 4. Dynamic Overlay & Context Menu Positioning

**Rule:** Never hardcode default window dimensions (like `780` or `340`) to clamp floating menus or popovers.

- Track live content dimensions in `windowSize` via the root `<View onLayout={(e) => windowSize.set(e.bounds.size)}>`.
- Compute menu height from actual row/divider counts, clamp `x` against `winW - menuWidth - 8`, and flip upward (`menu.y - menuHeight`) when `menu.y + menuHeight > winH - 8`.

---

## 5. Drag-and-Drop Event Targets

- Attach `onDrop` / `onDragEnter` / `onDragLeave` to `<View>` containers (not `<Button>`, whose `ButtonProps` does not accept `onDrop`).
- Keep list `<View>` items draggable via `dragValue` + `dragPreview` and highlight folder rows on drag hover.
