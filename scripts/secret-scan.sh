#!/bin/sh
# 秘密檢查（M7 驗收 11）：repo 內不得有 .env、金鑰、token。
# 用法（在 repo 根目錄）：sh scripts/secret-scan.sh            檢查目前追蹤的檔案
#                         sh scripts/secret-scan.sh --history  另外檢查全部 git 歷史
# 結束代碼：0 乾淨；1 發現問題。輸出只列檔名與行號，不印出疑似祕密的內容。
set -eu

cd "$(git rev-parse --show-toplevel)"
bad=0

# 1. 不應被追蹤的檔案
tracked=$(git ls-files | grep -E '(^|/)\.env($|\.)|\.(dump|age|pem|key)$|(^|/)rclone\.conf$|(^|/)age-key[^/]*\.txt$|(^|/)key\.txt$' | grep -v -E '(^|/)\.env\.example$' || true)
if [ -n "$tracked" ]; then
  echo "NG  這些檔案不該入版控：" >&2
  echo "$tracked" | sed 's/^/      /' >&2
  bad=1
else
  echo "OK  沒有追蹤 .env、備份檔、金鑰檔或 rclone.conf"
fi

# 2. 內容樣式（age 私鑰、Google 用戶端密鑰與權杖、私鑰區塊、真實的 Google 用戶端 ID）
PATTERN='AGE-SECRET-KEY-[0-9A-Z]{20,}|GOCSPX-[0-9A-Za-z_-]{10,}|ya29\.[0-9A-Za-z_-]{20,}|1//0[0-9A-Za-z_-]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|[0-9]{8,}-[0-9a-z]{20,}\.apps\.googleusercontent\.com|"refresh_token" *: *"[^"]{10,}"'
EXCL=':(exclude)scripts/secret-scan.sh'
# 文件中的佔位字（例：GOCSPX-xxxxxxxxxxxx）不算：只用 -o 取出「符合樣式的那一段」，拿掉小寫 x 之後若只剩已知前綴，
# 才視為佔位字；同一行若另有真正的祕密，仍然會被抓到（不再整行略過）。
drop_placeholders() {
  awk '{
    i = index($0, ":"); rest = substr($0, i + 1); j = index(rest, ":")
    file = substr($0, 1, i - 1); m = substr(rest, j + 1)
    t = m; gsub(/x/, "", t)
    if (m ~ /^AGE-SECRET-KEY-X+$/) next
    if (m ~ /xxxxxxxx/ && (t == "AGE-SECRET-KEY-" || t == "GOCSPX-" || t == "ya29." || t == "1//0" || t ~ /^"refresh_token" *: *""$/)) next
    print file
  }'
}
hits=$(git grep -nIoE "$PATTERN" -- . "$EXCL" ':(exclude)server/package-lock.json' | drop_placeholders | sort -u || true)
if [ -n "$hits" ]; then
  echo "NG  下列檔案含有疑似祕密的內容（請人工確認；若是真的，立即作廢並更換）：" >&2
  echo "$hits" | sed 's/^/      /' >&2
  bad=1
else
  echo "OK  追蹤的檔案內容沒有祕密樣式"
fi

# 3. .gitignore 涵蓋這些路徑
for p in .env backups/x.dump backups/x.dump.age rclone/rclone.conf age.key; do
  if git check-ignore -q "$p"; then
    :
  else
    echo "NG  .gitignore 沒有涵蓋：$p" >&2
    bad=1
  fi
done
[ "$bad" = 0 ] && echo "OK  .gitignore 涵蓋 .env、備份資料夾、備份檔、rclone 設定、age 金鑰"

# 4. 歷史（選用）
if [ "${1:-}" = "--history" ]; then
  found=""
  HIST_MAX=2000
  commits=$(git log --all --format='%h' -G "$PATTERN" -- . "$EXCL" ':(exclude)server/package-lock.json' || true)
  total=$(printf '%s\n' "$commits" | grep -c . || true)
  for c in $(printf '%s\n' "$commits" | head -n "$HIST_MAX"); do
    if git grep -nIoE "$PATTERN" "$c" -- . "$EXCL" ':(exclude)server/package-lock.json' | sed "s/^$c://" | drop_placeholders | grep -q .; then
      found="$found $c"
    fi
  done
  if [ "$total" -gt "$HIST_MAX" ]; then
    echo "NG  歷史中符合樣式的提交有 $total 個，只檢查了最新的 $HIST_MAX 個；請調高 HIST_MAX 後重跑" >&2
    bad=1
  fi
  if [ -n "$found" ]; then
    echo "NG  git 歷史中有提交含疑似祕密的內容（提交：$found）" >&2
    bad=1
  elif [ "$total" -le "$HIST_MAX" ]; then
    echo "OK  git 歷史沒有祕密樣式（檢查了 $total 個符合樣式的提交）"
  fi
  envs=$(git log --all --name-only --format= | grep -E '(^|/)\.env$|\.(dump|age|pem)$|(^|/)rclone\.conf$' | sort -u || true)
  if [ -n "$envs" ]; then
    echo "NG  歷史中曾出現這些不該入版控的檔案：" >&2
    echo "$envs" | sed 's/^/      /' >&2
    bad=1
  fi
fi

exit "$bad"
