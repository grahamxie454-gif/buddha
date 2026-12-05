# 安裝說明（站主版）

這份文件帶你從一台「只裝了 Docker 與 Tailscale 的電腦」開始，一步一步架好網站：同學能從網際網路用 https 網址讀書、用 Google 登入，每天自動備份。**不需要會寫程式**；指令請整段複製貼上。

- 主要寫給 **Windows 10／11 + Docker Desktop**（站主的環境）。Linux、macOS 不同的地方會另外標示。
- 預估時間：第一次約 60–90 分鐘（多半在等下載與 Google 設定）。
- 做完請用 [`DEPLOY-CHECKLIST.md`](DEPLOY-CHECKLIST.md) 逐項打勾。遇到問題先查 [`OPERATIONS.md`](OPERATIONS.md) 的「故障排除」。

> **看到 `PowerShell` 的區塊**：在 Windows 開「開始」→ 搜尋「PowerShell」→ 開啟（不必用系統管理員，除非文件特別說明）。
> **看到 `bash` 的區塊**：Linux／macOS 的終端機。
> 指令中的 `D:\Buddha\buddha` 是範例資料夾，可改成你喜歡的位置（路徑不要有中文或空白，最不容易出錯）。

## 全部步驟一覽

| # | 做什麼 | 大約時間 |
|---|---|---|
| 1 | 安裝 Git、Docker Desktop、Tailscale、rclone，並設為開機自動啟動 | 20 分鐘 |
| 2 | 下載程式碼（`git clone`） | 2 分鐘 |
| 3 | 用 Tailscale Funnel 取得對外的 https 網址 | 10 分鐘 |
| 4 | 在 Google 建立登入用的 OAuth 用戶端（見 `GOOGLE-SETUP.md`） | 15 分鐘 |
| 5 | 建立 `.env`（密碼與設定） | 10 分鐘 |
| 6 | 啟動網站 | 5–10 分鐘（首次建置） |
| 7 | 設定每日自動備份（age 金鑰＋Google 雲端硬碟） | 20 分鐘 |
| 8 | 匯入廣論、建立班級、加入同學 | 10 分鐘 |
| 9 | 驗收與開機測試 | 15 分鐘 |

---

## 1. 安裝軟體

### Windows（建議用 winget，Windows 10/11 內建）

```powershell
winget install --id Git.Git -e
winget install --id Docker.DockerDesktop -e
winget install --id Tailscale.Tailscale -e
winget install --id Rclone.Rclone -e
```

裝完後**重新開機**一次，再依序確認：

1. 開啟 **Docker Desktop**，同意條款。若提示啟用 WSL 2（或「虛擬化」），照畫面指示做，必要時再重開機。等左下角顯示 **Engine running**（綠色）。
2. Docker Desktop →「Settings（齒輪）」→「General」→ 勾選 **Start Docker Desktop when you sign in to your computer**（登入 Windows 時自動啟動）。→ Apply。
3. 開啟 **Tailscale**（右下角系統匣），用 Google 帳號登入。登入後在系統匣圖示 → 勾選「Run unattended」（若有此選項；讓 Tailscale 在登入前就以服務執行）。Tailscale 本身是 Windows 服務，會開機自動啟動。
4. 開新的 PowerShell，確認四個指令都有版本號：

```powershell
git --version
docker --version
docker compose version
tailscale version
rclone version
```

> 若 `tailscale` 或 `rclone` 顯示「找不到指令」：關掉 PowerShell 重開（讓 PATH 更新）；還是不行就重新開機。

**不要睡眠**（否則同學半夜打不開、備份也不會跑）：

```powershell
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
```

### macOS

```bash
brew install git rclone
brew install --cask docker tailscale
```
開啟 Docker 與 Tailscale 並登入；Docker Desktop → Settings → General → 勾選「Start Docker Desktop when you sign in」。Tailscale 指令列在 `/Applications/Tailscale.app/Contents/MacOS/Tailscale`（可 `alias tailscale=` 指向它）。

### Linux（Debian/Ubuntu 為例）

