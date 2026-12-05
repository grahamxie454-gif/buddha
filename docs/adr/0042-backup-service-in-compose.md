# ADR 0042：備份做成 compose 的 backup 服務（不依賴作業系統排程器）

- 狀態：已採用
- 日期：2026-12-04
- 實作：ADR 0026

## 背景
站主很可能用 Windows＋Docker Desktop。Windows 工作排程器、macOS launchd、Linux cron 各自不同，且排程器常在「登入後」或「睡眠」時失效；文件要為三套系統各寫一份，也難以測試。

## 決策
1. 備份是 `docker-compose.yml` 的第三個服務 `backup`（`postgres:16-alpine` ＋ `age` ＋ `rclone` ＋ POSIX sh）。容器內的迴圈每天 `BACKUP_HOUR` 執行；當天電腦沒開機則開機後補跑；失敗每小時重試、一天最多 3 次（「鎖被占用」結束代碼 7 不算失敗也不算一次嘗試，只是 5 分鐘後再看）。手動：`docker compose run --rm backup now`。服務設 `stop_grace_period: 60s`，停止時給進行中的備份收尾。
2. 流程：`pg_dump -Fc` → `BACKUP_DIR/buddha-YYYYMMDD-HHMM.dump` → `age -r <公鑰>` → `rclone move` 到 Google 雲端硬碟 → 驗證雲端檔案大小 → **立刻記下成功時間**（`.last_success`、`.last_success_day`）→ 清理超過 30 天的檔案（本機與雲端）。清理只在本次備份成功後才進行，避免連續失敗時把僅存的備份刪光。**備份成功後才發生的雲端清理失敗只算警告**：`status.json` 的 `status` 為 `partial`、`prune_error` 寫原因、結束代碼 0；不會觸發重做備份，也不會讓服務變 `unhealthy`（下次備份會再試清理）。
   清理規則：以**檔名內的日期**（不是修改時間）判斷是否超過保留天數，所以時鐘被調整或檔案被複製都不會誤刪；本機與雲端各自**最新的 3 個備份檔不論多舊都保留**；只處理符合 `buddha-YYYYMMDD-HHMM.dump[.age]` 的檔名，其他檔案、雲端子資料夾一律不碰（雲端只列、只刪第一層，逐檔 `deletefile`，不用遞迴的 `delete`）；手動 `prune` 在「最近 2 天沒有成功紀錄」或「本機沒有任何備份檔」時拒絕執行（結束代碼 6）。`RCLONE_REMOTE` 必須是「遠端名稱:資料夾」，資料夾不可空白或是雲端根目錄（`gdrive:`、`/`、`.`、以 `-` 開頭都以設定錯誤、結束代碼 2 拒絕）。
3. 失敗通知（架構 §11.2-2 預設）：`status.json`（`failed`＋階段＋原因）、`backup.log`、同步一份 `status.json` 到雲端資料夾、容器 healthcheck 轉 `unhealthy`。沒有 Email（無 SMTP）。
4. 只在伺服器設定 **age 公鑰**（`AGE_PUBLIC_KEY`）；私鑰由站主在自己電腦產生並離線保管（`INSTALL.md` 7.1）。若有人把私鑰貼進 `AGE_PUBLIC_KEY`，腳本拒絕執行並不把它寫進任何輸出。
5. rclone 以 `drive.file` 範圍授權（只能碰它自己建立的檔案），並使用 rclone 內建用戶端；不用自建用戶端是因為「測試中」的 Google 用戶端會讓授權每 7 天失效。授權在站主電腦上完成，`rclone.conf` 掛載進容器。
6. 還原：`restore.sh` 只還原到**新的**資料庫名稱（已存在且有資料表就拒絕；`postgres`、`template0`、`template1` 與正在使用的資料庫（`PGDATABASE`）一律拒絕，不分大小寫），完成後做健康檢查並可與現行資料庫逐表對照；解密後的暫存檔在結束時刪除。

