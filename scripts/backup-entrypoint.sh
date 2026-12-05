#!/bin/sh
# backup 容器的進入點。
#   daemon（預設）  常駐：每天 BACKUP_HOUR 點自動備份（電腦當天沒開機，開機後會補跑）
#   now             立即備份一次                  docker compose run --rm backup now
#   check           檢查設定與連線（不備份）      docker compose run --rm backup check
#   prune           只清理過期備份
#   restore …       還原到新資料庫（見 restore.sh）
#   status          顯示最近一次備份狀態與檔案清單
#   health          Docker healthcheck 用
set -euf
umask 077
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=lib.sh
. "$SCRIPT_DIR/lib.sh"

BACKUP_HOUR="${BACKUP_HOUR:-3}"
MAX_ATTEMPTS_PER_DAY=3
RETRY_SECONDS=3600
LOCK_BUSY_WAIT=300
# 容器啟動時間標記（health 用：全新安裝、還沒有任何備份紀錄時，只在啟動後 26 小時內算健康）
STARTED_FILE="${BACKUP_STARTED_FILE:-/tmp/.backup-started}"
FRESH_GRACE_MIN=1560

check_hour() {
  if ! is_uint "$BACKUP_HOUR" || [ "$BACKUP_HOUR" -gt 23 ]; then
    echo "BACKUP_HOUR 必須是 0 到 23 的整數（目前設定不合法）" >&2
    exit 2
  fi
}

cmd_check() {
  _ng=0
  ok() { printf 'OK  %s\n' "$*"; }
  ng() { printf 'NG  %s\n' "$*"; _ng=1; }

  if [ -d "$BACKUP_DIR" ] && [ -w "$BACKUP_DIR" ]; then ok "備份資料夾可寫入"; else ng "備份資料夾不存在或不可寫入"; fi
  if pg_isready -q -t 5 && psql --no-password -Atqc 'SELECT 1' >/dev/null 2>&1; then
    ok "可連線到資料庫 $PGDATABASE@$PGHOST"
  else
    ng "無法連線到資料庫（請檢查 POSTGRES_PASSWORD 與 db 是否已啟動）"
  fi
  _rc=0
  validate_age_keys || _rc=$?
  case "$_rc" in
    0) ok "AGE_PUBLIC_KEY 格式正確" ;;
    1) ng "AGE_PUBLIC_KEY 未設定（只會有本機備份）" ;;
    3) ng "AGE_PUBLIC_KEY 是私鑰！請改填公鑰（age1…），並立即更換這把金鑰" ;;
    *) ng "AGE_PUBLIC_KEY 格式不正確" ;;
  esac
  if [ -z "$RCLONE_REMOTE" ]; then
    ng "RCLONE_REMOTE 未設定（不會上傳雲端）"
  elif ! validate_rclone_remote "$RCLONE_REMOTE"; then
    ng "RCLONE_REMOTE 格式不正確：要是「遠端名稱:資料夾」（例：gdrive:buddha-backups），資料夾不可空白或是雲端根目錄"
  elif _e=$(rclone mkdir "$RCLONE_REMOTE" --retries 1 --contimeout 15s --timeout 30s 2>&1) &&
    _e=$(rclone lsf "$RCLONE_REMOTE" --max-depth 1 --retries 1 --contimeout 15s --timeout 30s 2>&1); then
    ok "雲端資料夾可存取：$RCLONE_REMOTE"
  else
    ng "無法存取雲端資料夾 $RCLONE_REMOTE：$(printf '%s' "$_e" | redact | head -n 2)"
  fi
  return "$_ng"
}

cmd_health() {
  # 最近一次備份失敗，或超過 2 天沒有成功 → 不健康（docker compose ps 會顯示 unhealthy）
  if [ -f "$STATUS_FILE" ] && grep -q '"status": "failed"' "$STATUS_FILE"; then
    exit 1
  fi
  if [ -f "$BACKUP_DIR/.last_success" ]; then
    if [ -n "$(find "$BACKUP_DIR/.last_success" -prune -mmin +2880)" ]; then exit 1; fi
    exit 0
  fi
  # 全新安裝：還沒有成功紀錄、也沒有狀態檔（第一次排程時間還沒到）。
  # 只在容器啟動後 26 小時內算健康；超過還是沒有任何紀錄，代表排程根本沒跑 → 不健康。
  if [ ! -f "$STATUS_FILE" ] && [ -f "$STARTED_FILE" ] && [ -n "$(find "$STARTED_FILE" -prune -mmin +"$FRESH_GRACE_MIN")" ]; then
    exit 1
  fi
  exit 0
}