```bash
sudo apt-get install -y git rclone
curl -fsSL https://get.docker.com | sh          # Docker Engine + compose 外掛
sudo usermod -aG docker "$USER"                  # 登出再登入後生效
curl -fsSL https://tailscale.com/install.sh | sh
sudo systemctl enable --now docker tailscaled    # 開機自動啟動
sudo tailscale up                                # 照畫面網址登入
sudo tailscale set --operator="$USER"            # 之後不必每次 sudo
```

---

## 2. 下載程式碼

```powershell
mkdir D:\Buddha -Force
cd D:\Buddha
git clone <本專案的 git 網址> buddha
cd buddha
```
```bash
mkdir -p ~/buddha-site && cd ~/buddha-site
git clone <本專案的 git 網址> buddha && cd buddha
```

> `<本專案的 git 網址>` 請向開發者（或專案頁的 Code 按鈕）取得。**之後所有指令都在 `buddha` 這個資料夾裡執行**（裡面有 `docker-compose.yml`）。
> Windows 的 Git 會把換行存成 CRLF；本專案的 `.gitattributes` 已強制 `.sh` 檔用 LF，備份映像建置時也會再轉一次，不必另外處理。

---

## 3. 取得對外網址（Tailscale Funnel）

Funnel 讓外面的人透過 `https://電腦名.tailnet名.ts.net` 連到你電腦上的網站。**不需要在路由器開埠，也不必有固定 IP。**（ADR 0039）

### 3.1 一次性的帳號設定（在瀏覽器）

1. 開 <https://login.tailscale.com/admin/dns>：確認 **MagicDNS** 已啟用，並在「HTTPS Certificates」按 **Enable HTTPS**。
2. 記下頁面上的 tailnet 名稱（形如 `tail1234.ts.net`）。你可以按 Rename 改成好記的名字。

### 3.2 啟用 Funnel

```powershell
tailscale funnel --bg 3000
```
```bash
tailscale funnel --bg 3000
```

- 第一次執行，若終端機印出一個網址（要求啟用 Funnel／在存取控制加入 `funnel` 屬性），用瀏覽器開啟並按同意，再重新執行一次上面的指令。
- 成功會顯示類似：

  ```
  Available on the internet:
  https://my-pc.tail1234.ts.net/
  |-- / proxy http://127.0.0.1:3000
  ```
- `--bg` 表示在背景持續執行，**重新開機後仍有效**（設定由 Tailscale 保存）。
- 此時網站還沒啟動，打開網址看到 502 是正常的。

### 3.3 取得並記下你的 https 網址

```powershell
tailscale funnel status
(tailscale status --json | ConvertFrom-Json).Self.DNSName
```
```bash
tailscale funnel status
tailscale status --json | grep -m1 '"DNSName"'
```

DNSName 結尾有一個句點（如 `my-pc.tail1234.ts.net.`），**網址不要包含那個句點**。你的 `BASE_URL` 就是：

```
https://my-pc.tail1234.ts.net
```
（沒有結尾斜線。）把它記下來，第 4、5 步都會用到。

> 不想再用這個網址時：`tailscale funnel --https=443 off`（關閉對外）。

---

## 4. 設定 Google 登入

照 [`GOOGLE-SETUP.md`](GOOGLE-SETUP.md) 第 1–4 節做，在 Google Cloud 建立「網頁應用程式」OAuth 用戶端：

- 已授權的重新導向 URI：`https://my-pc.tail1234.ts.net/auth/callback`（用你的網址）。
- 取得 **用戶端 ID** 與 **用戶端密碼**，先留著。
- 若 Google 拒絕 `ts.net` 網址，看 `GOOGLE-SETUP.md` 第 7 節的備案，並通知開發者。

---

## 5. 建立 `.env`

`.env` 放所有密碼與設定，**只存在你的電腦，不入版控、不傳給任何人**。

```powershell
Copy-Item .env.example .env
notepad .env
```
```bash
cp .env.example .env
nano .env
```

### 產生兩個隨機密碼

