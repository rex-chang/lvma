#!/bin/bash
# 驴马（lvma）spike S3：真机写入的最小验证。
# 只在设备的 /lvma-spike/ 里写一个 1 MiB 的文件，依次验证上传、下载比对、移入文件夹、重命名、删除；结束后删干净。
# 用法：s3-one-file.sh [输出目录]（默认 spike/s3-out）
# 退出码：0 全部通过；2 有程序占用 MTP 接口或设备不在文件传输模式；3 某一步失败；4 清理后有残留。
set -u

SPIKE_DIR="$(cd "$(dirname "$0")" && pwd)"
CLI="$SPIKE_DIR/work/tools/bin/mtp-rs"
OUT="${1:-$SPIKE_DIR/s3-out}"
DEVICE_SERIAL="${LVMA_SPIKE_DEVICE_SERIAL:-<DEVICE_SERIAL>}"
STORAGE="${LVMA_SPIKE_STORAGE:-1}"
BASE="/lvma-spike"
SUB="$BASE/inside"
ONE_BYTES=1048576
EXIT_OCCUPIED=2
EXIT_FAILED=3
EXIT_RESIDUE=4

STEP=0
FAILED=0
CREATED_BASE=0

interface_owner() {
  ioreg -p IOService -n "MTP@0" -r -w0 2>/dev/null | sed -n 's/.*"UsbExclusiveOwner" = "\([^"]*\)".*/\1/p'
}

now_ms() { python3 -c 'import time;print(int(time.time()*1000))'; }

mtp() { "$CLI" --device "$DEVICE_SERIAL" --storage "$STORAGE" "$@"; }

# 一步一件事：打印用时和退出码；失败只记录，不中断，留给后面的清理。
step() {
  local name="$1"
  shift
  local t0 t1 code
  STEP=$((STEP + 1))
  t0=$(now_ms)
  "$@"
  code=$?
  t1=$(now_ms)
  if [ "$code" -eq 0 ]; then
    printf '第 %d 步 %-36s 通过（%d ms）\n' "$STEP" "$name" "$((t1 - t0))"
  else
    printf '第 %d 步 %-36s 失败，退出码 %d（%d ms）\n' "$STEP" "$name" "$code" "$((t1 - t0))"
    FAILED=1
  fi
  return 0
}

# 清理时每个路径可能本来就不在（前面的步骤失败时），所以删除失败只记录，不算失败。
try_rm() {
  local t0 t1
  t0=$(now_ms)
  if mtp rm --yes "$1" >/dev/null 2>&1; then
    t1=$(now_ms)
    printf '    已删除 %-32s（%d ms）\n' "$1" "$((t1 - t0))"
  else
    printf '    删除未成功（可能本来就不存在）：%s\n' "$1"
  fi
}

snapshot_root() {
  mtp ls -l / > "$1" 2>&1
  echo "    根目录条目数：$(wc -l < "$1" | tr -d ' ')"
}

# 列目录并存档。不走管道：管道会让 step 在子进程里计数，步号就乱了。
list_to() {
  local name="$1" dir="$2" file="$3"
  local t0 t1
  STEP=$((STEP + 1))
  t0=$(now_ms)
  mtp ls -l "$dir" > "$file" 2>&1
  t1=$(now_ms)
  cat "$file"
  printf '第 %d 步 %-36s 完成（%d ms）\n' "$STEP" "$name" "$((t1 - t0))"
}

cleanup() {
  echo "## 清理 $(date '+%H:%M:%S')"
  try_rm "$SUB/lvma-renamed.bin"
  try_rm "$SUB/lvma-one.bin"
  try_rm "$BASE/lvma-one.bin"
  try_rm "$SUB"
  try_rm "$BASE"
  if mtp ls "$BASE" >/dev/null 2>&1; then
    echo "清理后 ${BASE} 仍存在，内容："
    mtp ls -l "$BASE" | sed 's/^/    /'
    RESIDUE=1
  else
    echo "清理后 ${BASE} 不存在：是"
  fi
}

mkdir -p "$OUT"
owner="$(interface_owner)"
if [ -n "${owner}" ]; then
  echo "MTP@0 正被占用：${owner}。先退出占用它的应用再运行。"
  exit "$EXIT_OCCUPIED"
fi
if [ "$(ioreg -p IOService -n 'MTP@0' -r -w0 2>/dev/null | wc -l | tr -d ' ')" -eq 0 ]; then
  echo "没有 MTP@0 接口：设备可能不在文件传输模式，或者没有连接。"
  exit "$EXIT_OCCUPIED"
fi
if pgrep -f 'OpenMTP|SwiftMTP' >/dev/null; then
  echo "OpenMTP 或 SwiftMTP 还在运行，先退出。"
  exit "$EXIT_OCCUPIED"
