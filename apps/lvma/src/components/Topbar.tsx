import { computed, Image, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { iconUriFor } from "../format";
import {
  accentKey,
  activeSide,
  contextMenu,
  deleteSelected,
  entryKey,
  layoutMode,
  leftPane,
  quickLookItem,
  quickMoveOpen,
  rightPane,
  searchQuery,
  showToast,
  themeMode,
  viewMode,
} from "../store";
import { getTheme } from "../theme";

function openQuickLookForSelection(): void {
  const side = activeSide();
  const pane = side === "left" ? leftPane() : rightPane();
  const selected = new Set(pane.selectedKeys);
  const entry = pane.entries.find((e) => selected.has(entryKey(e)));
  if (!entry) {
    showToast("请先选择要预览的项目");
    return;
  }
  quickLookItem.set({ side, entry });
}

function ToolbarIconButton(props: {
  icon: Parameters<typeof iconUriFor>[0];
  label: string;
  active?: boolean;
  danger?: boolean;
  onPress: () => void;
}) {
  const t = computed(() => getTheme(themeMode(), accentKey()));
  const strokeColor = () => {
    if (props.danger) return t().danger;
    if (props.active) return t().accent;
    return t().text2;
  };

  return (
    <Button
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={{
        width: 26,
        height: 24,
        borderRadius: 5,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: props.active ? t().accentSoft : "transparent",
        borderWidth: props.active ? 1 : 0,
        borderColor: props.active ? t().accentLine : "transparent",
      }}
      hoverStyle={{ backgroundColor: t().elevHover }}
      activeStyle={{ opacity: 0.78 }}
    >
      <Image src={iconUriFor(props.icon, strokeColor())} style={{ width: 14, height: 14 }} />
    </Button>
  );
}

function Divider() {
  const t = computed(() => getTheme(themeMode(), accentKey()));
  return (
    <View
      style={{
        width: 1,
        height: 18,
        backgroundColor: t().borderStrong,
        marginHorizontal: 2,
      }}
    />
  );
}

export function Topbar() {
  const t = computed(() => getTheme(themeMode(), accentKey()));

  return (
    <View
      style={{
        height: 42,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 10,
        backgroundColor: t().chrome,
        borderBottomWidth: 1,
        borderColor: t().border,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 1,
          padding: 2,
          borderRadius: 6,
          backgroundColor: t().surfaceDim,
          borderWidth: 1,
          borderColor: t().border,
        }}
      >
        <ToolbarIconButton
          icon="single"
          label="单栏布局"
          active={layoutMode() === "single"}
          onPress={() => layoutMode.set("single")}
        />
        <ToolbarIconButton
          icon="dual"
          label="TC 双栏布局"
          active={layoutMode() === "dual"}
          onPress={() => layoutMode.set("dual")}
        />
      </View>

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 1,
          padding: 2,
          borderRadius: 6,
          backgroundColor: t().surfaceDim,
          borderWidth: 1,
          borderColor: t().border,
        }}
      >
        <ToolbarIconButton
          icon="list"
          label="列表视图"
          active={viewMode() === "list"}
          onPress={() => viewMode.set("list")}
        />
        <ToolbarIconButton
          icon="grid"
          label="图标网格视图"
          active={viewMode() === "grid"}
          onPress={() => viewMode.set("grid")}
        />
      </View>

      <Divider />

      <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
        <ToolbarIconButton icon="eye" label="快速预览" onPress={openQuickLookForSelection} />
        <ToolbarIconButton
          icon="mkdir"
          label="新建文件夹"
          onPress={() => {
            contextMenu.set({ side: activeSide(), x: 260, y: 44, entry: null });
          }}
        />
        <ToolbarIconButton
          icon="move"
          label="快速移动 (⌘K)"
          onPress={() => quickMoveOpen.set(true)}
        />
        <ToolbarIconButton
          icon="trash"
          label="删除所选"
          danger
          onPress={() => void deleteSelected(activeSide())}
        />
        <ToolbarIconButton
          icon="more"
          label="更多操作"
          onPress={() => {
            contextMenu.set({ side: activeSide(), x: 340, y: 44, entry: null });
          }}
        />
      </View>

      <View
        style={{
          marginLeft: "auto",
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        }}
      >
        <View
          style={{
            width: 186,
            height: 25,
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
            paddingHorizontal: 8,
            borderRadius: 6,
            backgroundColor: t().surfaceDim,
            borderWidth: 1,
            borderColor: t().border,
          }}
        >
          <Image src={iconUriFor("search", t().text3)} style={{ width: 12, height: 12 }} />
          <Input
            value={searchQuery()}
            placeholder="筛选当前目录…"
            onChange={(e) => searchQuery.set(e.value)}
            style={{
              flex: 1,
              fontSize: 12,
              color: t().text,
              placeholderColor: t().text3,
              backgroundColor: "transparent",
              padding: 0,
            }}
          />
          {() =>
            searchQuery().length > 0 ? (
              <Button
                accessibilityLabel="清空搜索"
                onPress={() => searchQuery.set("")}
                style={{
                  width: 16,
                  height: 16,
                  borderRadius: 8,
                  alignItems: "center",
                  justifyContent: "center",
                }}
                hoverStyle={{ backgroundColor: t().elevHover }}
              >
                <Text style={{ fontSize: 11, color: t().text3 }}>×</Text>
              </Button>
            ) : null
          }
        </View>
      </View>
    </View>
  );
}
