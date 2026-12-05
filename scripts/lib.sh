# shellcheck shell=sh
# shellcheck disable=SC2034
# 備份/還原共用函式（呼叫端須先 `set -euf`）；被 backup.sh、restore.sh、backup-entrypoint.sh 以 `.` 載入。
# POSIX sh（Alpine busybox ash、dash、bash 都可）。不得把任何祕密寫進日誌或狀態檔。

PGHOST="${PGHOST:-db}"
PGPORT="${PGPORT:-5432}"
PGUSER="${PGUSER:-buddha}"
PGDATABASE="${PGDATABASE:-buddha}"
export PGHOST PGPORT PGUSER PGDATABASE
# 讓 pg 工具的訊息固定為英文，狀態檔的原因才穩定、好搜尋
LC_MESSAGES=C
export LC_MESSAGES

BACKUP_DIR="${BACKUP_DIR:-/backups}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
AGE_PUBLIC_KEY="${AGE_PUBLIC_KEY:-}"
RCLONE_REMOTE="${RCLONE_REMOTE:-}"

STATUS_FILE="$BACKUP_DIR/status.json"
LOG_FILE="$BACKUP_DIR/backup.log"
PENDING_DIR="$BACKUP_DIR/.cloud-pending"
LOCK_DIR="$BACKUP_DIR/.lock"

timestamp_iso() { date '+%Y-%m-%dT%H:%M:%S%z'; }

# 去除可能的祕密樣式（age 私鑰、OAuth 權杖、`password=值`、連線字串內的密碼）後再輸出。
# 只遮蔽「欄位名稱＋ = 或 : ＋值」；`FATAL: password authentication failed for user "x"` 這類
# 錯誤原因文字（password 後面沒有 = 或 :）必須原樣保留。最後再把環境變數 PGPASSWORD 的值本身（若出現）一併遮蔽。
redact() {
  sed -E \
    -e 's/AGE-SECRET-KEY-[0-9A-Za-z]+/[已遮蔽]/g' \
    -e 's/ya29\.[0-9A-Za-z_-]+/[已遮蔽]/g' \
    -e 's/(Bearer )[0-9A-Za-z._~+\/=-]+/\1[已遮蔽]/g' \
    -e 's#(://[^:/@[:space:]]+):[^@/[:space:]]+@#\1:[已遮蔽]@#g' \
    -e 's/(access_token|refresh_token|id_token|client_secret|PASSWORD|[Pp]assword)("?[[:space:]]*[:=])[[:space:]]*("[^"]*"|[^[:space:],}"]+)/\1\2[已遮蔽]/g' |
    awk 'BEGIN { p = ENVIRON["PGPASSWORD"] }
      { if (length(p) >= 4) { while ((i = index($0, p)) > 0) $0 = substr($0, 1, i - 1) "[已遮蔽]" substr($0, i + length(p)) } print }'
}

# log LEVEL 訊息…：同時寫到標準輸出（docker compose logs）與 backup.log
log() {
  _lvl="$1"
  shift
  _line="$(timestamp_iso) [$_lvl] $(printf '%s' "$*" | redact)"
  printf '%s\n' "$_line"
  if [ -d "$BACKUP_DIR" ] && [ -w "$BACKUP_DIR" ]; then
    printf '%s\n' "$_line" >>"$LOG_FILE" 2>/dev/null || true
    # 簡單輪替：超過約 1 MB 就改名為 backup.log.1（只留一份）
    _sz=$(wc -c <"$LOG_FILE" 2>/dev/null || echo 0)
    if [ "$_sz" -gt 1048576 ]; then mv -f "$LOG_FILE" "$LOG_FILE.1" 2>/dev/null || true; fi
  fi
}

