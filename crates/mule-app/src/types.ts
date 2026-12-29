// 引擎事件与数据的 JSON 形状（与 crates/mule-engine 的 serde 输出一致，字段名保持 snake_case）。

export interface DeviceKey {
  /** USB 位置号。u64 超出 JS 安全整数，桥接层以字符串传递。 */
  location_id: string;
  serial: string | null;
}

export interface DeviceInfo {
  key: DeviceKey;
  manufacturer: string | null;
  model: string | null;
}

export interface StorageInfo {
  id: number;
  description: string;
  free_bytes: number;
  total_bytes: number;
  is_writable: boolean;
}

export interface ObjectRef {
  storage_id: number;
  handle: number;
}

export interface DeviceTimestamp {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  offset_minutes: number | null;
}

export interface Entry {
  object: ObjectRef;
  name: string;
  is_folder: boolean;
  size: number;
  modified: DeviceTimestamp | null;
}

export interface SessionInfo {
  key: DeviceKey;
  storages: StorageInfo[];
}

export interface HostEntry {
  name: string;
  is_dir: boolean;
  size: number;
  modified_ms: number | null;
}

export interface HomeDir {
  name: string;
  path: string;
}

export type FailureKind =
  | "DeviceAbsent"
  | "DaemonHoldsDevice"
  | "NotFileTransferMode"
  | "DeviceRefused"
  | "StorageFull"
  | "Cancelled"
  | "Disconnected"
  | "TimedOut"
  | "LocalIo"
  | "NameConflict"
  | "InvalidName"
  | "Internal"
  | { OccupiedByApp: { holder: string } };

export interface Failure {
  kind: FailureKind;
  detail: string;
}

export interface DeleteReport {
  deleted: string[];
  remaining: string[];
  failure: Failure | null;
}

export type MoveRoute = "SameStorage" | "DeviceMove" | "DeviceCopy" | "HostRelay";

export type MoveOutcome =
  | { Moved: { route: MoveRoute; name: string } }
  | "Skipped"
  | { Failed: Failure };

export interface MoveReport {
  items: { name: string; outcome: MoveOutcome }[];
}

export type CopyRoute = "DeviceCopy" | "HostRelay";

export type CopyOutcome =
  | { Copied: { route: CopyRoute; name: string } }
  | "Skipped"
  | { Failed: Failure };

export interface CopyReport {
  items: { name: string; outcome: CopyOutcome }[];
}

export interface TransferProgress {
  transfer_id: number;
  file_index: number;
  file_count: number;
  file_name: string;
  file_bytes: number;
  file_total_bytes: number;
  total_bytes: number;
  grand_total_bytes: number;
  bytes_per_second: number;
}

export type ItemResult =
  | { Copied: { bytes: number } }
  | { Skipped: { reason: string } }
  | { Failed: Failure };

export type TransferOutcome = "Completed" | "Cancelled" | "Failed" | "Disconnected";

export interface TransferReport {
  transfer_id: number;
  outcome: TransferOutcome;
  items: { name: string; result: ItemResult }[];
}

export type SessionState = "Connecting" | "Ready" | { Disconnected: { reason: string } };

export type Event =
  | { DevicesChanged: { devices: DeviceInfo[] } }
  | { SessionChanged: { key: DeviceKey; state: SessionState } }
  | { StoragesChanged: { key: DeviceKey } }
  | { DirectoryChanged: { key: DeviceKey } }
  | { TransferProgress: TransferProgress }
  | { ConflictRaised: { request_id: number; item: string; existing_name: string } }
  | { ConflictResolved: { request_id: number; choice: string } }
  | { TransferFinished: TransferReport };

export type Verdict =
  | "NoDevice"
  | "NotFileTransferMode"
  | "Ready"
  | "DaemonHoldsDevice"
  | { OccupiedByApp: { holder: string } };

export interface DaemonStateInfo {
  is_running: boolean;
  runs: number;
  last_exit_code: number | null;
}

export interface UsbInterfaceInfo {
  name: string | null;
  class: number;
  subclass: number;
  protocol: number;
  owner: string | null;
}

export interface UsbDeviceInfo {
  vendor: string | null;
  product: string | null;
  vendor_id: number;
  product_id: number;
  location_id: string;
  is_hub: boolean;
  interfaces: UsbInterfaceInfo[];
}

export interface Diagnostics {
  generated_at_unix_ms: number;
  devices: DeviceInfo[];
  mtp_interface_owner: string | null;
  daemon: DaemonStateInfo;
  usb_devices: UsbDeviceInfo[];
  verdict: Verdict;
}
