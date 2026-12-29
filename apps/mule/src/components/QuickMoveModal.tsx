import { computed, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { MuleBridge } from "mule-native";
import { formatBytes } from "../format";
import {
  accentKey,
  activeDevice,
  activeSide,
  entryKey,
  expandLocalPath,
  homeDir,
  leftPane,
  localVolumes,
  quickMoveOpen,
  refreshPane,
  rightPane,
  showToast,
  storages,
  summarizeMoveCopyReport,
  themeMode,
  verifyHash,
  type Side,
} from "../store";
import { BTN_INTERACTIVE, btnActiveStyle, btnHoverStyle, getTheme } from "../theme";

interface MoveTarget {
  id: string;
  label: string;
  subtitle: string;
  kind: "mac" | "storage" | "folder";
  localPath?: string;
  storageId?: number;
  folderHandle?: number;
}

function buildQuickMoveTargets(side: Side): MoveTarget[] {
  const targets: MoveTarget[] = [];
  const seen = new Set<string>();
  const add = (target: MoveTarget) => {
    if (seen.has(target.id)) return;
    seen.add(target.id);
    targets.push(target);
  };

  const home = homeDir();
  const commonDirs: Array<{ name: string; rel: string }> = [
    { name: "Downloads", rel: "Downloads" },
    { name: "Desktop", rel: "Desktop" },
    { name: "Documents", rel: "Documents" },
  ];
  for (const dir of commonDirs) {
    const path = home.length > 0 ? `${home}/${dir.rel}` : `~/${dir.rel}`;
    add({
      id: `mac:${path}`,
      label: dir.name,
      subtitle: `Mac 本地 · ${path}`,
      kind: "mac",
      localPath: path,
    });
  }
  if (home.length > 0) {
    add({
      id: `mac:${home}`,
      label: "Mac 主目录",
      subtitle: `Mac 本地 · ${home}`,
      kind: "mac",
      localPath: home,
    });
  }

  for (const pane of [leftPane(), rightPane()]) {
    if (pane.source === "mac") {
      for (const dir of pane.pinnedDirs) {
        if (!dir.path) continue;
        const path = expandLocalPath(dir.path);
        add({
          id: `mac:${path}`,
          label: dir.name,
          subtitle: `Mac 本地 · ${path}`,
          kind: "mac",
          localPath: path,
        });
      }
    }
  }

  for (const volume of localVolumes()) {
    add({
      id: `volume:${volume.path}`,
      label: volume.name,
      subtitle: `外置卷 · ${volume.path}`,
      kind: "mac",
      localPath: volume.path,
    });
  }

  for (const storage of storages()) {
    add({
      id: `storage:${storage.id}`,
      label: storage.description,
      subtitle: `设备存储 · 余 ${formatBytes(storage.freeBytes)}`,
      kind: "storage",
      storageId: storage.id,
      folderHandle: 0,
    });
  }

  for (const pane of [leftPane(), rightPane()]) {
    if (typeof pane.source !== "number") continue;
    for (const dir of pane.pinnedDirs) {
      add({
        id: `folder:${pane.source}:${dir.handle}`,
        label: dir.name,
        subtitle: "设备常用目录",
        kind: "folder",
        storageId: pane.source,
        folderHandle: dir.handle,
      });
    }
  }

  const currentPane = side === "left" ? leftPane() : rightPane();
  return targets.filter((target) => {
    if (target.kind === "mac" && target.localPath) {
      if (
        currentPane.source === "mac" &&
        expandLocalPath(currentPane.localPath) === expandLocalPath(target.localPath)
      ) {
        return false;
      }
      return true;
    }
    if (typeof target.storageId === "number") {
      if (
        currentPane.source === target.storageId &&
        currentPane.folderHandle === (target.folderHandle ?? 0)
      ) {
        return false;
      }
    }
    return true;
  });
}

export function QuickMoveModal() {
  const t = computed(() => getTheme(themeMode(), accentKey()));
  const query = signal("");
  const q = computed(() => query().trim().toLowerCase());
  const allTargets = computed(() => buildQuickMoveTargets(activeSide()));
  const filtered = computed(() => {
    const needle = q();
    const targets = allTargets();
    if (needle.length === 0) return targets;
    return targets.filter(
      (item) =>
        item.label.toLowerCase().includes(needle) ||
        item.subtitle.toLowerCase().includes(needle),
    );
  });

  const close = () => {
    query.set("");
    quickMoveOpen.set(false);
  };

  const executeMove = async (target: MoveTarget) => {
    const side = activeSide();
    const pane = side === "left" ? leftPane() : rightPane();
    const selectedSet = new Set(pane.selectedKeys);
    const selected = pane.entries.filter((entry) => selectedSet.has(entryKey(entry)));

    if (selected.length === 0) {
      showToast("请先选择要移动的项目");
      close();
      return;
    }

    const dev = activeDevice();

    try {
      if (target.kind === "mac" && target.localPath) {
        if (pane.source === "mac") {
          if (
            expandLocalPath(pane.localPath) === expandLocalPath(target.localPath)
          ) {
            showToast("源与目标为同一文件夹");
            return;
          }
          const paths = selected
            .map((entry) => entry.path)
            .filter((path) => path.length > 0 && expandLocalPath(path) !== expandLocalPath(target.localPath ?? ""));
          if (paths.length === 0) {
            showToast("没有可移动的项目");
            return;
          }
          close();
          const count = await MuleBridge.moveLocalItems(paths, target.localPath);
          showToast(`已移动 ${count} 项到 ${target.label}`);
          await Promise.all([refreshPane("left"), refreshPane("right")]);
          return;
        }
        if (!dev) {
          showToast("当前未连接设备");
          return;
        }
        close();
        await MuleBridge.downloadItems(
          dev.locationId,
          dev.serial ?? null,
          pane.source,
          selected.map((entry) => entry.handle),
          target.localPath,
          "ask",
          verifyHash(),
        );
        showToast(`已开始下载至 ${target.label}`);
        return;
      }

      if (typeof target.storageId === "number") {
        const destinationHandle = target.folderHandle ?? 0;
        if (!dev) {
          showToast("当前未连接设备");
          return;
        }
        if (pane.source === "mac") {
          close();
          const paths = selected.map((entry) => entry.path).filter((path) => path.length > 0);
          if (paths.length === 0) return;
          await MuleBridge.uploadPaths(
            dev.locationId,
            dev.serial ?? null,
            paths,
            target.storageId,
            destinationHandle,
            "ask",
            verifyHash(),
          );
          showToast(`已加入上传队列 → ${target.label}`);
          return;
        }

        if (pane.source === target.storageId && pane.folderHandle === destinationHandle) {
          showToast("源与目标为同一文件夹");
          return;
        }
        close();
        const report = await MuleBridge.moveDeviceItems(
          dev.locationId,
          dev.serial ?? null,
          pane.source,
          selected.map((entry) => entry.handle),
          target.storageId,
          destinationHandle,
          "ask",
        );
        showToast(summarizeMoveCopyReport(report.items, "移动", target.label));
        await Promise.all([refreshPane("left"), refreshPane("right")]);
      }
    } catch (error) {
      showToast(`移动失败：${String(error)}`);
    }
  };

  return (
    <View
      testID="quick-move-modal"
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
          backgroundColor: t().elev,
          borderWidth: 1,
          borderColor: t().borderStrong,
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
            borderBottomColor: t().border,
            backgroundColor: t().chrome,
          }}
        >
          <Input
            testID="quick-move-search"
            autoFocus
            value={query()}
            placeholder="搜索目标存储或常用目录…（回车立即移动）"
            onChange={(e) => query.set(e.value)}
            onSubmit={() => {
              const list = filtered();
              if (list.length > 0 && list[0]) {
                void executeMove(list[0]);
              }
            }}
            style={{
              flex: 1,
              fontSize: 13,
              color: t().text,
              placeholderColor: t().text3,
              backgroundColor: "transparent",
              paddingVertical: 2,
            }}
          />
          <Button
            onPress={close}
            style={{ ...BTN_INTERACTIVE, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}
            hoverStyle={btnHoverStyle(t(), "ghost")}
            activeStyle={btnActiveStyle(t(), "ghost")}
          >
            <Text style={{ fontSize: 11, color: t().text3 }}>Esc</Text>
          </Button>
        </View>

        <Scroll style={{ maxHeight: 300 }}>
          <View
            testID="quick-move-targets"
            style={{ flexDirection: "column", padding: 6, gap: 2 }}
          >
            {() => {
              const list = filtered();
              if (list.length === 0) {
                return (
                  <View style={{ padding: 20, alignItems: "center" }}>
                    <Text style={{ fontSize: 12, color: t().text3 }}>未找到匹配的目标目录</Text>
                  </View>
                );
              }
              return list.map((target, index) => (
                <Button
                  onPress={() => void executeMove(target)}
                  hoverStyle={btnHoverStyle(t(), "row")}
                  activeStyle={btnActiveStyle(t(), "row")}
                  style={{
                    ...BTN_INTERACTIVE,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    borderRadius: 6,
                    backgroundColor: index === 0 ? t().rowSelDim : "transparent",
                  }}
                >
                  <View style={{ flexDirection: "column", gap: 2 }}>
                    <Text style={{ fontSize: 12.5, color: t().text, fontWeight: "500" }}>
                      {target.label}
                    </Text>
                    <Text style={{ fontSize: 11, color: t().text3 }}>{target.subtitle}</Text>
                  </View>
                  <Text style={{ fontSize: 11, color: t().text3 }}>
                    {index === 0 ? "↵ 移动" : "选择"}
                  </Text>
                </Button>
              ));
            }}
          </View>
        </Scroll>
      </View>
    </View>
  );
}