Windows 內建的 PowerShell 沒有 `openssl` 指令，請用下面的 PowerShell 版本；macOS／Linux 才用 `openssl`。

```powershell
# 執行兩次，各複製一組結果
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join ''
```
```bash
openssl rand -hex 32
```

### 必改的欄位

| 欄位 | 填什麼 |
|---|---|
| `POSTGRES_PASSWORD` | 第一組隨機字串 |
| `DATABASE_URL` | `postgres://buddha:` **同一個密碼** `@db:5432/buddha`（密碼要與上一行完全相同） |
| `SESSION_SECRET` | 第二組隨機字串 |
| `BASE_URL` | 第 3.3 步的網址，例 `https://my-pc.tail1234.ts.net` |
| `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` | 第 4 步取得的值 |
| `OWNER_EMAIL` | 你（站主）的 Google 帳號 |
| `BACKUP_DIR` | 本機備份放哪：Windows 例 `E:/BuddhaBackups`（**用斜線 `/`**；建議另一顆硬碟或 NAS 資料夾，資料夾要先存在）；不改則放在專案資料夾內的 `./backups` |

保持原樣：`NODE_ENV=production`、`TEST_LOGIN_ENABLED=0`、`TRUST_PROXY=1`。`AGE_PUBLIC_KEY` 與 `RCLONE_REMOTE` 留到第 7 步。

**Linux 專用**：先建立資料夾，並把 `.env` 的 `BACKUP_UID`、`BACKUP_GID` 改成下面兩個指令印出的數字（備份容器才寫得進備份資料夾）：

```bash
mkdir -p backups rclone
id -u; id -g
```

存檔後做第一次檢查（Linux／macOS；Windows 用 `DEPLOY-CHECKLIST.md` 的手動版）：

```bash
sh scripts/deploy-check.sh --offline
```

---

## 6. 啟動網站

```powershell
docker compose up -d --build
docker compose ps
```
```bash
docker compose up -d --build
docker compose ps
```

- 第一次要下載映像並建置，約 5–10 分鐘。
- `docker compose ps` 的 STATUS 欄：`db`、`app` 應顯示 `healthy`；`backup` 也應是 `healthy`（備份尚未設定時會有警告日誌，屬正常，第 7 步處理）。
- 驗證：

```powershell
curl.exe -s http://127.0.0.1:3000/healthz
curl.exe -s https://my-pc.tail1234.ts.net/healthz
```
```bash
curl -s http://127.0.0.1:3000/healthz && echo && curl -s https://my-pc.tail1234.ts.net/healthz
```
應看到 `{"status":"ok","db":"ok"}`。用手機（關掉 Wi-Fi，改用行動網路）開你的 `BASE_URL`，應看到網站首頁。

> 啟動時 app 會自動建立資料表，並把 `OWNER_EMAIL` 設為站主（加入名單）。**這就是「建立站主」**，不必另外執行指令。
> 若 `docker compose up` 說 `請在 .env 設定 POSTGRES_PASSWORD`：`.env` 沒填好或不在 `buddha` 資料夾。
> 若 `app` 一直重啟：`docker compose logs app`，通常是 `.env` 欄位格式錯誤，訊息會指出是哪個變數。

---

## 7. 設定每日自動備份

備份流程（ADR 0026）：每天凌晨 3 點（`BACKUP_HOUR`），`backup` 容器把資料庫匯出成 `buddha-YYYYMMDD-HHMM.dump`，**一份存本機 `BACKUP_DIR`**，**另一份用 age 加密後上傳 Google 雲端硬碟**，兩邊各留 30 天。不需要 Windows 工作排程器；電腦當天沒開機，開機後會補跑。

### 7.1 產生 age 金鑰（只做一次）

age 金鑰是一組「公鑰＋私鑰」：**公鑰**放在伺服器上用來加密；**私鑰**只有你持有，用來解密還原。

