#!/bin/sh
# 每日備份：pg_dump（custom 格式）→ 本機 → age 加密 → rclone 上傳 → 清理 30 天前的檔案。
#
# 用法：backup.sh run     執行一次完整備份（也會清理過期檔案）
#       backup.sh prune   只清理過期檔案
#
# 結束代碼：0 成功（含「只做了本機備份」、以及「備份成功但事後清理雲端失敗」＝status partial）；
#           2 設定錯誤；3 pg_dump 失敗；4 加密失敗；5 上傳失敗；6 清理失敗（只有 prune 指令會回 6，
#           或它拒絕清理）；7 另一個備份正在執行（不寫狀態檔、不算一次嘗試）；8 磁碟空間不足。
# 失敗時 status.json 會寫 "status": "failed" 與原因；日誌在 BACKUP_DIR/backup.log。
# 清理規則：以檔名內的日期判斷是否超過 BACKUP_RETENTION_DAYS；本機（.dump 與 .cloud-pending 內的 .dump.age）
#           與雲端各自「最新的 3 個」不論多舊都不刪；只處理符合 buddha-YYYYMMDD-HHMM.dump[.age] 的檔名。
# 環境變數見 .env.example；PG* 連線資訊由 compose 提供。不把任何祕密寫入日誌。
set -euf
umask 077
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=lib.sh
. "$SCRIPT_DIR/lib.sh"

MODE="${1:-run}"
MIN_FREE_MB="${BACKUP_MIN_FREE_MB:-200}"

ST_STATUS=failed
ST_STAGE=init
ST_REASON=""
ST_CLOUD=not_attempted
ST_DUMP=""
ST_DUMP_BYTES=0
ST_AGE=""
ST_AGE_BYTES=0
ST_PRUNED_LOCAL=0
ST_PRUNED_REMOTE=0
ST_PRUNE_ERROR=""
ST_STARTED=$(timestamp_iso)
LOCK_HELD=0
NO_STATUS=0
KEEP_NEWEST=3
LOCK_STALE_MIN=60

write_status() {
  [ "$NO_STATUS" = 0 ] || return 0
  _last=""
  [ -f "$BACKUP_DIR/.last_success" ] && _last=$(cat "$BACKUP_DIR/.last_success")
  _tmp="$STATUS_FILE.tmp.$$"
  if {
    printf '{\n'
    printf '  "status": "%s",\n' "$ST_STATUS"
    printf '  "stage": "%s",\n' "$ST_STAGE"
    printf '  "reason": "%s",\n' "$(json_str "$ST_REASON")"
    printf '  "started_at": "%s",\n' "$ST_STARTED"
    printf '  "finished_at": "%s",\n' "$(timestamp_iso)"
    printf '  "last_success_at": "%s",\n' "$_last"
    printf '  "dump_file": "%s",\n' "$ST_DUMP"
    printf '  "dump_bytes": %s,\n' "$ST_DUMP_BYTES"
    printf '  "encrypted_file": "%s",\n' "$ST_AGE"
    printf '  "encrypted_bytes": %s,\n' "$ST_AGE_BYTES"
    printf '  "cloud": "%s",\n' "$ST_CLOUD"
    printf '  "retention_days": %s,\n' "$BACKUP_RETENTION_DAYS"
    printf '  "pruned_local": %s,\n' "$ST_PRUNED_LOCAL"
    printf '  "pruned_remote": %s,\n' "$ST_PRUNED_REMOTE"
    printf '  "prune_error": "%s"\n' "$(json_str "$ST_PRUNE_ERROR")"
    printf '}\n'
  } >"$_tmp" 2>/dev/null; then
    mv -f "$_tmp" "$STATUS_FILE"
  fi
  # 狀態檔也放一份到雲端（沒有祕密）；失敗不影響備份結果
  # （設定不合法的 RCLONE_REMOTE 絕不拿來寫檔：例如 `.` 會寫到目前資料夾、`/` 會寫到根目錄）
  if [ -n "$RCLONE_REMOTE" ] && validate_rclone_remote "$RCLONE_REMOTE" && command -v rclone >/dev/null 2>&1; then
    rclone copyto "$STATUS_FILE" "$RCLONE_REMOTE/status.json" --retries 1 --contimeout 15s --timeout 30s >/dev/null 2>&1 || true
  fi
}

release_lock() {
  if [ "$LOCK_HELD" = 1 ]; then
    # 只釋放「自己的」鎖：萬一鎖已被當成殘留清掉、又被別的行程取得，不能誤刪
    if [ ! -f "$LOCK_DIR/info" ] || lock_is_mine "$LOCK_DIR"; then
      rm -rf "$LOCK_DIR"
    fi
    LOCK_HELD=0
  fi
}

