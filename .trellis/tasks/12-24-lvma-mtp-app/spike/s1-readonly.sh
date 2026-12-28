#!/bin/bash
# 骡子（lvma）spike S1：真机只读连通探针。
# 只读设备、不碰守护进程、不写设备；下载的样本只落在输出目录里。
# 用法：s1-readonly.sh [输出目录]（默认 spike/s1-out）
# 退出码：0 成功；2 有程序占用 MTP 接口；3 连接或读取失败。
set -u

SPIKE_DIR="$(cd "$(dirname "$0")" && pwd)"
CLI="$SPIKE_DIR/work/tools/bin/mtp-rs"
OUT="${1:-$SPIKE_DIR/s1-out}"
SERVICE="gui/$(id -u)/com.apple.ptpcamerad"
STORAGE_INDEX_MAX=2
SAMPLE_DIR_ON_DEVICE="/Books"
EXIT_OCCUPIED=2
EXIT_FAILED=3

interface_owner() {
  ioreg -p IOService -n "MTP@0" -r -w0 2>/dev/null | sed -n 's/.*"UsbExclusiveOwner" = "\([^"]*\)".*/\1/p'
}

timed() {
  local start
  start=$(date +%s)
  "$@" 2>&1
  local code=$?
  echo "（退出码 ${code}，用时 $(( $(date +%s) - start )) 秒）"
  return $code
}

mkdir -p "$OUT"
owner="$(interface_owner)"
if [ -n "${owner}" ]; then
  echo "MTP@0 正被占用：${owner}。先退出占用它的应用（OpenMTP / SwiftMTP / 照片），再运行。"
  exit "$EXIT_OCCUPIED"
fi

{
  echo "# S1 原始输出  $(date -u +%FT%TZ)"
  echo "## 环境"
  sw_vers | tr '\n' ' '
  echo
  "$CLI" --version 2>&1 | head -1
  echo "## 守护进程（只读观察）"
  launchctl print "$SERVICE" 2>&1 | grep -E '^\s*(state|path|runs|last exit code) = ' | sed 's/^ *//'
  echo "## 接口占用者：UsbExclusiveOwner=[$owner]"

  echo "## mtp-rs doctor -v"
  timed "$CLI" doctor -v || true
  echo "## mtp-rs devices --json"
  timed "$CLI" devices --json || true
  echo "## mtp-rs info"
  timed "$CLI" info -v || true

  serial="$("$CLI" devices --json 2>/dev/null | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d[0]["serial_number"] if d else "")')"
  if [ -z "$serial" ]; then
    echo "## 没有发现设备，后面的步骤跳过"
    exit "$EXIT_FAILED"
  fi
  TIMEFORMAT='用时 %R 秒'
  for index in 0 1 2; do
    [ "$index" -gt "$STORAGE_INDEX_MAX" ] && break
    echo "## 存储 ${index}：根目录（长格式，写入 s1-ls-root-storage${index}.txt，不回显）"
    "$CLI" --device "$serial" --storage "$index" ls -l / > "$OUT/s1-ls-root-storage${index}.txt" 2>&1
    echo "退出码：$?"
    echo "根目录条目数：$(wc -l < "$OUT/s1-ls-root-storage${index}.txt" | tr -d ' ')"
    echo "## 存储 ${index}：${SAMPLE_DIR_ON_DEVICE}（条目数与用时，清单写入 s1-ls-books-storage${index}.txt）"
    { time "$CLI" --device "$serial" --storage "$index" ls "$SAMPLE_DIR_ON_DEVICE" > "$OUT/s1-ls-books-storage${index}.txt" 2> "$OUT/s1-ls-books-storage${index}.err"; } 2>&1
    echo "条目数：$(wc -l < "$OUT/s1-ls-books-storage${index}.txt" | tr -d ' ')；stderr 行数：$(wc -l < "$OUT/s1-ls-books-storage${index}.err" | tr -d ' ')"
  done

  echo "## 守护进程（步骤结束后）"
  launchctl print "$SERVICE" 2>&1 | grep -E '^\s*(state|runs|last exit code) = ' | sed 's/^ *//'
  echo "## 接口占用者（步骤结束后）：UsbExclusiveOwner=[$(interface_owner)]"
} 2>&1 | tee "$OUT/s1-raw.txt"