```powershell
mkdir D:\Buddha\keys -Force
docker compose run --rm --no-deps --entrypoint age-keygen -v "D:\Buddha\keys:/keys" backup -o /keys/age.key
```
```bash
mkdir -p ~/buddha-keys
docker compose run --rm --no-deps --entrypoint age-keygen -v "$HOME/buddha-keys:/keys" backup -o /keys/age.key
```

畫面會印出一行 `Public key: age1xxxxxxxx…`，那就是**公鑰**。另有私鑰檔 `age.key`（內容含 `AGE-SECRET-KEY-…`）。

> **重要：私鑰怎麼保管**
> 1. 立刻把 `age.key` **複製到兩個「不在這台電腦」的地方**：例如一支隨身碟（放家裡）＋你的密碼管理員或另一台電腦。
> 2. 保存好之後，**從這台伺服器電腦刪除 `age.key`**（也清空資源回收筒）。私鑰絕不放在伺服器、不放進專案資料夾、不放進 `.env`、不上傳雲端硬碟、不貼進聊天。
> 3. **後果**：雲端備份是加密的，**沒有私鑰就永遠解不開**。私鑰遺失＋電腦壞掉＝雲端備份全部作廢（本機備份檔若還在，仍可還原）。所以才要兩份離線備份。（ADR 0026）
> 4. 若懷疑私鑰外洩：見 `OPERATIONS.md`「更換 age 金鑰」。

把公鑰填進 `.env`：

```
AGE_PUBLIC_KEY=age1xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```
（可以填多把、以空白分隔；任何一把私鑰都能解密。例如另外替「備用人」產生一把。）

### 7.2 連結 Google 雲端硬碟（rclone）

這一步要用瀏覽器登入 Google，所以在**你的電腦（不是容器）**上用剛裝好的 rclone 完成。我們只要求 **`drive.file` 權限**：rclone 只能看到、動到「它自己建立的檔案」，碰不到你雲端硬碟裡的其他東西。

```powershell
mkdir D:\Buddha\buddha\rclone -Force
rclone config --config "D:\Buddha\buddha\rclone\rclone.conf"
```
```bash
mkdir -p rclone
rclone config --config ./rclone/rclone.conf
```

依提示輸入（括號內是你要選或輸入的）：

1. `n`（New remote）→ name：`gdrive`
2. Storage：輸入 `drive`（Google Drive 對應的編號或名稱）
3. `client_id`、`client_secret`：**直接按 Enter 留空**（使用 rclone 內建用戶端）
4. `scope`：選 **`3` / `drive.file`**（Files created by rclone only）
5. `service_account_file`：Enter。Edit advanced config：`n`
6. Use web browser to automatically authenticate：`y` → 瀏覽器開啟 → 選你的 Google 帳號 → 允許
7. Configure as Shared Drive：`n` → `y`（確認）→ `q`（離開）

驗證（會列出雲端硬碟根目錄的資料夾，空的也正常）：

```powershell
rclone lsd gdrive: --config "D:\Buddha\buddha\rclone\rclone.conf"
```
```bash
rclone lsd gdrive: --config ./rclone/rclone.conf
```

把雲端資料夾名稱填進 `.env`（資料夾會自動建立）：

```
RCLONE_REMOTE=gdrive:buddha-backups
```

> `rclone.conf` 內有 Google 授權權杖，**等同密碼**：已被 `.gitignore` 排除，不要寄給別人。
> 為什麼不用自己的 Google 用戶端 ID？自己建立的用戶端若停在「測試中」，Google 會讓授權每 7 天失效，備份就會悄悄中斷；用 rclone 內建用戶端沒有這個問題。（若你日後遇到流量限制，再參考 rclone 文件自建用戶端，且必須將同意畫面「發布」為正式版。）

### 7.3 重啟備份服務、檢查、手動備份一次

```powershell
docker compose up -d backup
docker compose run --rm backup check
docker compose run --rm backup now
docker compose run --rm backup status
```
```bash
docker compose up -d backup
docker compose run --rm backup check
docker compose run --rm backup now
docker compose run --rm backup status
```

預期：

