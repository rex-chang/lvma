<p align="center">
  <img src="docs/images/icon.png" width="96" height="96" alt="Mule icon" />
</p>

<h1 align="center">Mule (骡子)</h1>

<p align="center">
  A native macOS MTP file manager — built purely for fast, reliable file hauling
</p>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/rex-chang/mule/actions/workflows/ci.yml"><img src="https://github.com/rex-chang/mule/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/rex-chang/mule/releases"><img src="https://img.shields.io/github/v/release/rex-chang/mule?style=flat-square&color=0284c7" alt="Release" /></a>
  <img src="https://img.shields.io/badge/platform-macOS-18181b?style=flat-square" alt="macOS" />
  <img src="https://img.shields.io/badge/engine-Rust-c2410c?style=flat-square" alt="Rust" />
  <img src="https://img.shields.io/badge/license-MIT-0284c7?style=flat-square" alt="MIT License" />
</p>

<p align="center">
  <img src="docs/images/screenshot-dual-dark.png" width="880" alt="Mule dual-pane dark workspace" />
</p>

---

## Why Mule?

Moving ebooks, comics, and large files over USB (MTP) between macOS and **BOOX e-readers** or **Android devices** has always been rough: bloated windows that demand fullscreen, missing in-device move/rename operations, and silent failures when `ptpcamerad` or another app holds the USB interface.

**Mule (骡子)** is a native macOS MTP file manager with a clean separation between its pure-Rust engine and native AppKit UI:

- **Compact & focused out of the box**: Default `1024 × 640` window with zero wasted sidebars, keeping long filenames and CJK book titles legible without going fullscreen.
- **Single-pane / Total Commander dual-pane (`⌘\`)**: Pair **Mac local folders**, **external drives / SD readers (`/Volumes/*`)**, and **multiple MTP storages** side by side. Use `Tab` to switch panes, `F5` to copy, and `F6` to move.
- **Multi-storage tabs + editable address bar**: Every device storage (Internal Storage, SD card, etc.) shows free space and a usage bar; click the path bar or press `⌘L` to jump directly to any local path (e.g. `/Volumes/MySSD`).
- **Complete drag-and-drop workflow**: Drag items into subfolders, onto storage or quick-folder tabs, across panes, or straight from Finder to stream-upload files and entire directory trees.
- **>4 GB streaming transfers & inline conflict resolution**: Stream files over 4 GB in either direction with safe cancellation and no partial leftovers. Name conflicts appear inline at the bottom bar (**Keep Both / Overwrite / Skip + Apply to All**) without blocking modal dialogs.
- **Multi-Rename (`⌘⇧R`)**: Find & replace, prefix/suffix, and sequential numbering with live side-by-side preview and automatic duplicate/conflict detection.
- **Single-instance lock & USB diagnostics**: Prevents duplicate instances from fighting over the exclusive MTP interface; built-in **Device → Diagnostics Snapshot (`⌘D`)** with JSON export helps pinpoint occupied interfaces or wrong USB modes.

---

## Screenshots

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/screenshot-batch-rename.png" alt="Batch Rename live preview" />
      <p align="center"><sub>Multi-Rename (⌘⇧R): Find & replace, affix, and numbering with live preview & conflict detection</sub></p>
    </td>
    <td width="50%">
      <img src="docs/images/screenshot-light-grid.png" alt="Light theme and icon grid view" />
      <p align="center"><sub>Icon grid view (⌘2) and inline conflict bar (Dark & Light Graphite themes)</sub></p>
    </td>
  </tr>
</table>

---

## Usage

### 1. Install & Connect
- **Requirements**: macOS 14.0+ (Apple Silicon or Intel).
- **Download**: Grab the latest `.dmg` or `.zip` from [GitHub Releases](https://github.com/rex-chang/mule/releases) (or the latest `package-macos` artifact from [GitHub Actions](https://github.com/rex-chang/mule/actions/workflows/ci.yml)), drag **`Mule.app`** into **`/Applications`**, or build from source via [docs/development.md](docs/development.md).
- **Installing an unnotarized (ad-hoc signed) build**: CI builds are ad-hoc signed (`--sign -`) without Apple notarization, so macOS Gatekeeper may block the first launch with *"Mule is damaged and can't be opened"* or *"Apple could not verify Mule is free of malware"*. After copying `Mule.app` to `/Applications`, clear the quarantine flag once in Terminal:
  ```sh
  xattr -cr /Applications/Mule.app
  ```
  Then open **Mule** from `/Applications` normally (you only need to do this once after installing or updating). If macOS still prompts, open **System Settings → Privacy & Security** and click **Open Anyway**.
- **Connect your device**: Plug in your e-reader or Android phone with a data-capable USB cable, switch USB mode to **File Transfer (MTP)** on the device, and Mule will automatically detect and list all available storages.
- **Interface occupied?**: MTP interfaces can only be claimed by one process at a time. Quit OpenMTP, Android File Transfer, or Image Capture, or open **Device → Diagnostics Snapshot (`⌘D`)** from the menu bar to inspect the holder process.

### 2. Everyday Workflows
- **Switch locations**: Use the top storage tab strip in each pane to switch between `Mac`, external volumes (`/Volumes/*`), and MTP storages; click the address bar or press `⌘L` to type/paste any local path.
- **Move & copy files**:
  - **Drag & drop**: Drop onto subfolders, storage/quick-folder tabs, or the opposite pane; drag files or folders from Finder directly into a pane to upload.
  - **Keyboard (TC-style)**: Press `Tab` to switch active pane, `F5` to copy across, and `F6` to move across.
- **Organize**: Press `Enter` to rename, `⌘⇧R` for batch rename, `⌘K` to quick-move to any storage/folder, `Space` for Quick Look, or right-click for the full context menu (including "Reveal in Finder" for local items).

### 3. Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `⌘\` | Toggle Single-pane / Dual-pane layout |
| `⌘1` / `⌘2` | Switch List view / Icon Grid view |
| `Tab` | Switch active pane in dual-pane mode |
| `F5` / `F6` | Copy / Move selection to opposite pane |
| `F7` / `⌘⇧N` | New folder |
| `F8` / `⌘⌫` | Delete selection |
| `Enter` | Rename selected item |
| `⌘⇧R` | Batch Rename (Multi-Rename) |
| `⌘K` | Quick Move to any storage / folder |
| `⌘L` | Edit local address bar path |
| `Space` | Quick Look preview |
| `⌘↑` | Go up one folder |
| `⌘.` | Toggle hidden files (dotfiles) |
| `⌘F` | Filter current pane |
| `⌘U` | Swap left and right panes |
| `⌘D` | Open device & USB diagnostics snapshot |
| `Esc` | Close active overlay / cancel path editing |

---

## Repository Structure

| Path | Description |
|---|---|
| [`crates/mule-engine`](crates/mule-engine) | Pure-Rust MTP core engine: sessions, directory listing, streaming transfers, cross-storage moves, thumbnails, and diagnostics (UI-agnostic) |
| [`apps/mule`](apps/mule) | macOS desktop app ([Native Shell](https://nsh.dev) + TSX UI, native Rust bridge in `ext/mule-native`); active development & CI target |
| [`crates/mule-app`](crates/mule-app) | Legacy implementation / reference code (intentionally keeps Bundle ID `dev.mule.app` separate from `com.mule.app`) |
| [`scripts/release-macos.sh`](scripts/release-macos.sh) | Local macOS signing, Apple notarization, and `.zip`/`.dmg` release script |
| [`design-demos`](design-demos) | Split Graphite UI specification (`mule-ui-spec.md`), interactive high-fidelity prototype, and icon assets |
| [`docs/development.md`](docs/development.md) | Developer guide: building from source, virtual-device E2E tests, macOS packaging, signing, and notarization |

---

## Building from Source

Requires **macOS 14.0+ (Apple Silicon / Intel)**, **Rust 1.90+**, and **[nsh](https://nsh.dev) v0.11.1**:

```sh
# 1. Run pure-Rust engine tests (virtual device only; never touches real USB or system services)
cargo test -p mule-engine

# 2. Type-check and run headless virtual-device E2E UI tests
cd apps/mule
nsh check
MULE_TEST_VIRTUAL=1 nsh test

# 3. Run in dev mode or package a local ad-hoc signed macOS .app
nsh run --target macos
nsh package --target macos --sign -
```

`nsh package --target macos --sign -` automatically converts `design-demos/icons/mule-icon-1024.png` (configured in `apps/mule/nsh.json`) into `AppIcon.icns`, bundles it into `Mule.app`, and applies an ad-hoc signature. For Developer ID signing, Hardened Runtime entitlements, and Apple notarization, see [docs/development.md](docs/development.md) and [scripts/release-macos.sh](scripts/release-macos.sh).

---

## License

Source code is licensed under the [MIT License](LICENSE).

> The "Mule" / "骡子" names, app icons, and branding assets are excluded from the MIT License; see [NOTICE](NOTICE) for full details.

## Distribution

App Store builds use the publisher's own signing, icons, and Bundle ID (`com.mule.app`). GitHub Actions `package-macos` artifacts are ad-hoc signed (`--sign -`) and unnotarized test builds; official GitHub Releases are signed with Developer ID and notarized by Apple before publishing (see [docs/development.md](docs/development.md)).
