# buddha

個人自修與研討用的佛法網站（GitHub Pages）。

- `/heartsutra/`：心經二百六十字
- `/lamrim/`：廣論逐段對讀（道前基礎、下士道、中士道、上士道；止觀：奢摩他、毗缽舍那上）

## 廣論逐段對讀

- 科判：`data/lamrim/kepan.json`（依《菩提道次第引導科判》，月光藏 B000158；分篇章 `sections`）
- 文本：原文 B000026、止觀校訂本 B000083／B000364、四家合註 B000029、手抄稿 B000027、廣海明月 B000035、廣論止觀初探 B000036／B000211
- 段落資料：`data/lamrim/segments/{科判編號}.json`
- 原始資料：`data/amec/raw/`（大慈恩月光藏 API 下載）
- 決策紀錄：`docs/adr/`；術語表：`CONTEXT.md`；計畫：`docs/PLAN.md`

更新資料：

```
python tools/fetch_amec.py      # 需能連到 amec.amrtf.org
python tools/kepan_sanshi.py   # 下士、中士、上士道科判寫入 kepan.json
python tools/build_segments.py
```

文本取自[大慈恩月光藏](https://amec.amrtf.org/)，依其[智慧財產權聲明](https://amec.amrtf.org/copyright)作非營利使用，內容未經增刪。

## 安裝、維運與備份（第 7 里程碑）

站主在自己的電腦（Windows + Docker Desktop 為主，也支援 Linux／macOS）架站、對外開放、每日自動備份：

- [`docs/INSTALL.md`](docs/INSTALL.md)：從零安裝（Docker、Tailscale Funnel、Google 登入、`.env`、備份設定、匯入廣論、開機自動啟動）。
- [`docs/OPERATIONS.md`](docs/OPERATIONS.md)：更新、重新匯入書本、新增同學、備份與**還原演練**、災難還原、更換網址、age 私鑰遺失、故障排除。
- [`docs/DEPLOY-CHECKLIST.md`](docs/DEPLOY-CHECKLIST.md)：每次部署逐項勾選的檢查清單。
- 備份是 compose 的 `backup` 服務（`backup/Dockerfile`、`scripts/*.sh`）：`docker compose run --rm backup now|check|status|restore …`。age 私鑰絕不放在伺服器上，只設定公鑰 `AGE_PUBLIC_KEY`。
- `sh scripts/secret-scan.sh`：檢查 repo 沒有夾帶祕密；`sh scripts/deploy-check.sh`：檢查 `.env` 與上線狀態（Windows 版指令見 DEPLOY-CHECKLIST）。

## 開發與測試指令（server/）

伺服器版（Node.js 22 + PostgreSQL 16，見 `docs/ARCHITECTURE.md`）放在 `server/`。

```
cd server
npm ci
npm run lint        # ESLint + Prettier
npm run build       # TypeScript 編譯到 dist/
npm test            # Vitest；整合測試需要真的 PostgreSQL
npm run migrate     # 套用 migrations/
```

- 測試資料庫：若設定 `TEST_DATABASE_URL` 就用它；否則測試會用本機的 PostgreSQL 16 程式（`initdb`）建立暫存叢集，結束後刪除。
- 本機以 Docker 啟動：`cp .env.example .env`，填入 `POSTGRES_PASSWORD`、`SESSION_SECRET` 等，再 `docker compose up -d --build`；網站綁在 `127.0.0.1:3000`，`/healthz` 可檢查狀態。
- GitHub Actions（`.github/workflows/ci.yml`）在每次推送執行 lint、build、test、`shellcheck scripts/*.sh`、`docker compose config`，並在 Docker 內實際跑一次「備份→加密→（本機模擬）雲端→還原」。
- 備份腳本的整合測試（`server/test/integration/backup.scripts.test.ts`）需要 `pg_dump`、`pg_restore`、`age`、`rclone`（缺少時自動略過；`REQUIRE_BACKUP_TOOLS=1` 則改為失敗）。Debian／Ubuntu：`sudo apt-get install -y postgresql-client age rclone shellcheck`。

## 匯入廣論資料（第 2 里程碑）

把 `data/lamrim/`（科判、369 個段檔、`scripture.json` 的層與聲明設定）寫入資料庫。匯入程式冪等：重複執行不會改變既有資料列的 `id`，只更新內容有變的列；驗證有任何錯誤就一筆都不寫，並列出全部錯誤。

```
# 先啟動服務（app 啟動時會自動套用遷移）
docker compose up -d --build

# 試跑：只輸出報告，不改動資料庫
docker compose run --rm app node dist/cli/import.js --scripture lamrim --dry-run

# 正式匯入
docker compose run --rm app node dist/cli/import.js --scripture lamrim

# 科判樹在 app 啟動時載入記憶體，匯入後重啟才會生效
docker compose restart app
```

- 來源資料取自容器內的 `DATA_DIR`：compose 把 repo 的 `data/` 唯讀掛載到 `/data`，所以改了 `data/lamrim/` 不必重建映像；映像本身也內建一份 `data/lamrim`（`data/amec/raw` 不進映像）。
- 本機開發（`server/`）：`npm run build && DATABASE_URL=postgres://… DATA_DIR=../data npm run import -- --scripture lamrim --dry-run`。
- 報告列出各資料表新增／更新／未變／刪除筆數，以及各層有內容的段數，可用來抽查。
- 文本依月光藏〈智慧財產權聲明〉原樣匯入（ADR 0010）；匯入時只移除不安全的 HTML 標記（`script`、`on*` 屬性、`javascript:` 連結等），不改動任何文字。

## Google 登入與名單（第 4 里程碑）

只有站主名單內的人能用 Google 帳號登入；書本頁不需登入，筆記與後台需要（ADR 0022、0037）。伺服器不保存密碼，也不保存 Google 的任何權杖。

- 站主：站主需先照 [`docs/GOOGLE-SETUP.md`](docs/GOOGLE-SETUP.md) 在 Google Cloud 建立 OAuth 用戶端，把 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`OWNER_EMAIL`、`SESSION_SECRET` 填進 `.env`。`OWNER_EMAIL` 每次啟動都會確保是站主（不在名單就自動建立）。
- 加入同學（後台於第 6 里程碑完成前，用指令）：

  ```
  docker compose exec app node dist/cli/add-user.js --email student@gmail.com --name 小華
  # 也可：... add-user.js student@gmail.com "小華"；--owner 可同時設為站主
  ```

  已在名單內的 email 不會重複建立；email 不分大小寫；首次登入時綁定 Google 帳號（之後以 Google 的 `sub` 識別，不受 email 變動影響）。
- 路由：`GET /auth/login?next=`、`GET /auth/callback`、`POST /auth/logout`、`GET /api/me`、`/admin`（站主或班長；內容於第 6 里程碑）。
- 安全設計：授權碼流程 + PKCE + state + nonce，ID 權杖依 JWKS 驗簽並驗 `iss`／`aud`／`exp`／`nonce`／`email_verified`；session 隨機 256 位元、資料庫只存 SHA-256、30 天滑動到期；所有寫入請求檢查 `Origin` 與 CSRF 權杖；`/auth/*` 有速率限制；`next` 只接受站內路徑。
- 測試用登入：`TEST_LOGIN_ENABLED=1`（且 `NODE_ENV` 不是 production）才會有 `POST /auth/test-login`，供整合測試與 Playwright 使用，仍須在名單內。**生產環境絕不可啟用**（設定檢查會使程式拒絕啟動）。
- 端到端測試（含登入、登出）：`cd server && npm run test:e2e`（沙箱若沒有 Playwright 的瀏覽器，可設 `PW_CHROMIUM_PATH` 指向現成的 Chrome／Chromium）。