- `check` 每行都以 `OK` 開頭。出現 `NG` 時，後面會說明哪裡不對。
- `now` 結束時印出 `備份結束：狀態 ok`。
- `status` 的 `"status": "ok"`、`"cloud": "ok"`。
- 本機 `BACKUP_DIR` 出現 `buddha-YYYYMMDD-HHMM.dump`；Google 雲端硬碟的 `buddha-backups` 資料夾出現同名加上 `.age` 的檔案，以及 `status.json`。兩者大小都大於 0。

> 本機的 `.dump` **沒有加密**（內含同學的筆記）。它放在你自己的電腦／硬碟上，請像保護電腦本身一樣保護它（不要把備份資料夾分享出去）。只有上傳雲端的那份是加密的。

### 7.4 一定要做：還原演練

備份沒試過還原就不算備份。第 9 步之後，請照 [`OPERATIONS.md` 的「還原演練」](OPERATIONS.md#還原演練必做) 做一次，並把耗時記下來。

---

## 8. 匯入廣論、建立班級、加入同學

### 8.1 匯入廣論（約 1–2 分鐘）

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

- 第一行是「試跑」，只顯示報告、不寫入；第二行才真正匯入；第三行讓網站重新載入科判樹（**匯入後一定要重啟 app**）。
- 資料來源是專案裡的 `data/lamrim`（compose 已唯讀掛載到容器的 `/data`）。成功會列出各層段數，例如 `yuanwen（原文）：369 段`。
- 可重複執行；已有的資料不會被弄壞（冪等）。

用瀏覽器開 `BASE_URL`，首頁應有《廣論》，點進去能讀到原文。

### 8.2 登入、建立班級、加入同學

1. 開 `BASE_URL`，右上角「登入」，用 `OWNER_EMAIL` 的 Google 帳號登入。看到右上角有「後台」就表示你是站主。
2. 後台 →「班級」→ 建立班級（例如「週三班」）。在班級頁設定「研讀書本與層」、指派班長。
3. 後台 →「使用者」→ 以 email 加入同學（email 必須是同學**實際用來登入 Google 的帳號**）。再到班級頁把他們加為成員。
4. 在 Google Cloud 的 OAuth 同意畫面，若發布狀態是「測試中」，要把同學的 email 也加到「測試使用者」（見 `GOOGLE-SETUP.md` 第 2 節）。

> 也可以用指令加入（效果相同）：
> `docker compose exec app node dist/cli/add-user.js --email student@gmail.com --name 小華`

---

## 9. 驗收與開機測試

### 9.1 自動檢查（Linux／macOS）與手動檢查（Windows）

```bash
sh scripts/deploy-check.sh
sh scripts/secret-scan.sh
```
Windows 請依 [`DEPLOY-CHECKLIST.md`](DEPLOY-CHECKLIST.md) 的 PowerShell 指令逐項檢查。

### 9.2 開機自動回來測試（**必做一次**）

1. 確認 Docker Desktop 設定了「Start Docker Desktop when you sign in」，Windows 會自動登入（或你登入後等待）。
2. **重新啟動電腦**，登入 Windows，等 2–3 分鐘。
3. 檢查：

```powershell
docker compose ps
tailscale funnel status
curl.exe -s https://my-pc.tail1234.ts.net/healthz
```
4. 預期：三個服務自動回來（`restart: unless-stopped`），Funnel 仍有效，`/healthz` 回 `ok`。

> **停電後電腦自動開機、自動登入**：Docker Desktop 是「登入後」才啟動。若要完全無人值守，需要：(1) BIOS 設定「AC 電力恢復後自動開機」；(2) Windows 自動登入（`netplwiz`，取消「必須輸入使用者名稱和密碼」；有安全取捨，請自行評估）。否則停電後要有人登入一次。
> **Windows 更新**會自動重開機：在「設定 → Windows Update → 進階 → 使用時數」把夜間排除，並確認重開後會回來。

### 9.3 完成

全部打勾後，網站就是上線狀態了。把 `BASE_URL` 分享給班長與同學。日常操作見 [`OPERATIONS.md`](OPERATIONS.md)。