# 把（可能被截斷的）字串結尾不完整的 UTF-8 多位元組字元去掉，避免產生無效的 UTF-8／JSON。
# 讀標準輸入、寫標準輸出（只用 od／tail／head／wc，POSIX）。
utf8_trim() {
  _buf=$(cat)
  _len=$(printf '%s' "$_buf" | wc -c | tr -d ' ')
  [ "$_len" -gt 0 ] || return 0
  # 取最後 4 個位元組（十進位），反轉順序後從尾端往前找最後一個「ASCII 或起始位元組」
  # shellcheck disable=SC2046
  set -- $(printf '%s' "$_buf" | tail -c 4 | od -An -v -tu1)
  _rev=""
  for _b in "$@"; do _rev="$_b $_rev"; done
  # shellcheck disable=SC2086
  set -- $_rev
  _cut=0
  _k=0
  for _v in "$@"; do
    _k=$((_k + 1))
    if [ "$_v" -lt 128 ]; then
      # ASCII：尾端若跟著孤立的接續位元組（_k > 1），一併去掉
      _cut=$((_k - 1))
      break
    elif [ "$_v" -ge 192 ]; then
      if [ "$_v" -ge 240 ]; then _need=4; elif [ "$_v" -ge 224 ]; then _need=3; else _need=2; fi
      if [ "$_k" -lt "$_need" ]; then _cut=$_k; fi
      break
    fi
  done
  printf '%s' "$_buf" | head -c $((_len - _cut))
}

# JSON 字串跳脫（單行、去控制字元、最多 300 位元組，且不會把 UTF-8 字元切成一半）
json_str() {
  _js=$(printf '%s' "$1" | redact)
  printf '%s' "$_js" | head -c 300 | utf8_trim | tr '\n\r\t' '   ' | tr -d '\000-\010\013\014\016-\037' |
    sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'
}

file_size() { wc -c <"$1" | tr -d ' '; }

# 是否為正整數（含 0）
is_uint() {
  case "$1" in
    '' | *[!0-9]*) return 1 ;;
    *) return 0 ;;
  esac
}

# 驗證 AGE_PUBLIC_KEY（可用空白分隔多把公鑰）。呼叫端需已 `set -f`（關閉萬用字元展開）。
# 回傳 0＝全部格式正確；1＝空；2＝格式錯誤；3＝誤貼了私鑰。不輸出金鑰內容。
validate_age_keys() {
  [ -n "$(printf '%s' "$AGE_PUBLIC_KEY" | tr -d ' \t\r\n')" ] || return 1
  for _k in $AGE_PUBLIC_KEY; do
    case "$_k" in
      AGE-SECRET-KEY*) return 3 ;;
      age1[0-9a-z]*) ;;
      *) return 2 ;;
    esac
  done
  return 0
}

