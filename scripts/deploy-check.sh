#!/bin/sh
# 部署檢查（M7 驗收 9 的自動化部分；Windows 請看 docs/DEPLOY-CHECKLIST.md 的 PowerShell 版）。
# 用法（在 repo 根目錄）：sh scripts/deploy-check.sh            設定檢查＋實際連線檢查
#                         sh scripts/deploy-check.sh --offline  只檢查 .env
# 結束代碼：0 全部通過；1 有未通過的項目。不會印出任何祕密的值。
set -eu

ENV_FILE="${ENV_FILE:-.env}"
OFFLINE=0
[ "${1:-}" = "--offline" ] && OFFLINE=1
fails=0
ok() { printf 'OK  %s\n' "$*"; }
ng() { printf 'NG  %s\n' "$*"; fails=$((fails + 1)); }
check() { # 描述 條件結果（0＝通過）
  if [ "$2" = 0 ]; then ok "$1"; else ng "$1"; fi
}
# t 描述 指令…：指令成功就算通過（不受 set -e 影響）
t() {
  _d="$1"
  shift
  if "$@"; then ok "$_d"; else ng "$_d"; fi
}

if [ ! -f "$ENV_FILE" ]; then
  echo "找不到 $ENV_FILE（請先 cp .env.example .env 並填寫）" >&2
  exit 1
fi

# 讀 .env 的值：取第一個「KEY=」、去掉行內註解與前後空白與引號；不使用 source，避免執行 .env 內容
val() {
  sed -n "s/^$1=//p" "$ENV_FILE" | head -n 1 | sed -e 's/[[:space:]]#.*$//' -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}

POSTGRES_PASSWORD=$(val POSTGRES_PASSWORD)
DATABASE_URL=$(val DATABASE_URL)
SESSION_SECRET=$(val SESSION_SECRET)
NODE_ENV=$(val NODE_ENV)
TEST_LOGIN_ENABLED=$(val TEST_LOGIN_ENABLED)
BASE_URL=$(val BASE_URL)
GOOGLE_CLIENT_ID=$(val GOOGLE_CLIENT_ID)
GOOGLE_CLIENT_SECRET=$(val GOOGLE_CLIENT_SECRET)
OWNER_EMAIL=$(val OWNER_EMAIL)
AGE_PUBLIC_KEY=$(val AGE_PUBLIC_KEY)
RCLONE_REMOTE=$(val RCLONE_REMOTE)

echo "== .env 設定 =="
case "$POSTGRES_PASSWORD" in
  '' | change-me | changeme | password | postgres) check "POSTGRES_PASSWORD 不是預設值或空白" 1 ;;
  *) check "POSTGRES_PASSWORD 不是預設值或空白" 0 ;;
esac
case "$DATABASE_URL" in
  *change-me*) check "DATABASE_URL 內沒有預設密碼 change-me" 1 ;;
  '') check "DATABASE_URL 已設定" 1 ;;
  *)
    case "$DATABASE_URL" in
      *"$POSTGRES_PASSWORD"*) check "DATABASE_URL 的密碼與 POSTGRES_PASSWORD 一致" 0 ;;
      *) check "DATABASE_URL 的密碼與 POSTGRES_PASSWORD 一致" 1 ;;
    esac
    ;;
esac
t "SESSION_SECRET 至少 32 字元" [ "${#SESSION_SECRET}" -ge 32 ]
t "NODE_ENV=production" [ "$NODE_ENV" = production ]
case "$TEST_LOGIN_ENABLED" in 0 | '') check "TEST_LOGIN_ENABLED 為 0" 0 ;; *) check "TEST_LOGIN_ENABLED 為 0" 1 ;; esac
case "$BASE_URL" in
  https://*pc-name.tailnet-name*) check "BASE_URL 已改成你自己的 Funnel 網址（不是範例）" 1 ;;
  https://*/ ) check "BASE_URL 結尾不可有斜線" 1 ;;
  https://*) check "BASE_URL 是 https 網址" 0 ;;
  *) check "BASE_URL 是 https 網址" 1 ;;
esac
t "Google 用戶端 ID 已填" [ -n "$GOOGLE_CLIENT_ID" ]
t "Google 用戶端密鑰已填" [ -n "$GOOGLE_CLIENT_SECRET" ]
case "$OWNER_EMAIL" in '' | owner@example.com) check "OWNER_EMAIL 已設為你的 Google 帳號" 1 ;; *) check "OWNER_EMAIL 已設為你的 Google 帳號" 0 ;; esac
case "$AGE_PUBLIC_KEY" in
  age1*) check "AGE_PUBLIC_KEY 是公鑰（age1…）" 0 ;;
  *) check "AGE_PUBLIC_KEY 是公鑰（age1…；不是私鑰、不可留空）" 1 ;;
esac
t "RCLONE_REMOTE 已設定" [ -n "$RCLONE_REMOTE" ]
if git ls-files --error-unmatch "$ENV_FILE" >/dev/null 2>&1; then
  check "$ENV_FILE 沒有被 git 追蹤" 1
else
  check "$ENV_FILE 沒有被 git 追蹤" 0
fi

if [ "$OFFLINE" = 1 ]; then
  echo "（--offline：略過連線檢查）"
  [ "$fails" = 0 ] && exit 0
  echo "共 $fails 項未通過" >&2
  exit 1
fi

echo "== 實際連線 =="
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$@" || true; }
t "本機 /healthz 回 200" [ "$(code http://127.0.0.1:3000/healthz)" = 200 ]
t "對外網址 $BASE_URL/healthz 回 200（Funnel 有效）" [ "$(code "$BASE_URL/healthz")" = 200 ]
if curl -s --max-time 15 "$BASE_URL/" | grep -q '本站為研討班自學用，非福智官方網站'; then
  check "首頁頁尾聲明存在" 0
else
  check "首頁頁尾聲明存在" 1
fi
admin=$(code "$BASE_URL/admin")
case "$admin" in 301 | 302 | 303 | 307 | 401 | 403 | 404) check "/admin 對訪客不可進入（回 $admin）" 0 ;; *) check "/admin 對訪客不可進入（回 $admin）" 1 ;; esac
t "POST /auth/test-login 回 404" [ "$(code -X POST -H "Origin: $BASE_URL" "$BASE_URL/auth/test-login")" = 404 ]

if command -v docker >/dev/null 2>&1; then
  uid=$(docker compose exec -T app id -u 2>/dev/null || echo "")
  # 注意：不能寫成 `t … [ -n "$uid" ] && [ … ]`——那會被解析成 `(t …) && […]`，uid 為 0 時 t 之後的測試失敗會讓 set -e 無聲結束
  # shellcheck disable=SC2016  # $1 要留給 sh -c 內層展開
  t "app 不以 root 執行（uid=${uid:-?}）" sh -c '[ -n "$1" ] && [ "$1" != 0 ]' _ "$uid"
  if docker compose ps --format '{{.Name}} {{.Health}}' 2>/dev/null | grep -q unhealthy; then
    check "沒有 unhealthy 的服務" 1
  else
    check "沒有 unhealthy 的服務" 0
  fi
fi

echo
if [ "$fails" = 0 ]; then
  echo "全部通過"
  exit 0
fi
echo "共 $fails 項未通過" >&2
exit 1
