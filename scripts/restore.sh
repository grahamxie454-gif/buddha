#!/bin/sh
# 還原備份到「新的」資料庫並做健康檢查。絕不覆蓋正在使用的資料庫。
#
# 用法：restore.sh [選項] <備份檔>
#       restore.sh [選項] --latest-remote
#
#   <備份檔>             .dump（未加密）或 .dump.age（加密，需 --age-identity）；
#                         只寫檔名時會到 BACKUP_DIR 找
#   --latest-remote      從 RCLONE_REMOTE 下載最新的 .dump.age 再還原
#   --age-identity FILE  age 私鑰檔（解密用；用完請自行收回，不要留在伺服器上）
#   --target-db NAME     還原到這個資料庫名稱（預設 buddha_restore_YYYYMMDDHHMM）。
#                         已存在且有資料表時拒絕；已存在但是空的才可用（全新主機災後重建）。
#                         永遠不可是 postgres、template0、template1，也不可是正在使用的資料庫（PGDATABASE）
#   --compare-live       另外列出正在使用的資料庫各表筆數做對照
#   -h, --help           顯示說明
#
# 結束代碼：0 成功且健康檢查通過；1 還原失敗；2 用法錯誤；3 解密失敗；4 健康檢查未通過。
# 連線資訊由 PGHOST／PGPORT／PGUSER／PGPASSWORD 環境變數提供（compose 的 backup 服務已設定）。
set -euf
umask 077
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=lib.sh
. "$SCRIPT_DIR/lib.sh"

usage() { sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; }

FILE=""
IDENTITY=""
TARGET=""
LATEST=0
COMPARE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --age-identity)
      [ $# -ge 2 ] || { echo "--age-identity 需要一個檔案路徑" >&2; exit 2; }
      IDENTITY="$2"; shift 2 ;;
    --target-db)
      [ $# -ge 2 ] || { echo "--target-db 需要一個資料庫名稱" >&2; exit 2; }
      TARGET="$2"; shift 2 ;;
    --latest-remote) LATEST=1; shift ;;
    --compare-live) COMPARE=1; shift ;;
    -h | --help) usage; exit 0 ;;
    -*) echo "不認得的選項：$1" >&2; usage >&2; exit 2 ;;
    *)
      [ -z "$FILE" ] || { echo "只能指定一個備份檔" >&2; exit 2; }
      FILE="$1"; shift ;;
  esac
done

if [ "$LATEST" = 1 ] && [ -n "$FILE" ]; then
  echo "--latest-remote 與備份檔不能同時指定" >&2
  exit 2
fi
if [ "$LATEST" = 0 ] && [ -z "$FILE" ]; then
  usage >&2
  exit 2
fi

[ -n "$TARGET" ] || TARGET="buddha_restore_$(date '+%Y%m%d%H%M')"
case "$TARGET" in
  [A-Za-z_]*) ;;
  *) echo "資料庫名稱只能用英文字母、數字與底線，且不可數字開頭" >&2; exit 2 ;;
esac
case "$TARGET" in
  *[!A-Za-z0-9_]*) echo "資料庫名稱只能用英文字母、數字與底線，且不可數字開頭" >&2; exit 2 ;;
esac
if [ "${#TARGET}" -gt 60 ]; then
  echo "資料庫名稱太長（最多 60 字元）" >&2
  exit 2
fi
# 系統資料庫與正在使用的資料庫一律拒絕（不分大小寫，連名稱相近的也不放過）
_t_lc=$(printf '%s' "$TARGET" | tr '[:upper:]' '[:lower:]')
_live_lc=$(printf '%s' "$PGDATABASE" | tr '[:upper:]' '[:lower:]')
case "$_t_lc" in
  postgres | template0 | template1)
    echo "不可還原到系統資料庫 $TARGET；請換一個 --target-db 名稱" >&2
    exit 2
    ;;
esac
if [ "$_t_lc" = "$_live_lc" ]; then
  echo "不可還原到正在使用的資料庫 $TARGET；請換一個 --target-db 名稱（預設會用 buddha_restore_日期時間）" >&2
  exit 2
fi

