# Backend & Native Bridge Quality Guidelines (`mule-engine` / `mule-native`)

> Battle-tested engineering rules derived from real macOS MTP device and Native Shell (`nsh-core`) issues in `mule`.

---

## 1. Cross-Boundary 64-bit Identifiers (Rust ↔ JS)

**Rule:** Every `u64` / `i64` identifier crossing the `mule-native` (`nsh-core`) ↔ JavaScript boundary **MUST** be serialized as a decimal `String`, never a JS `number`.

**Why:** JavaScript `number` is IEEE-754 `f64` with only 53 bits of integer precision (`Number.MAX_SAFE_INTEGER = 9_007_199_254_740_991`). Real macOS USB `location_id` values (e.g. ONYX BOOX `13429430597423080090`) exceed $2^{53} - 1$ and silently lose lower bits when round-tripped through JS, causing `connect()` to fail with `DeviceAbsent`.

```rust
// GOOD: apps/mule/ext/mule-native/src/bridge.rs
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct DeviceView {
    pub location_id: String, // decimal u64 string
    pub serial: Option<String>,
    pub manufacturer: Option<String>,
    pub model: Option<String>,
}
```

**Forbidden:** Passing `location_id: u64` directly in `#[derive(JsObject)]` structs or `#[module]` method arguments.

---

## 2. Single-Instance Enforcement for Exclusive Hardware

**Rule:** Any desktop app claiming exclusive USB/MTP interfaces **MUST** enforce an OS-level single-instance lock in native Rust (`std::fs::File::try_lock()`), activating the primary instance (`open -b com.mule.app`) and exiting cleanly if lock acquisition fails.

- **Test bypass:** Skip locking when `MULE_TEST_VIRTUAL=1` so automated tests never block each other.
- **Keep lock handle alive:** Store the locked `File` in a process-lifetime `OnceLock<Mutex<Option<File>>>` so the OS automatically releases the lock on exit or crash.

---

## 3. Virtual Device Test Fixtures (PRD N2)

**Rule:** Automated tests MUST use virtual devices (`mtp-rs` `virtual-device`) and isolated temp directories. Never touch real USB devices, real `~/`, or `ptpcamerad`.

**Common Mistake:** Hardcoding `location_id: 0` when constructing `DeviceKey`. `register_virtual_device(&config)` dynamically assigns `info.location_id` — always consume its returned `MtpDeviceInfo`:

```rust
// GOOD: apps/mule/ext/mule-native/src/virtual_fixture.rs
let info = mtp_rs::virtual_device::register_virtual_device(&fixture_config(&base));
let device = DeviceInfo::new(
    DeviceKey {
        location_id: info.location_id,
        serial: info.serial_number.or_else(|| Some(VIRTUAL_SERIAL.to_string())),
    },
    info.manufacturer,
    info.product,
);
```

---

## 4. macOS `/Volumes` External Drive Filtering

**Rule:** When enumerating mounted external drives under `/Volumes`, always exclude:
1. Symlinks pointing to `/` (the macOS boot volume, e.g. `Macintosh HD`).
2. Dotfiles (`.` prefix) and macOS reserved system volumes: `Recovery`, `Preboot`, `VM`, `Update`, `Macintosh HD`, `Macintosh HD - Data`.

---

## 5. Workspace Rust Lint Discipline

All crates (`crates/mule-engine`, `apps/mule/ext/mule-native`) enforce:
- `unwrap_used = "deny"`, `expect_used = "deny"`, `panic = "deny"`
- `todo = "deny"`, `unimplemented = "deny"`, `dbg_macro = "deny"`
- `print_stdout = "deny"`, `print_stderr = "deny"`

All fallible bridge calls MUST return `Result<T, String>` with actionable user-facing messages.
