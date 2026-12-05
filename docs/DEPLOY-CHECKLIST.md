# 部署檢查清單

每次**首次上線**與**重大更新**都照這份逐項勾選（`engineering:deploy-checklist`）。完成後把勾好的清單貼在 PR 描述。
Windows 用 PowerShell 版指令；Linux／macOS 用 bash 版（或直接 `sh scripts/deploy-check.sh`，一次檢查大部分項目）。下面以 `$base` 代表你的 `BASE_URL`。

```powershell
$base = "https://my-pc.tail1234.ts.net"     # 換成你的 BASE_URL
```
```bash
base="https://my-pc.tail1234.ts.net"        # 換成你的 BASE_URL
```

**日期：**＿＿＿＿　**執行者：**＿＿＿＿　**版本（`git rev-parse --short HEAD`）：**＿＿＿＿

## A. 部署前

- [ ] CI 全綠（GitHub Actions：`server` 與 `docker` 兩個工作）
- [ ] 本次變更已審查、無已知的嚴重問題
- [ ] **有可用的備份**：`docker compose run --rm backup now` 成功（`status` 為 `ok`），且已做過至少一次[還原演練](OPERATIONS.md#還原演練必做)
- [ ] 有資料庫遷移時，已在演練資料庫上試過（見還原演練 B：用還原的資料庫啟動新版）
- [ ] 回滾方式已確認（見最下方「回滾」）

## B. 設定（驗收 9）

- [ ] **`.env` 沒有預設密碼**：下列指令**不應有任何輸出**

```powershell
Select-String -Path .env -Pattern 'change-me|^POSTGRES_PASSWORD=$|^SESSION_SECRET=$'
```
```bash
grep -nE 'change-me|^POSTGRES_PASSWORD=$|^SESSION_SECRET=$' .env
```
- [ ] `POSTGRES_PASSWORD` 與 `DATABASE_URL` 內的密碼一致、`SESSION_SECRET` 至少 32 字元
- [ ] **`TEST_LOGIN_ENABLED` 為 0**、**`NODE_ENV=production`**：下列應顯示 `…=0` 與 `…=production`

```powershell
Select-String -Path .env -Pattern '^(NODE_ENV|TEST_LOGIN_ENABLED|TRUST_PROXY)='
```
```bash
grep -nE '^(NODE_ENV|TEST_LOGIN_ENABLED|TRUST_PROXY)=' .env
```
- [ ] **`BASE_URL` 與 Google 登記的回呼網址一致**：`BASE_URL` 是 `https://…`、結尾無斜線；Google Cloud →「憑證」→ OAuth 用戶端 → 已授權的重新導向 URI 含 `BASE_URL/auth/callback`（逐字相同）。**登入實測成功即證明一致**（見 D）
- [ ] `OWNER_EMAIL` 是站主的 Google 帳號；`AGE_PUBLIC_KEY` 是 `age1…` 開頭的**公鑰**；`RCLONE_REMOTE` 已填
- [ ] 私鑰 `age.key` **不在**這台電腦與專案資料夾內，且至少有兩份離線副本

## C. 秘密檢查（驗收 11）

- [ ] **repo 內沒有 `.env`、金鑰、token**

```powershell
git ls-files | Select-String -Pattern '(^|/)\.env($|\.(?!example))|\.(dump|age|pem|key)$|rclone\.conf$'
git grep -nIE "AGE-SECRET-KEY-[0-9A-Z]{20,}|GOCSPX-[0-9A-Za-z_-]{10,}|ya29\.[0-9A-Za-z_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|[0-9]{8,}-[0-9a-z]{20,}\.apps\.googleusercontent\.com"
git check-ignore -v .env backups/x.dump rclone/rclone.conf age.key
```
```bash
sh scripts/secret-scan.sh --history
```
  兩個查詢**不應有輸出**（`GOCSPX-xxxxxxxx` 佔位字例外）；`check-ignore` 每個路徑都應列出對應的 `.gitignore` 規則。
- [ ] `.gitignore` 涵蓋備份資料夾（`/backups/`）、`rclone/`、`.env`、`*.dump`、`*.age`、金鑰檔

## D. 部署與驗證

- [ ] `docker compose up -d --build` 完成，`docker compose ps` 三個服務 `db`、`app`、`backup` 皆 `healthy`
- [ ] **`/healthz` 通過**（本機與對外）：應都顯示 `200`

```powershell
curl.exe -s -o NUL -w "%{http_code}`n" http://127.0.0.1:3000/healthz
curl.exe -s -o NUL -w "%{http_code}`n" "$base/healthz"
```
```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/healthz
curl -s -o /dev/null -w '%{http_code}\n' "$base/healthz"
```
- [ ] Funnel 有效：`tailscale funnel status` 顯示 `https://… proxy http://127.0.0.1:3000`；手機用行動網路能開首頁
- [ ] **頁尾聲明存在**（首頁含「本站為研討班自學用，非福智官方網站」與月光藏聲明連結）

```powershell
(Invoke-WebRequest -UseBasicParsing "$base/").Content.Contains('本站為研討班自學用，非福智官方網站')
```
```bash
curl -s "$base/" | grep -c '本站為研討班自學用，非福智官方網站'
```
  PowerShell 應印出 `True`；bash 應印出 `1` 以上。
- [ ] **`/admin` 對訪客不可進入**：未登入時回 `302`（轉到登入）、`401` 或 `403`，**不可是 `200`**

```powershell
curl.exe -s -o NUL -w "%{http_code}`n" "$base/admin"
```
```bash
curl -s -o /dev/null -w '%{http_code}\n' "$base/admin"
```
- [ ] **`/auth/test-login` 為 404**

```powershell
curl.exe -s -o NUL -w "%{http_code}`n" -X POST -H "Origin: $base" "$base/auth/test-login"
```
```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H "Origin: $base" "$base/auth/test-login"
```
- [ ] 站主用 Google 登入成功（無痕視窗），右上角有「後台」；不在名單的帳號看到「您的帳號不在名單內」
- [ ] 廣論已匯入（首頁可進入《廣論》並讀到原文）、班級與同學已建立
- [ ] **`app` 不以 root 執行**（驗收 8）：應印出非 0 的數字（例 `1000`）

```powershell
docker compose exec -T app id -u
```
```bash
docker compose exec -T app id -u
```
- [ ] **`db` 資料在具名 volume，`down` 後仍在**（驗收 8）：記下筆記數 → `docker compose down`（不加 `-v`）→ `docker compose up -d` → 筆記數相同

```powershell
docker volume ls --filter name=pgdata
docker compose exec -T db psql -U buddha -d buddha -Atc "select count(*) from users"
docker compose down
docker compose up -d
docker compose exec -T db psql -U buddha -d buddha -Atc "select count(*) from users"
```
```bash
docker volume ls --filter name=pgdata
docker compose exec -T db psql -U buddha -d buddha -Atc "select count(*) from users"
docker compose down && docker compose up -d
docker compose exec -T db psql -U buddha -d buddha -Atc "select count(*) from users"
```
- [ ] `db`、`backup` 沒有對主機開連接埠：`docker compose ps` 的 PORTS 欄只有 `app` 顯示 `127.0.0.1:3000->3000/tcp`
- [ ] 日誌輪替已設定：`docker inspect --format "{{.HostConfig.LogConfig}}" $(docker compose ps -q app)` 顯示 `max-file:3 max-size:10m`

## E. 備份（驗收 2–7）

- [ ] 手動備份成功：`docker compose run --rm backup now` → 本機出現 `buddha-YYYYMMDD-HHMM.dump`、雲端資料夾出現對應 `.dump.age`，兩者大小 > 0
- [ ] `status.json` 為 `"status": "ok"` 且 `"cloud": "ok"`；`docker compose ps` 的 `backup` 是 `healthy`
- [ ] 還原演練完成並把耗時記入 `OPERATIONS.md`：筆記數、使用者數、班級與成員數相同
- [ ] 備份每日自動執行：隔天確認 `last_success_at` 是今天凌晨（或 `BACKUP_HOUR` 之後）
- [ ] **重新開機測試**：重開機並登入 Windows 後 3 分鐘內，`docker compose ps` 全部回來、`tailscale funnel status` 仍有效、`$base/healthz` 回 200

## F. 部署後

- [ ] 監看 15 分鐘：`docker compose logs -f --tail 50 app` 沒有重複的 `error`
- [ ] 把網址交給班長、同學；告知他們登入用的 Google 帳號要與名單一致
- [ ] 站主簽收「第一階段完成」（M1–M7 的手動驗收項逐一確認，貼在 PR 描述）

## 回滾

**觸發條件（任一成立就回滾）**：`/healthz` 連續 5 分鐘不是 200；登入全面失敗；站主或同學回報筆記遺失；`docker compose logs app` 持續出現資料庫錯誤。

1. `git log --oneline` 找到上一個正常版本，`git checkout <編號>`，`docker compose up -d --build`。
2. 若新版已套用了資料庫遷移而舊版不相容：依 [`OPERATIONS.md` 的災難還原](OPERATIONS.md#災難還原電腦壞了或資料庫毀損)「電腦還在、只是資料庫壞了」的步驟，把最近的備份還原回 `buddha` 資料庫，之後啟動舊版。
3. 還原後在 PR／筆記記錄原因與時間。