fail() { # 結束代碼 階段 原因
  ST_STATUS=failed
  ST_STAGE="$2"
  ST_REASON=$(printf '%s' "$3" | redact)
  log ERROR "備份失敗（階段：$2）：$ST_REASON"
  write_status
  exit "$1"
}

acquire_lock() {
  # 同一時間只允許一個備份（常駐排程與手動 `now` 可能同時發生）。
  # 鎖內記錄「主機名 pid 時間」；超過 LOCK_STALE_MIN 分鐘沒有更新視為殘留（當機或被強制結束）並清除。
  if [ -d "$LOCK_DIR" ] && reap_stale_lock "$LOCK_DIR" "$LOCK_STALE_MIN"; then
    log WARN "移除殘留的鎖（超過 $LOCK_STALE_MIN 分鐘沒有更新）"
  fi
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    LOCK_HELD=1
    lock_write_info "$LOCK_DIR"
    return 0
  fi
  return 1
}

# 清理一個資料夾內「符合檔名格式」的備份檔：最新的 KEEP_NEWEST 個不論多舊都保留，其餘依檔名日期判斷。
# 全程只用 BACKUP_DIR 底下的絕對路徑，檔名一律加引號，不會碰到資料夾外或格式不符的檔案。
# prune_local_dir 資料夾 副檔名 → 刪除數放在 PRUNED_N
prune_local_dir() {
  PRUNED_N=0
  _dir="$1"
  _ext="$2"
  [ -d "$_dir" ] || return 0
  _names=$(cd "$_dir" && find . -maxdepth 1 -type f -name "buddha-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9].$_ext" | sed 's#^\./##' | sort -r)
  [ -n "$_names" ] || return 0
  _i=0
  while IFS= read -r _n; do
    [ -n "$_n" ] || continue
    _i=$((_i + 1))
    [ "$_i" -gt "$KEEP_NEWEST" ] || continue
    if file_is_expired "$_n" "$_dir/$_n" "$BACKUP_RETENTION_DAYS"; then
      if rm -f -- "$_dir/$_n"; then
        log INFO "已刪除過期的本機備份：$_n"
        PRUNED_N=$((PRUNED_N + 1))
      fi
    fi
  done <<EOF
$_names
EOF
}

prune_local() {
  prune_local_dir "$BACKUP_DIR" dump
  _n1=$PRUNED_N
  prune_local_dir "$PENDING_DIR" dump.age
  ST_PRUNED_LOCAL=$((_n1 + PRUNED_N))
  # 遺留的暫存檔（pg_dump 中途被中斷）
  find "$BACKUP_DIR" -maxdepth 2 -type f -name '.tmp-*' -mmin +1440 -exec rm -f {} + 2>/dev/null || true
}

# 雲端清理：只列出資料夾第一層（--max-depth 1），只刪符合檔名格式、過期且不在最新 KEEP_NEWEST 個內的檔案；
# 一個一個以 deletefile 刪（不使用遞迴的 delete），不會碰子資料夾或其他檔案。
prune_remote() {
  ST_PRUNED_REMOTE=0
  [ -n "$RCLONE_REMOTE" ] || return 0
  _list=$(rclone lsf --files-only --max-depth 1 --include 'buddha-*.dump.age' "$RCLONE_REMOTE" 2>&1) || {
    ST_REASON="列出雲端檔案失敗：$_list"
    return 1
  }
  _names=$(printf '%s\n' "$_list" | grep -E '^buddha-[0-9]{8}-[0-9]{4}\.dump\.age$' | sort -r || true)
  [ -n "$_names" ] || return 0
  _i=0
  _n=0
  _bad=""
  while IFS= read -r _f; do
    [ -n "$_f" ] || continue
    _i=$((_i + 1))
    [ "$_i" -gt "$KEEP_NEWEST" ] || continue
    if file_is_expired "$_f" "" "$BACKUP_RETENTION_DAYS"; then
      if _out=$(rclone deletefile --drive-use-trash=false "$RCLONE_REMOTE/$_f" 2>&1); then
        log INFO "已刪除過期的雲端備份：$_f"
        _n=$((_n + 1))
      else
        _bad="$_bad $_f：$_out"
      fi
    fi
  done <<EOF
$_names
EOF
  ST_PRUNED_REMOTE=$_n
  if [ -n "$_bad" ]; then
    ST_REASON="刪除雲端過期檔案失敗：$_bad"
    return 1
  fi
}

encrypt_file() { # 來源 目的（對 AGE_PUBLIC_KEY 內每把公鑰加密）
  _in="$1"
  _out="$2"
  set --
  for _k in $AGE_PUBLIC_KEY; do set -- "$@" -r "$_k"; done
  age "$@" -o "$_out" "$_in" 2>&1
}