cmd_status() {
  if [ -f "$STATUS_FILE" ]; then cat "$STATUS_FILE"; else echo "尚未執行過備份"; fi
  echo "---- 本機備份檔 ----"
  _files=$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'buddha-*' -exec ls -l {} + 2>/dev/null || true)
  if [ -n "$_files" ]; then printf '%s\n' "$_files"; else echo "（沒有）"; fi
  if [ -n "$RCLONE_REMOTE" ]; then
    echo "---- 雲端備份檔（$RCLONE_REMOTE）----"
    rclone lsl "$RCLONE_REMOTE" --max-depth 1 --include 'buddha-*.dump.age' --retries 1 --contimeout 15s --timeout 30s 2>&1 | redact || true
  fi
}

# 是否該執行：今天已到 BACKUP_HOUR、今天還沒成功、且重試次數與間隔未超限
due() {
  _today=$(date '+%Y%m%d')
  _h=$(date '+%H')
  _h=${_h#0}
  _h=${_h:-0}
  [ "$_h" -ge "$BACKUP_HOUR" ] || return 1
  [ "$(cat "$BACKUP_DIR/.last_success_day" 2>/dev/null || true)" != "$_today" ] || return 1
  if [ -f "$BACKUP_DIR/.attempts" ]; then
    read -r _day _count _epoch <"$BACKUP_DIR/.attempts" || true
    if [ "${_day:-}" = "$_today" ]; then
      [ "${_count:-0}" -lt "$MAX_ATTEMPTS_PER_DAY" ] || return 1
      [ $(($(date '+%s') - ${_epoch:-0})) -ge "$RETRY_SECONDS" ] || return 1
    fi
  fi
  return 0
}

record_attempt() {
  _today=$(date '+%Y%m%d')
  _count=0
  if [ -f "$BACKUP_DIR/.attempts" ]; then
    read -r _day _c _e <"$BACKUP_DIR/.attempts" || true
    [ "${_day:-}" = "$_today" ] && _count=${_c:-0}
  fi
  printf '%s %s %s\n' "$_today" $((_count + 1)) "$(date '+%s')" >"$BACKUP_DIR/.attempts"
}

cmd_daemon() {
  check_hour
  SLEEP_PID=""
  trap 'log INFO "收到停止訊號，備份服務結束"; [ -z "$SLEEP_PID" ] || kill "$SLEEP_PID" 2>/dev/null; exit 0' INT TERM
  log INFO "備份服務啟動：每天 $(printf '%02d' "$BACKUP_HOUR"):00（時區 ${TZ:-UTC}）執行；保留 $BACKUP_RETENTION_DAYS 天"
  date '+%s' >"$STARTED_FILE" 2>/dev/null || true
  # 上次容器被強制結束（斷電、docker kill）可能留下鎖：服務剛啟動時，超過 10 分鐘沒更新的鎖一定是殘留
  if [ -d "$LOCK_DIR" ] && reap_stale_lock "$LOCK_DIR" 10; then
    log WARN "移除上次殘留的鎖（超過 10 分鐘沒有更新）"
  fi
  _rc=0
  validate_age_keys || _rc=$?
  if [ "$_rc" != 0 ] || [ -z "$RCLONE_REMOTE" ]; then
    log WARN "尚未完成雲端備份設定（AGE_PUBLIC_KEY／RCLONE_REMOTE），目前只會做本機備份。請見 docs/INSTALL.md"
  fi
  if [ -n "$RCLONE_REMOTE" ] && ! validate_rclone_remote "$RCLONE_REMOTE"; then
    log WARN "RCLONE_REMOTE 格式不正確（要是「遠端名稱:資料夾」，不可是雲端根目錄），備份會因設定錯誤而失敗"
  fi
  _wait_until=0
  while :; do
    if [ "$(date '+%s')" -ge "$_wait_until" ] && due; then
      _brc=0
      sh "$SCRIPT_DIR/backup.sh" run || _brc=$?
      case "$_brc" in
        0) record_attempt ;;
        7)
          # 另一個備份正在執行：不算一次嘗試，也不寫失敗；等一會兒再看
          log WARN "備份被鎖擋住（另一個備份正在執行），$LOCK_BUSY_WAIT 秒後再檢查；不計入今天的嘗試次數"
          _wait_until=$(($(date '+%s') + LOCK_BUSY_WAIT))
          ;;
        *)
          record_attempt
          log WARN "這次備份未成功（結束代碼 $_brc）；最多每小時重試，一天最多 $MAX_ATTEMPTS_PER_DAY 次"
          ;;
      esac
    fi
    sleep 60 &
    SLEEP_PID=$!
    wait "$SLEEP_PID" || true
  done
}

CMD="${1:-daemon}"
[ $# -eq 0 ] || shift
case "$CMD" in
  daemon) cmd_daemon ;;
  now) exec sh "$SCRIPT_DIR/backup.sh" run ;;
  prune) exec sh "$SCRIPT_DIR/backup.sh" prune ;;
  restore) exec sh "$SCRIPT_DIR/restore.sh" "$@" ;;
  check) cmd_check ;;
  status) cmd_status ;;
  health) cmd_health ;;
  *)
    echo "用法：backup-entrypoint.sh daemon|now|check|prune|restore|status|health" >&2
    exit 2
    ;;
esac
