import { Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { LvmaBridge } from "lvma-native";
import { formatBytes } from "../format";
import {
  accentKey,
  activeDevice,
  activeSide,
  entryKey,
  leftPane,
  quickMoveOpen,
  refreshPane,
  rightPane,
  showToast,
  storages,
  themeMode,
  verifyHash,
} from "../store";
import { getTheme } from "../theme";

interface MoveTarget {
  id: string;
  label: string;
  subtitle: string;
  kind: "mac" | "storage" | "folder";
  localPath?: string;
  storageId?: number;
  folderHandle?: number;
}

const querySignal = signal("");

function buildTargets(): MoveTarget[] {
  const targets: MoveTarget[] = [];

  for (const dir of leftPane().pinnedDirs) {
    if (dir.path) {
      targets.push({
        id: `mac:${dir.path}`,
        label: dir.name,
        subtitle: `Mac 本地 · ${dir.path}`,
        kind: "mac",
        localPath: dir.path,
      });
    }
  }

  for (const s of storages()) {
    targets.push({
      id: `storage:${s.id}`,
      label: s.description,
      subtitle: `设备存储 · 余 ${formatBytes(s.freeBytes)}`,
      kind: "storage",
      storageId: s.id,
      folderHandle: 0,
    });
  }

  const devicePane = typeof rightPane().source === "number" ? rightPane() : leftPane();
  if (typeof devicePane.source === "number") {
    for (const dir of devicePane.pinnedDirs) {
      targets.push({
        id: `folder:${devicePane.source}:${dir.handle}`,
        label: dir.name,
        subtitle: "设备常用目录",
        kind: "folder",
        storageId: devicePane.source,
        folderHandle: dir.handle,
      });
    }
  }

  return targets;
}

export function QuickMoveModal() {
  if (!quickMoveOpen()) return null;

  const t = getTheme(themeMode(), accentKey());
  const q = querySignal().trim().toLowerCase();
  const allTargets = buildTargets();
  const filtered = q.length === 0
    ? allTargets
    : allTargets.filter(
        (item) =>
          item.label.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q),
      );

  const close = () => {
    querySignal.set("");
    quickMoveOpen.set(false);
  };

  const executeMove = async (target: MoveTarget) => {
    const side = activeSide();
    const pane = side === "left" ? leftPane() : rightPane();
    const selectedSet = new Set(pane.selectedKeys);
    const selected = pane.entries.filter((e) => selectedSet.has(entryKey(e)));

    if (selected.length === 0) {
      showToast("请先选择要移动的项目");
      close();
      return;
    }

    const dev = activeDevice();
    close();

    try {
      if (target.kind === "mac" && target.localPath) {
        if (pane.source === "mac") {
          showToast("当前已在 Mac 本地目录");
          return;
        }
        if (!dev) {
          showToast("当前未连接设备");
          return;
        }
        await LvmaBridge.downloadItems(
          dev.locationId,
          dev.serial ?? null,
          pane.source,
          selected.map((e) => e.handle),
          target.localPath,
          "ask",
          verifyHash(),
        );
        showToast(`已开始下载至 ${target.label}`);
        return;
      }

      if (typeof target.storageId === "number") {
        if (!dev) {
          showToast("当前未连接设备");
          return;
        }
        if (pane.source === "mac") {
          await LvmaBridge.uploadPaths(
            dev.locationId,
            dev.serial ?? null,
            selected.map((e) => e.path),
            target.storageId,
            target.folderHandle ?? 0,
            "ask",
            verifyHash(),
          );
          showToast(`已加入上传队列 → ${target.label}`);
          return;
        }

        await LvmaBridge.moveDeviceItems(
          dev.locationId,
          dev.serial ?? null,
          pane.source,
          selected.map((e) => e.handle),
          target.storageId,
          target.folderHandle ?? 0,
          "ask",
        );
        showToast(`已移动 ${selected.length} 项到 ${target.label}`);
        await Promise.all([refreshPane("left"), refreshPane("right")]);
      }
    } catch (error) {
      showToast(`移动失败：${String(error)}`);
    }
  };

  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 82,
        alignItems: "center",
        paddingTop: 96,
        backgroundColor: "rgba(0, 0, 0, 0.5)",
      }}
    >
      <View
        onPress={close}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
        }}
      />

      <View
        style={{
          width: 480,
          maxWidth: "92%",
          maxHeight: 380,
          flexDirection: "column",
          borderRadius: 10,
          backgroundColor: t.elev,
          borderWidth: 1,
          borderColor: t.borderStrong,
          overflow: "hidden",
          boxShadow: [{ x: 0, y: 18, blur: 40, color: "rgba(0,0,0,0.52)" }],
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 12,
            paddingVertical: 10,
            borderBottomWidth: 1,
            borderBottomColor: t.border,
            backgroundColor: t.chrome,
          }}
        >
          <Input
            autoFocus
            value={querySignal()}
            placeholder="搜索目标存储或常用目录…（回车立即移动）"
            onChange={(e) => querySignal.set(e.value)}
            onSubmit={() => {
              if (filtered.length > 0) {
                void executeMove(filtered[0]);
              }
            }}
            style={{
              flex: 1,
              fontSize: 13,
              color: t.text,
              placeholderColor: t.text3,
              backgroundColor: "transparent",
              paddingVertical: 2,
            }}
          />
          <Button
            onPress={close}
            style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}
          >
            <Text style={{ fontSize: 11, color: t.text3 }}>Esc</Text>
          </Button>
        </View>

        <Scroll style={{ maxHeight: 300 }}>
          <View style={{ flexDirection: "column", padding: 6, gap: 2 }}>
            {filtered.length === 0 ? (
              <View style={{ padding: 20, alignItems: "center" }}>
                <Text style={{ fontSize: 12, color: t.text3 }}>未找到匹配的目标目录</Text>
              </View>
            ) : (
              filtered.map((target, index) => (
                <Button
                  onPress={() => void executeMove(target)}
                  hoverStyle={{ backgroundColor: t.accentSoft }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    borderRadius: 6,
                    backgroundColor: index === 0 ? t.rowSelDim : "transparent",
                  }}
                >
                  <View style={{ flexDirection: "column", gap: 2 }}>
                    <Text style={{ fontSize: 12.5, color: t.text, fontWeight: "500" }}>
                      {target.label}
                    </Text>
                    <Text style={{ fontSize: 11, color: t.text3 }}>{target.subtitle}</Text>
                  </View>
                  <Text style={{ fontSize: 11, color: t.text3 }}>
                    {index === 0 ? "↵ 移动" : "选择"}
                  </Text>
                </Button>
              ))
            )}
          </View>
        </Scroll>
      </View>
    </View>
  );
}