fi

RESIDUE=0
{
  echo "# S3 最小写入验证  $(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  echo "设备序列号 ${DEVICE_SERIAL}，存储 ${STORAGE}，只在 ${BASE} 内写入"
  echo "## 守护进程（之前）"
  launchctl print "gui/$(id -u)/com.apple.ptpcamerad" 2>&1 | grep -E '^\s*(state|runs|last exit code) = ' | sed 's/^ *//'

  echo "## 之前的快照"
  snapshot_root "$OUT/before-root-storage${STORAGE}.txt"
  if mtp ls "$BASE" >/dev/null 2>&1; then
    echo "${BASE} 已经存在，不在别人的目录里做测试。停止。"
    exit "$EXIT_FAILED"
  fi

  echo "## 写入（只此一个文件）"
  dd if=/dev/urandom of="$OUT/lvma-one.bin" bs=$ONE_BYTES count=1 2>/dev/null
  echo "本机文件：$(wc -c < "$OUT/lvma-one.bin" | tr -d ' ') 字节，SHA-256 $(shasum -a 256 "$OUT/lvma-one.bin" | cut -c1-64)"
  step "新建文件夹 ${BASE}" mtp mkdir "$BASE"
  if [ "$FAILED" -ne 0 ]; then echo "没能创建 ${BASE}，停止。"; exit "$EXIT_FAILED"; fi
  CREATED_BASE=1
  trap cleanup EXIT
  step "上传并回读校验（put --verify）" mtp put --verify "$OUT/lvma-one.bin" "$BASE/lvma-one.bin"
  list_to "列 ${BASE}" "$BASE" "$OUT/after-put.txt"
  step "下载到本机" mtp get "$BASE/lvma-one.bin" "$OUT/lvma-one.back.bin"
  if cmp -s "$OUT/lvma-one.bin" "$OUT/lvma-one.back.bin"; then
    echo "下载回来的文件与本机原文件逐字节一致：是"
  else
    echo "下载回来的文件与本机原文件逐字节一致：否"
    FAILED=1
  fi

  echo "## 设备端操作"
  step "新建文件夹 ${SUB}" mtp mkdir "$SUB"
  step "移入文件夹（mv）" mtp mv "$BASE/lvma-one.bin" "$SUB"
  list_to "列 ${BASE}" "$BASE" "$OUT/after-mv-base.txt"
  list_to "列 ${SUB}" "$SUB" "$OUT/after-mv-sub.txt"
  if grep -q 'lvma-one.bin' "$OUT/after-mv-sub.txt" && ! grep -q 'lvma-one.bin' "$OUT/after-mv-base.txt"; then
    echo "移入文件夹后原位置没有、目标位置有：是"
  else
    echo "移入文件夹后原位置没有、目标位置有：否"
    FAILED=1
  fi
  step "重命名（rename）" mtp rename "$SUB/lvma-one.bin" "lvma-renamed.bin"
  list_to "列 ${SUB}" "$SUB" "$OUT/after-rename.txt"
  if grep -q 'lvma-renamed.bin' "$OUT/after-rename.txt"; then echo "重命名生效：是"; else echo "重命名生效：否"; FAILED=1; fi

  echo "## 清理"
  trap - EXIT
  cleanup

  echo "## 之后的快照"
  snapshot_root "$OUT/after-root-storage${STORAGE}.txt"
  if diff -q "$OUT/before-root-storage${STORAGE}.txt" "$OUT/after-root-storage${STORAGE}.txt" >/dev/null; then
    echo "根目录与之前完全一致：是"
  else
    echo "根目录与之前完全一致：否。差异："
    diff "$OUT/before-root-storage${STORAGE}.txt" "$OUT/after-root-storage${STORAGE}.txt" | sed 's/^/    /'
    RESIDUE=1
  fi
  echo "## 守护进程（之后）"
  launchctl print "gui/$(id -u)/com.apple.ptpcamerad" 2>&1 | grep -E '^\s*(state|runs|last exit code) = ' | sed 's/^ *//'
  echo "## 接口占用者（之后）：UsbExclusiveOwner=[$(interface_owner)]"
  echo "## 结果：失败=${FAILED} 残留=${RESIDUE}"
} 2>&1 | tee "$OUT/s3-raw.txt"

# 上面的块在管道里运行，变量带不出来；以原始输出里的结果行为准。
if grep -q '^## 结果：失败=0 残留=0$' "$OUT/s3-raw.txt"; then exit 0; fi
if grep -q '^## 结果：失败=[01] 残留=1$' "$OUT/s3-raw.txt"; then exit "$EXIT_RESIDUE"; fi
exit "$EXIT_FAILED"
