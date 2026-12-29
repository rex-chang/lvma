// 引擎桥：把 mule-native 的 JSON 字符串转成有类型的结果。
import { Mule } from "mule-native";
import type {
  CopyReport,
  DeleteReport,
  DeviceInfo,
  DeviceKey,
  Entry,
  Event,
  Failure,
  HomeDir,
  HostEntry,
  MoveReport,
  ObjectRef,
  SessionInfo,
  StorageInfo,
} from "./types";

async function parse<T>(pending: Promise<string>): Promise<T> {
  return JSON.parse(await pending) as T;
}

function pairs(objects: ObjectRef[]): string {
  return JSON.stringify(objects.map((o) => [o.storage_id, o.handle]));
}

export const api = {
  devices: () => parse<DeviceInfo[]>(Mule.devices()),
  rescan: () => parse<DeviceInfo[]>(Mule.rescan()),
  connect: (k: DeviceKey) => parse<SessionInfo>(Mule.connect(k.location_id, k.serial)),
  disconnect: (k: DeviceKey) => Mule.disconnect(k.location_id, k.serial),
  storages: (k: DeviceKey) => parse<StorageInfo[]>(Mule.storages(k.location_id, k.serial)),
  list: (k: DeviceKey, storageId: number, handle: number, includeHidden: boolean) =>
    parse<Entry[]>(Mule.list(k.location_id, k.serial, storageId, handle, includeHidden)),
  createFolder: (k: DeviceKey, parent: ObjectRef, name: string) =>
    parse<ObjectRef>(Mule.createFolder(k.location_id, k.serial, parent.storage_id, parent.handle, name)),
  rename: (k: DeviceKey, object: ObjectRef, newName: string) =>
    Mule.rename(k.location_id, k.serial, object.storage_id, object.handle, newName),
  remove: (k: DeviceKey, objects: ObjectRef[]) =>
    parse<DeleteReport>(Mule.delete(k.location_id, k.serial, pairs(objects))),
  move: (k: DeviceKey, objects: ObjectRef[], dest: ObjectRef, policy: string) =>
    parse<MoveReport>(
      Mule.moveObjects(k.location_id, k.serial, pairs(objects), dest.storage_id, dest.handle, policy),
    ),
  copy: (k: DeviceKey, objects: ObjectRef[], dest: ObjectRef, policy: string) =>
    parse<CopyReport>(
      Mule.copyObjects(k.location_id, k.serial, pairs(objects), dest.storage_id, dest.handle, policy),
    ),
  upload: async (k: DeviceKey, localPaths: string[], dest: ObjectRef, policy: string) =>
    Number(await Mule.upload(k.location_id, k.serial, JSON.stringify(localPaths), dest.storage_id, dest.handle, policy)),
  download: async (k: DeviceKey, objects: ObjectRef[], localDir: string, policy: string) =>
    Number(await Mule.download(k.location_id, k.serial, pairs(objects), localDir, policy)),
  cancel: (transferId: number) => Mule.cancel(transferId),
  resolveConflict: (requestId: number, choice: string, applyToAll: boolean) =>
    Mule.resolveConflict(requestId, choice, applyToAll),
  diagnose: () => Mule.diagnose(),
  hostList: (path: string) => parse<HostEntry[]>(Mule.hostList(path)),
  saveText: (fileName: string, content: string) => parse<string>(Mule.saveText(fileName, content)),
  homeDirs: () => parse<HomeDir[]>(Mule.homeDirs()),
  nextEvent: async (): Promise<Event | null> => JSON.parse(await Mule.nextEvent()) as Event | null,
};

function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return String(error);
}

/** 原生层抛出的错误：引擎失败是 `Failure` 的 JSON，本机与桥接错误是普通文本。 */
export function parseFailure(error: unknown): Failure | null {
  const text = errorMessage(error);
  try {
    const value = JSON.parse(text) as Partial<Failure>;
    if (value && typeof value === "object" && "kind" in value && "detail" in value) {
      return value as Failure;
    }
  } catch {
    // 不是 JSON：普通文本错误
  }
  return null;
}

export function errorText(error: unknown): string {
  const failure = parseFailure(error);
  if (failure) return failure.detail;
  return errorMessage(error);
}
