import { computed, Text, View } from "nsh";
import { Button } from "nsh/base";
import {
  accentKey,
  activeSide,
  createNewFolder,
  deleteSelected,
  leftPane,
  rightPane,
  themeMode,
  transferAcrossPanes,
} from "../store";
import { BTN_INTERACTIVE, btnActiveStyle, getTheme } from "../theme";

function RailButton(props: {
  symbol: string;
  label: string;
  onPress: () => void;
}) {
  const t = computed(() => getTheme(themeMode(), accentKey()));
  return (
    <Button
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={{
        ...BTN_INTERACTIVE,
        width: 24,
        height: 24,
        borderRadius: 5,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: t().elev,
        borderWidth: 1,
        borderColor: t().borderStrong,
      }}
      hoverStyle={{ backgroundColor: t().elevHover, borderColor: t().accentLine }}
      activeStyle={btnActiveStyle(t(), "surface")}
    >
      <Text style={{ fontSize: 12, fontWeight: "600", color: t().text }}>{props.symbol}</Text>
    </Button>
  );
}

export function TcBridge() {
  const t = computed(() => getTheme(themeMode(), accentKey()));

  function swapPanes(): void {
    const left = leftPane();
    const right = rightPane();
    leftPane.set(right);
    rightPane.set(left);
    activeSide.set(activeSide() === "left" ? "right" : "left");
  }

  return (
    <View
      style={{
        width: 32,
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        backgroundColor: t().chrome,
        borderLeftWidth: 1,
        borderRightWidth: 1,
        borderColor: t().border,
      }}
    >
      <RailButton
        symbol="→"
        label="复制到右栏"
        onPress={() => void transferAcrossPanes("copy", "left")}
      />
      <RailButton
        symbol="←"
        label="复制到左栏"
        onPress={() => void transferAcrossPanes("copy", "right")}
      />
      <RailButton symbol="⇄" label="互换左右栏" onPress={swapPanes} />
    </View>
  );
}

function FnKeyButton(props: {
  keyCap: string;
  label: string;
  danger?: boolean;
  onPress: () => void;
}) {
  const t = computed(() => getTheme(themeMode(), accentKey()));
  return (
    <Button
      onPress={props.onPress}
      style={{
        ...BTN_INTERACTIVE,
        flex: 1,
        height: 20,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 5,
        borderRadius: 4,
        backgroundColor: t().elev,
        borderWidth: 1,
        borderColor: t().border,
      }}
      hoverStyle={{
        backgroundColor: t().elevHover,
        borderColor: props.danger ? t().danger : t().borderStrong,
      }}
      activeStyle={btnActiveStyle(t(), "surface")}
    >
      <Text
        style={{
          fontSize: 10,
          fontWeight: "600",
          color: t().text3,
          fontVariant: ["tabular-nums"],
        }}
      >
        {props.keyCap}
      </Text>
      <Text
        style={{
          fontSize: 11,
          fontWeight: "500",
          color: props.danger ? t().danger : t().text,
        }}
      >
        {props.label}
      </Text>
    </Button>
  );
}

export function TcFnBar() {
  const t = computed(() => getTheme(themeMode(), accentKey()));

  return (
    <View
      style={{
        height: 28,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 8,
        backgroundColor: t().chrome,
        borderTopWidth: 1,
        borderColor: t().border,
      }}
    >
      <FnKeyButton
        keyCap="F5"
        label="复制"
        onPress={() => void transferAcrossPanes("copy")}
      />
      <FnKeyButton
        keyCap="F6"
        label="移动"
        onPress={() => void transferAcrossPanes("move")}
      />
      <FnKeyButton
        keyCap="F7"
        label="新建"
        onPress={() => void createNewFolder(activeSide(), "新建文件夹")}
      />
      <FnKeyButton
        keyCap="F8"
        label="删除"
        danger
        onPress={() => void deleteSelected(activeSide())}
      />
    </View>
  );
}