WORK=$(mktemp -d)
CREATED=0
cleanup() {
  rm -rf "$WORK"
  # 還原到一半失敗：刪掉這次自己建立的半成品資料庫，不留垃圾
  if [ "$CREATED" = 1 ]; then
    psql --no-password -d postgres -Atq -c "DROP DATABASE IF EXISTS \"$TARGET\" WITH (FORCE)" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM

say() { printf '%s\n' "$*"; }
die() { # 結束代碼 訊息
  _c="$1"
  shift
  say "錯誤：$*" >&2
  exit "$_c"
}

psql_admin() { psql --no-password -v ON_ERROR_STOP=1 -d postgres -Atq "$@"; }
psql_db() { _db="$1"; shift; psql --no-password -v ON_ERROR_STOP=1 -d "$_db" -Atq "$@"; }

# --- 1. 取得備份檔 ---
if [ "$LATEST" = 1 ]; then
  [ -n "$RCLONE_REMOTE" ] || die 2 "沒有設定 RCLONE_REMOTE，無法從雲端下載"
  say "從雲端找最新的備份：$RCLONE_REMOTE"
  _list=$(rclone lsf --files-only --max-depth 1 --include 'buddha-*.dump.age' "$RCLONE_REMOTE") ||
    die 1 "無法列出雲端檔案（請檢查 rclone 設定與網路）"
  _name=$(printf '%s\n' "$_list" | sort | tail -n 1)
  [ -n "$_name" ] || die 1 "雲端沒有任何 buddha-*.dump.age 備份"
  say "下載：$_name"
  rclone copyto "$RCLONE_REMOTE/$_name" "$WORK/$_name" --retries 3 || die 1 "下載失敗"
  FILE="$WORK/$_name"
elif [ ! -f "$FILE" ] && [ -f "$BACKUP_DIR/$FILE" ]; then
  FILE="$BACKUP_DIR/$FILE"
fi
[ -f "$FILE" ] || die 2 "找不到備份檔：$FILE"
[ -s "$FILE" ] || die 1 "備份檔是空的：$FILE"

# --- 2. 解密（如需要）---
DUMP="$FILE"
case "$FILE" in
  *.age)
    [ -n "$IDENTITY" ] || die 2 "這是加密備份（.age），請用 --age-identity 指定私鑰檔"
    [ -f "$IDENTITY" ] || die 2 "找不到私鑰檔：$IDENTITY"
    say "解密中…"
    DUMP="$WORK/restore.dump"
    if ! _err=$(age --decrypt -i "$IDENTITY" -o "$DUMP" "$FILE" 2>&1); then
      rm -f "$DUMP"
      die 3 "解密失敗（金鑰不符或檔案損毀）：$(printf '%s' "$_err" | redact | head -n 2)"
    fi
    ;;
esac
pg_restore --list "$DUMP" >/dev/null 2>&1 || die 1 "不是有效的 pg_dump 備份檔（或已損毀）"

# --- 3. 準備目標資料庫（絕不覆蓋有資料的資料庫）---
_exists=$(printf '%s\n' "SELECT 1 FROM pg_database WHERE datname = :'n'" | psql_admin -v n="$TARGET") ||
  die 1 "無法連線到資料庫伺服器"
if [ "$_exists" = 1 ]; then
  # 任何使用者物件（資料表、檢視、序列…，任何 schema）都算「有資料」
  _tables=$(psql_db "$TARGET" -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r','p','v','m','S','f') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg\\_toast%'") ||
    die 1 "無法讀取資料庫 $TARGET"
  [ "$_tables" = 0 ] || die 1 "資料庫 $TARGET 已存在且有資料，不會覆蓋。請換一個 --target-db 名稱"
  say "使用已存在的空資料庫：$TARGET"
else
  psql_admin -c "CREATE DATABASE \"$TARGET\"" || die 1 "無法建立資料庫 $TARGET（資料庫使用者需有建立資料庫的權限）"
  CREATED=1
  say "已建立新資料庫：$TARGET"
fi

# --- 4. 還原 ---
say "還原中…"
_start=$(date '+%s')
if ! _err=$(pg_restore --no-password --no-owner --no-privileges --exit-on-error --single-transaction \
  --dbname="$TARGET" "$DUMP" 2>&1); then
  die 1 "pg_restore 失敗：$(printf '%s' "$_err" | head -n 5)"
fi
CREATED=0
_secs=$(($(date '+%s') - _start))
say "還原完成（約 ${_secs} 秒）"

# --- 5. 健康檢查 ---
say ""
say "健康檢查：各資料表筆數（資料庫 $TARGET）"
_tables_list=$(psql_db "$TARGET" -c "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")
count_of() { psql_db "$1" -c "SELECT count(*) FROM \"$2\"" 2>/dev/null || echo "?"; }
for _t in $_tables_list; do
  printf '  %-28s %s\n' "$_t" "$(count_of "$TARGET" "$_t")"
done

_bad=0
for _t in users classes class_members notes schema_migrations; do
  case " $(printf '%s' "$_tables_list" | tr '\n' ' ') " in
    *" $_t "*) ;;
    *)
      say "  缺少必要資料表：$_t" >&2
      _bad=1
      ;;
  esac
done
if [ "$_bad" = 0 ]; then
  _m=$(count_of "$TARGET" schema_migrations)
  if ! is_uint "$_m" || [ "$_m" -lt 1 ]; then
    say "  schema_migrations 是空的" >&2
    _bad=1
  fi
fi

if [ "$COMPARE" = 1 ]; then
  say ""
  say "與正在使用的資料庫（$PGDATABASE）對照（差異代表備份之後有新資料）："
  for _t in $_tables_list; do
    _a=$(count_of "$TARGET" "$_t")
    _b=$(count_of "$PGDATABASE" "$_t")
    if [ "$_a" = "$_b" ]; then _mark="相同"; else _mark="不同"; fi
    printf '  %-28s 還原 %-8s 現行 %-8s %s\n' "$_t" "$_a" "$_b" "$_mark"
  done
fi

if [ "$_bad" != 0 ]; then
  die 4 "健康檢查未通過；資料庫 $TARGET 已保留供檢查"
fi
say ""
say "健康檢查通過。已還原到資料庫：$TARGET"
say "下一步：用這個資料庫啟動 app 檢查（見 docs/OPERATIONS.md「還原演練」）；確認無誤才用於正式環境。"