# 驗證 RCLONE_REMOTE：必須是「遠端名稱:資料夾」或「:後端:資料夾」，且資料夾路徑不可空、不可是根目錄（/、.、..）。
# 清理步驟會刪檔，所以不接受指到雲端根目錄的設定（例：`gdrive:`）。回傳 0＝合法；1＝不合法。空字串視為不合法。
validate_rclone_remote() {
  _r="$1"
  case "$_r" in
    '' | -* | *[[:cntrl:]]*) return 1 ;;
  esac
  printf '%s' "$_r" | grep -Eq '^(:[a-z][a-z0-9]*(,[A-Za-z0-9_.=-]+)*|[A-Za-z0-9_.][A-Za-z0-9_.-]*):' || return 1
  _p=$(printf '%s' "$_r" | sed -E 's/^(:[a-z][a-z0-9]*(,[A-Za-z0-9_.=-]+)*|[A-Za-z0-9_.][A-Za-z0-9_.-]*)://')
  [ -n "$_p" ] || return 1
  # 只有斜線與點（/、./、..、//）＝根目錄或上層；路徑中含 .. 也不接受
  if [ -z "$(printf '%s' "$_p" | tr -d './')" ]; then return 1; fi
  case "/$_p/" in */../*) return 1 ;; esac
  return 0
}

# 鎖（目錄）是否已過期：優先看鎖內 info 檔記錄的建立時間（主機名 pid 秒數），沒有就看目錄的修改時間。
# lock_is_stale 目錄 分鐘數 → 0＝已過期
lock_is_stale() {
  _ld="$1"
  _lm="$2"
  _le=""
  if [ -f "$_ld/info" ]; then
    read -r _lh _lp _le <"$_ld/info" || true
  fi
  if is_uint "${_le:-}"; then
    [ $(($(date '+%s') - _le)) -ge $((_lm * 60)) ]
  else
    [ -n "$(find "$_ld" -prune -mmin +"$_lm" 2>/dev/null)" ]
  fi
}

# 移除過期的鎖。以另一個 mkdir 互斥目錄（.lock.reap）保證同一時間只有一個行程做移除，
# 並在持有互斥時再確認一次仍過期，避免兩個行程先後把對方剛建立的新鎖誤刪。
# reap_stale_lock 鎖目錄 分鐘數 → 0＝已移除過期的鎖
reap_stale_lock() {
  _rd="$1"
  _rm="$2"
  [ -d "$_rd" ] || return 1
  lock_is_stale "$_rd" "$_rm" || return 1
  # 互斥目錄自己若殘留超過 5 分鐘（持有者當掉）也清掉
  if [ -d "$_rd.reap" ] && [ -n "$(find "$_rd.reap" -prune -mmin +5 2>/dev/null)" ]; then
    rmdir "$_rd.reap" 2>/dev/null || true
  fi
  mkdir "$_rd.reap" 2>/dev/null || return 1
  _ok=1
  if [ -d "$_rd" ] && lock_is_stale "$_rd" "$_rm"; then
    rm -rf "$_rd" && _ok=0
  fi
  rmdir "$_rd.reap" 2>/dev/null || true
  return "$_ok"
}

# 目前主機名（鎖的 info 檔用）
host_name() { hostname 2>/dev/null || uname -n 2>/dev/null || echo unknown; }

# 在已建立的鎖目錄內寫（或更新）info：「主機名 pid 秒數」。先寫暫存檔再改名，讀的人不會讀到半截。
# 長時間備份會在各階段重新呼叫它，當作心跳，避免被誤判為殘留。
lock_write_info() {
  if printf '%s %s %s\n' "$(host_name | tr -d ' ')" "$$" "$(date '+%s')" >"$1/info.tmp.$$" 2>/dev/null; then
    mv -f "$1/info.tmp.$$" "$1/info" 2>/dev/null || true
  fi
}

# 鎖是不是「我」的（同主機名、同 pid）。釋放鎖前先確認，避免誤刪被別人重新取得的鎖。
lock_is_mine() {
  [ -f "$1/info" ] || return 1
  read -r _mh _mp _me <"$1/info" || true
  [ "${_mh:-}" = "$(host_name | tr -d ' ')" ] && [ "${_mp:-}" = "$$" ]
}

# 把 YYYYMMDD 換成「自 1970-01-01 起的天數」（純算術，不依賴 date -d，busybox 與 GNU 結果相同）。
# 日期不合法（月不在 1–12、日不在 1–31）回傳 1。結果放在變數 DAYNUM。
day_number() {
  case "$1" in
    [0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]) ;;
    *) return 1 ;;
  esac
  _y=${1%????}
  _md=${1#????}
  _m=${_md%??}
  _d=${_md#??}
  _m=${_m#0}
  _d=${_d#0}
  _y=${_y#"${_y%%[!0]*}"}
  [ "${_m:-0}" -ge 1 ] && [ "${_m:-0}" -le 12 ] && [ "${_d:-0}" -ge 1 ] && [ "${_d:-0}" -le 31 ] || return 1
  [ "${_y:-0}" -ge 1970 ] || return 1
  if [ "$_m" -le 2 ]; then _y=$((_y - 1)); _mp=$((_m + 9)); else _mp=$((_m - 3)); fi
  _era=$((_y / 400))
  _yoe=$((_y - _era * 400))
  _doy=$(((153 * _mp + 2) / 5 + _d - 1))
  _doe=$((_yoe * 365 + _yoe / 4 - _yoe / 100 + _doy))
  DAYNUM=$((_era * 146097 + _doe - 719468))
}

# 備份檔是否已過期：file_is_expired 檔名 完整路徑或空字串 保留天數 → 0＝已過期。
# 以「檔名內的日期」為準（buddha-YYYYMMDD-HHMM.dump[.age]）：時鐘被調整、檔案被複製時修改時間都不可靠；
# 只有檔名日期無法解析時才退回修改時間（雲端沒有路徑可看 → 視為未過期，不清理）。
file_is_expired() {
  _fn="$1"
  _fp="${2:-}"
  _fd="$3"
  _ymd=${_fn#buddha-}
  _ymd=${_ymd%%-*}
  if day_number "$_ymd"; then
    _then=$DAYNUM
    day_number "$(date '+%Y%m%d')" || return 1
    [ $((DAYNUM - _then)) -gt "$_fd" ]
    return
  fi
  [ -n "$_fp" ] && [ -f "$_fp" ] && [ -n "$(find "$_fp" -prune -mmin +$((_fd * 1440)) -print 2>/dev/null)" ]
}

cloud_configured() {
  [ -n "$RCLONE_REMOTE" ] && validate_age_keys
}