check_config() {
  if ! is_uint "$BACKUP_RETENTION_DAYS" || [ "$BACKUP_RETENTION_DAYS" -lt 1 ]; then
    fail 2 config "BACKUP_RETENTION_DAYS 必須是 1 以上的整數"
  fi
  if [ ! -d "$BACKUP_DIR" ] || [ ! -w "$BACKUP_DIR" ]; then
    fail 2 config "備份資料夾不存在或不可寫入（BACKUP_DIR）"
  fi
  case "$BACKUP_DIR" in
    /*) ;;
    *) fail 2 config "BACKUP_DIR 必須是絕對路徑" ;;
  esac
  CLOUD=0
  if [ -n "$RCLONE_REMOTE" ] && ! validate_rclone_remote "$RCLONE_REMOTE"; then
    fail 2 config "RCLONE_REMOTE 格式不正確：必須是「遠端名稱:資料夾」（例：gdrive:buddha-backups），資料夾不可空白、不可是雲端根目錄"
  fi
  _rc=0
  validate_age_keys || _rc=$?
  case "$_rc" in
    0)
      [ -n "$RCLONE_REMOTE" ] || fail 2 config "有設定 AGE_PUBLIC_KEY 但沒有 RCLONE_REMOTE；兩者需同時設定"
      CLOUD=1
      ;;
    1)
      [ -z "$RCLONE_REMOTE" ] || fail 2 config "有設定 RCLONE_REMOTE 但沒有 AGE_PUBLIC_KEY；兩者需同時設定"
      ;;
    3) fail 2 config "AGE_PUBLIC_KEY 看起來是「私鑰」（AGE-SECRET-KEY-…）。請只填公鑰（age1… 開頭），私鑰絕不可放在伺服器上" ;;
    *) fail 2 config "AGE_PUBLIC_KEY 格式不正確（公鑰應為 age1… 開頭）" ;;
  esac
}

run_backup() {
  check_config
  if ! acquire_lock; then
    # 鎖被占用不是備份失敗：不覆寫 status.json、不算一次嘗試（結束代碼 7）
    log WARN "另一個備份正在執行，這次略過（若確定沒有，約 $LOCK_STALE_MIN 分鐘後鎖會自動視為殘留；或刪除備份資料夾內的 .lock 資料夾）"
    exit 7
  fi

  _free_kb=$(df -Pk "$BACKUP_DIR" | awk 'NR==2 {print $4}')
  if is_uint "$_free_kb" && [ "$_free_kb" -lt $((MIN_FREE_MB * 1024)) ]; then
    fail 8 disk "備份資料夾剩餘空間不足 ${MIN_FREE_MB} MB"
  fi

  _name="buddha-$(date '+%Y%m%d-%H%M')"
  ST_DUMP="$_name.dump"
  _dump="$BACKUP_DIR/$ST_DUMP"
  _tmp="$BACKUP_DIR/.tmp-$ST_DUMP.$$"   # 加上行程編號：就算兩個備份同一分鐘執行，暫存檔也不會互相覆蓋
  log INFO "開始備份資料庫 $PGDATABASE → $ST_DUMP"

  ST_STAGE=pg_dump
  lock_write_info "$LOCK_DIR"
  _err=$(pg_dump --no-password --format=custom --file="$_tmp" 2>&1) || {
    rm -f "$_tmp"
    ST_DUMP=""
    fail 3 pg_dump "pg_dump 失敗：$_err"
  }
  if [ ! -s "$_tmp" ] || ! _err=$(pg_restore --list "$_tmp" 2>&1 >/dev/null); then
    rm -f "$_tmp"
    ST_DUMP=""
    fail 3 pg_dump "備份檔為空或無法讀取：${_err:-空檔案}"
  fi
  mv -f "$_tmp" "$_dump"
  ST_DUMP_BYTES=$(file_size "$_dump")
  log INFO "本機備份完成：$ST_DUMP（$ST_DUMP_BYTES 位元組）"

  if [ "$CLOUD" = 1 ]; then
    ST_STAGE=encrypt
    lock_write_info "$LOCK_DIR"
    mkdir -p "$PENDING_DIR"
    ST_AGE="$ST_DUMP.age"
    _age_tmp="$PENDING_DIR/.tmp-$ST_AGE.$$"
    _err=$(encrypt_file "$_dump" "$_age_tmp") || {
      rm -f "$_age_tmp"
      ST_AGE=""
      fail 4 encrypt "age 加密失敗：$_err"
    }
    [ -s "$_age_tmp" ] || fail 4 encrypt "加密後的檔案是空的"
    mv -f "$_age_tmp" "$PENDING_DIR/$ST_AGE"
    ST_AGE_BYTES=$(file_size "$PENDING_DIR/$ST_AGE")

    ST_STAGE=upload
    lock_write_info "$LOCK_DIR"
    ST_CLOUD=failed
    # move：上傳成功才刪本機暫存；先前失敗而留下的檔案也會一併補傳
    _err=$(rclone move "$PENDING_DIR" "$RCLONE_REMOTE" --include 'buddha-*.dump.age' --retries 3 2>&1) ||
      fail 5 upload "rclone 上傳失敗：$_err"
    # 只取標準輸出：rclone 的提示（例如找不到設定檔的 NOTICE）走標準錯誤，混進來會讓大小比對誤判
    _remote_size=$(rclone lsf --format s --files-only --include "$ST_AGE" "$RCLONE_REMOTE" 2>/dev/null) ||
      fail 5 upload "上傳後無法在雲端確認檔案（rclone lsf 失敗）"
    if [ "$_remote_size" != "$ST_AGE_BYTES" ]; then
      fail 5 upload "雲端檔案大小（${_remote_size:-找不到}）與本機（$ST_AGE_BYTES）不符"
    fi
    ST_CLOUD=ok
    log INFO "雲端上傳完成：$RCLONE_REMOTE/$ST_AGE（$ST_AGE_BYTES 位元組）"
  else
    ST_CLOUD=skipped
    log WARN "未設定 AGE_PUBLIC_KEY 與 RCLONE_REMOTE，略過加密與雲端上傳（只有本機備份）"
  fi

  # 到這裡備份已經確實完成（本機；有設定雲端的話連上傳也驗證過）→ 立刻記下成功時間。
  # 之後的清理若失敗，只算警告，不能讓排程把已經成功的備份再重做、也不能讓服務被標成 unhealthy。
  timestamp_iso >"$BACKUP_DIR/.last_success"
  date '+%Y%m%d' >"$BACKUP_DIR/.last_success_day"

  ST_STAGE=prune
  lock_write_info "$LOCK_DIR"
  prune_local
  if [ "$CLOUD" = 1 ] && ! prune_remote; then
    ST_PRUNE_ERROR=$(printf '%s' "$ST_REASON" | redact)
    log WARN "備份已成功，但清理雲端過期檔案失敗（下次備份會再試）：$ST_PRUNE_ERROR"
  fi

  ST_STAGE="done"
  ST_STATUS=ok
  ST_REASON=""
  if [ "$CLOUD" = 0 ]; then
    ST_STATUS=partial
    ST_REASON="未設定 AGE_PUBLIC_KEY 與 RCLONE_REMOTE，只有本機備份，沒有雲端備份"
  elif [ -n "$ST_PRUNE_ERROR" ]; then
    ST_STATUS=partial
    ST_STAGE=prune
    ST_REASON="備份與上傳都成功，但清理雲端過期檔案失敗（下次備份會再試）：$ST_PRUNE_ERROR"
  fi
  write_status
  log INFO "備份結束：狀態 $ST_STATUS（本機清理 $ST_PRUNED_LOCAL 個、雲端清理 $ST_PRUNED_REMOTE 個）"
}

trap 'release_lock' EXIT
trap 'release_lock; exit 143' INT TERM

case "$MODE" in
  run) run_backup ;;
  prune)
    NO_STATUS=1
    check_config
    # 手動清理的保險：最近 2 天沒有成功的備份、或本機一個備份檔都沒有時拒絕（避免在備份壞掉時把舊檔刪光）
    if [ ! -f "$BACKUP_DIR/.last_success" ] || [ -n "$(find "$BACKUP_DIR/.last_success" -prune -mmin +2880 2>/dev/null)" ]; then
      log ERROR "拒絕清理：最近 2 天內沒有成功的備份紀錄（.last_success）。請先確認備份正常（backup-entrypoint.sh now）"
      exit 6
    fi
    if [ -z "$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'buddha-*.dump' 2>/dev/null | head -n 1)" ]; then
      log ERROR "拒絕清理：本機沒有任何備份檔，清理後會變成 0 個"
      exit 6
    fi
    prune_local
    if [ "$CLOUD" = 1 ] && ! prune_remote; then
      log ERROR "清理失敗：$ST_REASON"
      exit 6
    fi
    log INFO "清理完成（本機 $ST_PRUNED_LOCAL 個、雲端 $ST_PRUNED_REMOTE 個）"
    ;;
  *)
    echo "用法：backup.sh run|prune" >&2
    exit 2
    ;;
esac