## 取捨與已知限制
- 本機 `.dump` 未加密（內含筆記）；加密只保護離開這台電腦的那份。站主應如保護電腦本身般保護備份資料夾。若日後要加密本機檔，加一個設定即可。
- 備份服務持有資料庫密碼（`PGPASSWORD`，只來自 `.env`）與 rclone 權杖（掛載的設定檔）；容器不開連接埠、`cap_drop: ALL`、`no-new-privileges`、以非 root uid 執行。**環境變數（含 `PGPASSWORD`）任何能執行 `docker inspect` 的人都看得到**，在這台電腦上能用 Docker 的人本來就等同能讀 `.env` 與資料庫，所以這不擴大信任範圍；但不要把 `docker inspect` 的輸出貼到公開的地方。
- 沒有啟用 `read_only: true`：備份服務會在 `/tmp` 暫存解密後的備份（還原時可達數百 MB），改成 tmpfs 會吃記憶體；而且無法在目前的開發環境（沒有 Docker 常駐程式）驗證，所以先不做，已用非 root、`cap_drop: ALL`、`no-new-privileges` 與只掛載必要資料夾降低風險。
- 殘留的鎖：鎖內記錄主機名、pid、時間，長時間備份每個階段會更新時間；備份腳本認定超過 60 分鐘沒更新為殘留、服務啟動時超過 10 分鐘沒更新就清除（上次被強制結束留下的）。若手動 `now` 剛好跑超過 10 分鐘又遇到服務重啟，理論上可能被誤清，最壞情況是兩個備份同時進行、同一分鐘的暫存檔互相干擾，導致該次備份失敗（會被偵測到並重試），不會損壞已經完成的備份。
- 沒有私鑰就無法解密雲端備份：遺失後果與更換步驟寫在 `OPERATIONS.md`。
- 腳本在 CI 以 `shellcheck`、真實 PostgreSQL＋age＋rclone（`local` 遠端當雲端）的整合測試、以及 Docker 內的端到端流程驗證；對真實 Google 雲端硬碟的上傳需在站主環境做一次驗證（還原演練）。

## 安全審查摘要（M7 驗收 12，備份腳本部分）
| 風險 | 處理 |
|---|---|
| 祕密寫入日誌／狀態檔 | `redact` 遮蔽 `AGE-SECRET-KEY-…`、權杖樣式、`password=值`／`PGPASSWORD=值`、連線字串內的密碼與 `PGPASSWORD` 的值本身，但保留 `FATAL: password authentication failed for user …` 這類原因文字；狀態檔的原因欄一律經過 `redact` 並以字元邊界截斷（保證是合法 UTF-8／JSON）；不輸出環境變數；測試驗證密碼與私鑰不出現在輸出、日誌、狀態檔 |
| 指令注入 | 所有變數加引號、`set -euf`（關閉萬用字元展開）；資料庫名稱限制為 `[A-Za-z_][A-Za-z0-9_]*` 才拼進 SQL；檔名由腳本自己產生 |
| 私鑰誤放伺服器 | `AGE_PUBLIC_KEY` 以 `AGE-SECRET-KEY` 開頭即拒絕；文件、`.gitignore`、`.dockerignore`、`secret-scan.sh` 都涵蓋金鑰檔 |
| 檔案權限 | `umask 077`（Linux 檔案僅擁有者可讀寫）；Windows 掛載依 Docker Desktop 的共享行為 |
| 還原覆蓋正式資料 | 拒絕非空的目標資料庫；失敗時只刪除本次自己建立的半成品資料庫 |
| 備份被刪光 | 失敗不清理；以檔名日期判斷、最新 3 個永遠保留、只處理符合 `buddha-YYYYMMDD-HHMM.dump[.age]` 的檔名、全程加引號與絕對路徑、雲端只動第一層；手動 `prune` 需近期有成功紀錄；`RCLONE_REMOTE` 不可指到雲端根目錄 |
| 併發 | 以 `mkdir` 鎖（內含主機名／pid／時間）；超過 60 分鐘沒更新視為殘留，清除時以 `.lock.reap` 互斥只有一個行程能清；釋放時確認是自己的鎖 |
| 映像內祕密 | 映像只有腳本；`.dockerignore` 排除 `.env`、`backups`、`rclone`、金鑰；祕密只在執行時由 `.env` 注入 |
