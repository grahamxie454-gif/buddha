# 日常維運手冊（站主版）

寫給站主，不需要會寫程式。所有指令都在 `buddha` 資料夾（有 `docker-compose.yml` 那層）執行。第一次安裝請看 [`INSTALL.md`](INSTALL.md)；上線前檢查看 [`DEPLOY-CHECKLIST.md`](DEPLOY-CHECKLIST.md)。

## 目錄

1. [速查表](#速查表)
2. [更新程式](#更新程式)
3. [重新匯入書本](#重新匯入書本)
4. [新增同學與班級](#新增同學與班級)
5. [備份：怎麼運作、怎麼確認](#備份怎麼運作怎麼確認)
6. [還原演練（必做）](#還原演練必做)
7. [災難還原（電腦壞了或資料庫毀損）](#災難還原電腦壞了或資料庫毀損)
8. [更換網址（BASE_URL）與 Google 回呼](#更換網址base_url與-google-回呼)
9. [age 私鑰遺失或外洩](#age-私鑰遺失或外洩)
10. [故障排除](#故障排除)
11. [危險指令提醒](#危險指令提醒)

---

## 速查表

| 想做什麼 | 指令 |
|---|---|
| 看三個服務是否正常 | `docker compose ps`（`healthy` 才正常） |
| 看網站日誌 | `docker compose logs --tail 100 app` |
| 看備份日誌 | `docker compose logs --tail 100 backup`（或備份資料夾的 `backup.log`） |
| 重啟網站 | `docker compose restart app` |
| 停止／啟動全部 | `docker compose stop` ／ `docker compose start` |
| 對外網址是否有效 | `tailscale funnel status`，再開 `BASE_URL/healthz` |
| 立刻備份一次 | `docker compose run --rm backup now` |
| 最近一次備份狀態 | `docker compose run --rm backup status` |

日誌會自動輪替（每個服務最多 3 個、每個 10 MB），不會把硬碟塞滿；備份自己的 `backup.log` 超過約 1 MB 也會換檔。

---

## 更新程式

開發者發布新版後：

```powershell
git pull
docker compose up -d --build
docker compose ps
```
```bash
git pull
docker compose up -d --build
docker compose ps
```

- 資料庫在 `pgdata` 這個具名 volume，**更新不會動到資料**；資料表有變更時，app 啟動會自動套用遷移。
- 更新前建議先手動備份：`docker compose run --rm backup now`。
- 更新後確認 `docker compose ps` 都是 `healthy`，開 `BASE_URL/healthz` 回 `ok`。
- 出問題想退回上一版：`git log --oneline` 找到上一個提交的編號，`git checkout <編號>`，再 `docker compose up -d --build`；資料庫遷移**不會自動回滾**，若新版已改了資料表，請改用「還原」（見下）。想回到最新：`git checkout -`／`git switch -`。
- **不要把程式退回 ADR 0045（頁行與本週研討範圍）之前的版本，除非先清除所有班級的本週研討範圍**：遷移 `0002_page_lines` 已加了範圍欄位（`start_n`、`end_segment_id`、`end_n`），舊版程式不認得這些欄位，改設本週段時只會換掉 `segment_id`、保留舊的 `start_n` 與終點，範圍就會指到別段的句子而錯亂。要退版時，先在後台逐班「清除本週研討範圍」（或在資料庫 `DELETE FROM weekly_study`；之後請班長重設），再退版；已經有範圍資料又必須退版時，改用「還原」到 0045 之前的備份。
- 想確認 repo 沒有夾帶祕密：`sh scripts/secret-scan.sh`（Windows：`git grep` 版見 `DEPLOY-CHECKLIST.md`）。

---

## 重新匯入書本

書本內容放在專案的 `data/lamrim/`。開發者更新了資料（`git pull` 之後），重新匯入：

```powershell
docker compose run --rm app node dist/cli/import.js --scripture lamrim --dry-run
docker compose run --rm app node dist/cli/import.js --scripture lamrim
docker compose restart app
```
```bash
docker compose run --rm app node dist/cli/import.js --scripture lamrim --dry-run
docker compose run --rm app node dist/cli/import.js --scripture lamrim
docker compose restart app
```

1. 第一行試跑：只列報告，不寫入。驗證有錯誤會一筆都不寫，並列出全部錯誤。
2. 第二行正式匯入。可重複執行，已有的段落與同學的筆記不受影響。
3. **第三行必做**：app 啟動時才載入科判樹，匯入後要重啟才看得到。
4. 若報告說某些段「被筆記引用、不能刪除」，表示新資料拿掉了同學寫過筆記的段落，匯入會拒絕；請聯絡開發者。
5. 匯入也會（重新）估算原文每句的書本頁行（ADR 0045）。報告會列出頁行的句數、講記定點數與估算數。
6. **匯入拒絕「本週研討範圍」時的處理（先清除，匯入，再重設）**：若新資料讓某個班範圍的起點或終點句消失、先後顛倒，或是**句序號還在但已經對到另一句**（例如新資料在前面多了一句，所有句序號往後位移），匯入會整筆取消（資料庫完全不動），並在訊息中指出班級、新舊句首。依序：
   1. 後台 →「操作紀錄」找到該班最近的「設定本週研討範圍」，記下原本的起訖頁-行（或在班級頁的「目前」文字先抄下來）。
   2. 後台 → 該班 → 本週研討範圍 →「清除本週研討範圍」（每個被點名的班都要做；站主可代做）。
   3. 重新執行匯入（第 2 行），並重啟（第 3 行）。
   4. 回到班級頁，用頁-行重新設定範圍，確認「解析為」的句首是你要的那一句。
   舊式只指定整段的設定不受影響，不必清除。

---

## 新增同學與班級

在網站後台操作（用站主帳號登入 →「後台」）：

- **新增同學**：後台 →「使用者」→ 輸入同學**登入 Google 用的 email** 與顯示名稱。不在名單的人無法登入。
- **邀請連結（免輸入 email）**：後台 →「班級」→ 選班 →「邀請連結」→「產生連結」，把連結傳給同學；對方點開、用 Google 登入就自動註冊並加入該班（7 天內有效，可隨時作廢）。新班級的班長：站主在同一處產生「班長邀請連結」（單次使用）。
- **建班級**：後台 →「班級」→ 建立；進入班級頁設定研讀書本與層、本週研討範圍（輸入起訖的頁-行，例如 5-4；或在段落頁點一句按「設為本週起點／終點」）。
- **加入班級／指定班長**：班級頁 → 以 email 加入成員；指定班長（班長可管理自己班的成員與本週段）。
- **Google 設定為「測試中」時**：同學的 email 也要加到 Google 的「測試使用者」（`GOOGLE-SETUP.md` 第 2 節）。
- **停用**：後台「使用者」→ 停用（立即登出，資料保留）。沒有「刪除使用者」。

後台指令版（備用）：`docker compose exec app node dist/cli/add-user.js --email student@gmail.com --name 小華`

---

## 備份：怎麼運作、怎麼確認

**運作方式（ADR 0026）**

- `backup` 容器常駐，每天 `BACKUP_HOUR`（預設 3 點，時區 `TZ`）自動備份；當天電腦沒開機，開機後補跑；失敗最多每小時重試、一天 3 次。
- 流程：`pg_dump`（custom 格式）→ 本機 `BACKUP_DIR/buddha-YYYYMMDD-HHMM.dump` → 用 `AGE_PUBLIC_KEY` 加密 → `rclone` 上傳到 `RCLONE_REMOTE` 的 `….dump.age`，並確認雲端檔案大小一致。
- 本機與雲端各保留 `BACKUP_RETENTION_DAYS`（30）天，超過的自動刪除（以檔名內的日期判斷）。**只有在今天的備份成功後才會清理**，而且本機與雲端各自**最新的 3 個備份檔不論多舊都會保留**，所以連續失敗、時鐘被改錯都不會把僅存的舊備份刪光。
- 你**不需要**設定 Windows 工作排程器或 cron：排程就在 `backup` 容器內。電腦重開機後，Docker 會把它帶回來。
- 需要改時間／保留天數：改 `.env` 的 `BACKUP_HOUR`、`BACKUP_RETENTION_DAYS`，再 `docker compose up -d backup`。

**怎麼確認有成功（建議每週看一次，或在還原演練時順便看）**

1. `docker compose ps`：`backup` 應是 `healthy`。**`unhealthy` ＝最近一次備份失敗，或超過 2 天沒成功**。
2. 開備份資料夾的 `status.json`（或 `docker compose run --rm backup status`）：

   ```json
   { "status": "ok", "cloud": "ok", "last_success_at": "2026-12-05T03:00:08+0800",
     "dump_file": "buddha-20261205-0300.dump", "dump_bytes": 3955070, "encrypted_bytes": 3956230, … }
   ```
   `status` 是 `ok`（全成功）、`partial`（備份本身成功，但只做了本機備份沒設定雲端，或是成功後「清理雲端過期檔案」失敗——`prune_error` 欄有原因，下次備份會再試，不影響備份是否可用）或 `failed`（`reason` 欄寫原因，`stage` 寫在哪一步失敗）。
3. 同一份 `status.json` 也會上傳到雲端硬碟的 `buddha-backups` 資料夾：**在手機打開 Google 雲端硬碟就能看**，不必開電腦。檔案日期太舊就是出問題了。
4. 日誌：備份資料夾的 `backup.log`，或 `docker compose logs backup`。失敗行以 `[ERROR]` 開頭，並寫明階段與原因（日誌不含密碼與金鑰）。

**失敗通知方式**：目前（架構 §11.2-2 的預設）是「寫日誌與狀態檔、狀態檔同步到雲端、容器顯示 unhealthy」。**沒有 Email 通知**，因為還沒有 SMTP 帳號；站主日後提供 SMTP 再加。

**結束代碼**（`docker compose run --rm backup now` 後 PowerShell 用 `$LASTEXITCODE`、bash 用 `$?` 查看）：`0` 成功、`2` 設定錯誤、`3` 資料庫匯出失敗、`4` 加密失敗、`5` 上傳失敗、`6` 手動清理失敗或被拒絕（最近沒有成功的備份）、`7` 另一個備份正在進行（不算失敗，不改狀態檔）、`8` 磁碟空間不足。

**常見失敗原因**

| 日誌／status 的原因 | 處理 |
|---|---|
| `pg_dump 失敗：… password authentication failed` | `.env` 的 `POSTGRES_PASSWORD` 與資料庫第一次建立時不同。見故障排除「改了資料庫密碼」。 |
| `rclone 上傳失敗：… invalid_grant` 或 `token expired` | Google 授權失效。`rclone config reconnect gdrive: --config <rclone.conf 路徑>`，重新登入授權。 |
| `備份資料夾剩餘空間不足` | 硬碟滿了，見故障排除「磁碟滿」。 |
| `AGE_PUBLIC_KEY 看起來是「私鑰」` | 你把私鑰貼進 `.env` 了！立刻從 `.env` 刪除，並照「age 私鑰遺失或外洩」更換金鑰。 |
| `另一個備份正在執行` | 前一次還沒結束。鎖超過 60 分鐘沒更新（或服務重啟時超過 10 分鐘）會自動清除；若確定沒有備份在跑又不想等，刪除備份資料夾內的 `.lock` 資料夾。這不算備份失敗，不會把狀態改成 `failed`。 |
| `RCLONE_REMOTE 格式不正確` | 要寫成「遠端名稱:資料夾」，例如 `gdrive:buddha-backups`；不能只寫 `gdrive:`（雲端根目錄），因為清理會刪檔。 |
| `拒絕清理：最近 2 天內沒有成功的備份紀錄` | 手動 `prune` 的保險。先 `docker compose run --rm backup now` 讓備份成功，再清理。 |

---

## 還原演練（必做）

目的：確認「真的救得回來」。**第一次上線後做一次，之後每季（或每次大更新後）做一次。** 演練還原到**一個全新的資料庫名稱**，不會碰到正在使用的資料，網站不必停機。

### 準備（只需一次）

1. 在 Google Cloud 的 OAuth 用戶端新增一個重新導向 URI：`http://localhost:3100/auth/callback`（演練時用來在本機登入）。
2. 把 age 私鑰 `age.key` 從你離線保管的地方（隨身碟）暫時拿出來，放到例如 `D:\Buddha\keys\age.key`（演練完請刪除）。

### 步驟

**A. 從雲端下載最新備份、解密、還原到新資料庫**

```powershell
docker compose run --rm -v "D:\Buddha\keys:/keys:ro" backup restore --latest-remote --age-identity /keys/age.key --target-db drill_1 --compare-live
```
```bash
docker compose run --rm -v "$HOME/buddha-keys:/keys:ro" backup restore --latest-remote --age-identity /keys/age.key --target-db drill_1 --compare-live
```

- `--target-db drill_1`：新資料庫名稱（只能英數與底線；已存在且有資料就拒絕，絕不覆蓋）。
- `--compare-live`：把還原結果和正在使用的資料庫逐表比筆數。**備份之後新增的資料**會顯示「不同」，屬正常；演練前先手動備份一次 (`docker compose run --rm backup now`) 就會全部「相同」。
- 成功會印出各資料表筆數與「健康檢查通過」。結束代碼 `0`。
- 金鑰錯誤 → 結束代碼 `3`、不會建立任何資料庫。

> 想離線／不用雲端時：把雲端下載的 `.dump.age`（可從 Google 雲端硬碟網頁手動下載）放進備份資料夾，`restore` 改寫檔名：`… backup restore buddha-20261205-0300.dump.age --age-identity /keys/age.key`。也可直接還原本機的 `.dump`（不需金鑰）。

**B. 用還原的資料庫啟動一個暫時的 app（只綁本機 3100，不經過 Funnel）**

```powershell
$pw = (Select-String -Path .env -Pattern '^POSTGRES_PASSWORD=(.*)$').Matches[0].Groups[1].Value.Trim()
docker compose run --rm --no-deps -p 127.0.0.1:3100:3000 `
  -e NODE_ENV=development -e BASE_URL=http://localhost:3100 -e TRUST_PROXY=false `
  -e "DATABASE_URL=postgres://buddha:$pw@db:5432/drill_1" app
```
```bash
pw="$(sed -n 's/^POSTGRES_PASSWORD=//p' .env | head -n1)"
docker compose run --rm --no-deps -p 127.0.0.1:3100:3000 \
  -e NODE_ENV=development -e BASE_URL=http://localhost:3100 -e TRUST_PROXY=false \
  -e "DATABASE_URL=postgres://buddha:${pw}@db:5432/drill_1" app
```

（`--no-deps` 不會動到正在運作的服務；`db` 必須已在運作。）

**C. 驗證（開 <http://localhost:3100>）**

1. 用站主帳號登入 →「我的筆記」：筆記數與正式站相同、內容可讀。
2. 後台 →「使用者」「班級」：使用者數、班級數與成員數與還原時列出的筆數相同。
3. 同學的筆記屬私人，站主在網站上看不到（設計如此）；改用資料庫檢查「某位同學的筆記有沒有回來」：

```powershell
docker compose exec db psql -U buddha -d drill_1 -c "select u.email, count(*) as notes from notes n join users u on u.id = n.user_id group by u.email order by 2 desc"
```
```bash
docker compose exec db psql -U buddha -d drill_1 -c "select u.email, count(*) as notes from notes n join users u on u.id = n.user_id group by u.email order by 2 desc"
```
   與正式站比對：把 `-d drill_1` 換成 `-d buddha`。

**D. 收尾**

1. 回到跑著暫時 app 的視窗按 `Ctrl+C` 結束。
2. 刪除演練資料庫與金鑰：

```powershell
docker compose exec db psql -U buddha -d postgres -c "DROP DATABASE drill_1"
Remove-Item D:\Buddha\keys\age.key
```
```bash
docker compose exec db psql -U buddha -d postgres -c "DROP DATABASE drill_1"
rm ~/buddha-keys/age.key        # 確認私鑰另有離線副本後再刪
```
3. 把私鑰放回離線保管處，並在下表記下這次的結果。

### 耗時

| 步驟 | 開發環境實測（21 MB 資料庫、5,400 則筆記、備份檔 3.9 MB；本機磁碟＋rclone local，不含網路） | 站主電腦估計（含 Google 雲端硬碟上下傳） |
|---|---|---|
| 手動備份（匯出＋加密＋上傳＋清理） | 0.8 秒 | 10–30 秒 |
| 還原（下載＋解密＋`pg_restore`＋健康檢查＋逐表對照） | 1.9 秒 | 15–60 秒 |
| 整個演練（含登入驗證、收尾，人工操作為主） | — | 約 10–20 分鐘 |
| 災難還原（新電腦：裝軟體到網站回來） | — | 約 1–1.5 小時，其中 `INSTALL.md` 第 1–6 步佔大半 |

資料庫會隨筆記增加而變大，但備份主要是文字，數年內都很小（估計每萬則筆記增加數 MB）。**第一次實際演練後，請把你的實測時間填在這裡：**

| 日期 | 最新備份檔日期 | 備份→還原耗時 | 筆記數（還原／正式） | 使用者數 | 班級／成員數 | 結果 |
|---|---|---|---|---|---|---|
| | | | | | | |

---

## 災難還原（電腦壞了或資料庫毀損）

情境：換了新電腦，或 `pgdata` 壞了。需要：**age 私鑰**、Google 帳號（雲端備份）、`.env` 內容（若沒有，重新建立；`SESSION_SECRET` 改變只會讓大家重新登入）。

1. 在新電腦照 `INSTALL.md` 第 1–3 步安裝、clone、Funnel；第 4 步 Google 回呼網址若網址相同不必改。
2. 第 5 步建立 `.env`（`BASE_URL` 等盡量與舊的相同）；第 7.2 步設定 rclone（用同一個 Google 帳號，才看得到先前上傳的備份）。
3. **只啟動資料庫**，並把最新備份還原進它**空的** `buddha` 資料庫：

```powershell
docker compose up -d db
docker compose run --rm -v "D:\Buddha\keys:/keys:ro" backup restore --latest-remote --age-identity /keys/age.key --target-db buddha
```
```bash
docker compose up -d db
docker compose run --rm -v "$HOME/buddha-keys:/keys:ro" backup restore --latest-remote --age-identity /keys/age.key --target-db buddha
```
   `--target-db buddha` 只有在該資料庫**存在且是空的**時才允許（全新的 db 剛好如此）。

4. 啟動全部：`docker compose up -d --build`，開網站確認，並做一次手動備份。
### 電腦還在，只是資料庫壞了或被誤改

正在使用的資料庫不會被 `restore` 覆蓋，所以要先「清空重建」再還原。**這會丟掉最近一次備份之後的所有新資料，確認後再做**（可先 `docker compose run --rm backup now` 把現況也留一份）：

```powershell
docker compose stop app backup
docker compose exec db psql -U buddha -d postgres -c "DROP DATABASE buddha WITH (FORCE)" -c "CREATE DATABASE buddha"
docker compose run --rm -v "D:\Buddha\keys:/keys:ro" backup restore --latest-remote --age-identity /keys/age.key --target-db buddha
docker compose up -d
```
```bash
docker compose stop app backup
docker compose exec db psql -U buddha -d postgres -c "DROP DATABASE buddha WITH (FORCE)" -c "CREATE DATABASE buddha"
docker compose run --rm -v "$HOME/buddha-keys:/keys:ro" backup restore --latest-remote --age-identity /keys/age.key --target-db buddha
docker compose up -d
```

（上面的 `docker compose run … backup restore` 會自己帶起 `db`；`POSTGRES_DB` 若不是預設的 `buddha`，請換成你的名稱。）

### 雲端進不去時

若連雲端也進不去：從 Google 雲端硬碟網頁下載最新的 `.dump.age`，放進 `BACKUP_DIR`，`restore` 改寫該檔名。

---

## 更換網址（BASE_URL）與 Google 回呼

網址改變的情況：換了 tailnet 名稱／電腦名、改用自己的網域。程式不用改，只要同步兩個地方（ADR 0039）：

1. 取得新網址（`tailscale funnel status`）。
2. 編輯 `.env` 的 `BASE_URL=https://新網址`（不加結尾斜線）。
3. 到 Google Cloud Console →「憑證」→ 你的 OAuth 用戶端 →「已授權的重新導向 URI」新增 `https://新網址/auth/callback`（舊的可保留到確認新的可用後再刪）。
4. `docker compose up -d`（讓 app 讀到新的 `.env`）。
5. 用無痕視窗開新網址 → 登入驗證。登入出現 `redirect_uri_mismatch` ＝ 第 3 步與 `BASE_URL` 不一致，逐字比對。
6. 通知班長與同學新網址（舊網址的登入狀態會失效，需重新登入）。

---

## age 私鑰遺失或外洩

**遺失（沒有任何副本）**

- 後果（ADR 0026）：**之前所有雲端備份永遠無法解密**。本機的 `.dump` 沒加密，只要本機備份資料夾還在就仍可還原。
- 立刻做：
  1. 產生新的金鑰組（`INSTALL.md` 7.1），把新公鑰換進 `.env` 的 `AGE_PUBLIC_KEY`，`docker compose up -d backup`，再 `docker compose run --rm backup now`。這之後的雲端備份才是可還原的。
  2. 新私鑰依 `INSTALL.md` 的方式離線保存**兩份**。
  3. 舊的雲端備份（無法解密）可在 30 天後自動清掉，或手動刪除。

**外洩（私鑰曾放在不安全的地方）**

- 擁有私鑰又拿得到雲端備份檔的人，才讀得到內容。先產生新金鑰組並換掉 `AGE_PUBLIC_KEY`（同上）。**舊備份仍可被舊私鑰解開**：評估是否需要通知同學，並盡快刪除雲端上用舊金鑰加密的檔案（留到新備份驗證可還原後再刪）。

**換金鑰期間**：保留舊私鑰直到舊備份都過期（30 天），否則舊備份還原不了。`AGE_PUBLIC_KEY` 可同時填新舊兩把公鑰（空白分隔），過渡期兩把都能解。

---

## 故障排除

先做這三件事，多半就找到原因：`docker compose ps`、`docker compose logs --tail 50 app`、`tailscale funnel status`。

### Funnel 斷線／外面打不開，但本機正常

- 症狀：`http://127.0.0.1:3000/healthz` 正常；`https://你的網址/healthz` 逾時或 502／503。
- 檢查與處理：
  1. `tailscale status`：是否顯示已連線？沒有 → 開啟 Tailscale 登入（登入過期時需重新登入；可在 Tailscale 管理頁關閉該機器的 key expiry）。
  2. `tailscale funnel status`：看不到 `https://… proxy http://127.0.0.1:3000` → 重新執行 `tailscale funnel --bg 3000`。
  3. 502 → 網站沒起來：`docker compose ps`、`docker compose logs app`。
  4. 網址憑證錯誤 → 到 Tailscale 管理頁 DNS 確認 HTTPS 憑證已啟用。
  5. 管理頁的存取控制（ACL）若被改過，確認該機器仍有 `funnel` 權限（`tailscale funnel` 會印出需要點的連結）。
  6. 只有某地區的人打不開：多為對方網路／DNS 問題，請對方換行動網路試。

### Docker 沒有執行（`Cannot connect to the Docker daemon`／`error during connect`）

- Windows：開啟 Docker Desktop，等左下角顯示 Engine running（約 1 分鐘）；容器會因 `restart: unless-stopped` 自動回來。
- 啟動不了：Docker Desktop → Troubleshoot →「Restart」；仍不行，重新開機；WSL 更新：`wsl --update`。
- Linux：`sudo systemctl start docker`。
- 設定「登入 Windows 時自動啟動 Docker Desktop」避免下次再發生（`INSTALL.md` 第 1 步）。

### 磁碟滿

- 症狀：備份日誌 `備份資料夾剩餘空間不足`、網站或資料庫變慢／寫入失敗。
- 檢查：`docker system df`（Docker 佔用）、備份資料夾所在硬碟的剩餘空間。
- 處理（由安全到需謹慎）：
  1. 清掉 Docker 的舊映像與建置快取：`docker image prune -f` 與 `docker builder prune -f`。**不會**刪資料庫。
  2. 備份太多：把 `BACKUP_RETENTION_DAYS` 調小（例如 14），`docker compose up -d backup`，再 `docker compose run --rm backup prune`（最新 3 個備份永遠保留，且需要最近 2 天內有成功的備份才會執行）；或把 `BACKUP_DIR` 換到容量大的硬碟（改 `.env`，`docker compose up -d backup`，舊檔搬過去）。
  3. Windows：Docker Desktop 的磁碟映像檔（`ext4.vhdx`）只會長大不會自動縮小；到 Settings → Resources → Disk image size 調整，或清理後 `wsl --shutdown` 再用 Optimize-VHD 壓縮（進階，必要時請開發者協助）。
  4. **不要**使用 `docker compose down -v`（會刪掉資料庫）。

### `docker compose ps` 顯示 backup 為 unhealthy

看 `status.json` 的 `reason`（上面的「常見失敗原因」表）。全新安裝、容器啟動超過 26 小時卻還沒有任何備份紀錄（排程沒有跑）也會顯示 unhealthy。修好後 `docker compose run --rm backup now`，成功後約 5 分鐘內恢復 healthy。

### 改了 `.env` 的資料庫密碼後連不上

`POSTGRES_PASSWORD` 只在**資料庫第一次建立時**生效；之後改 `.env` 不會改變資料庫裡的密碼。兩種處理：把 `.env` 改回原密碼；或進資料庫改密碼：`docker compose exec db psql -U buddha -d buddha -c "ALTER USER buddha PASSWORD '新密碼'"`（同時把 `.env` 的 `POSTGRES_PASSWORD` 與 `DATABASE_URL` 改成新密碼，再 `docker compose up -d`）。

### 其他

| 現象 | 處理 |
|---|---|
| 登入出現 `redirect_uri_mismatch` | 見 `GOOGLE-SETUP.md` 第 8 節；多半是 `BASE_URL` 與 Google 登記的網址不一致。 |
| 時間不對，備份時間怪怪的 | `.env` 的 `TZ`（預設 `Asia/Taipei`），改完 `docker compose up -d backup`。 |
| `port is already allocated`（3000） | 別的程式用了 3000 埠：關掉它，或請開發者協助改埠。 |
| 備份容器顯示 `scripts… no such file`／`\r: command not found` | 腳本被轉成 CRLF：`git config core.autocrlf false`、`git checkout -- scripts`，再 `docker compose build backup`。 |
| Linux 備份寫入被拒（Permission denied） | `.env` 的 `BACKUP_UID`／`BACKUP_GID` 沒設成你的使用者（`id -u`、`id -g`），或備份資料夾不是你的。 |
| 電腦重開後網站沒回來 | Docker Desktop 沒有自動啟動或尚未登入 Windows：登入、等待；並檢查設定「Start Docker Desktop when you sign in」。 |

---

## 危險指令提醒

| 指令 | 後果 |
|---|---|
| `docker compose down` | 停止並移除容器；**資料庫（`pgdata`）保留**。再 `up` 資料都在。 |
| `docker compose down -v` | **連資料庫一起刪除！** 除非你要重來，否則不要用。用前先確認有可還原的備份。 |
| `docker volume rm …pgdata` | 同上，會刪除資料庫。 |
| 刪除 `rclone/rclone.conf` | 需重新做 `INSTALL.md` 7.2。 |
| 遺失 `age.key` | 雲端備份無法解密（見上）。 |
