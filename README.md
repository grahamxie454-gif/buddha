# buddha

個人自修與研討用的佛法網站（GitHub Pages）。

- `/heartsutra/`：心經二百六十字
- `/lamrim/`：廣論逐段對讀（道前基礎；止觀：奢摩他、毗缽舍那上）

## 廣論逐段對讀

- 科判：`data/lamrim/kepan.json`（依《菩提道次第引導科判》，月光藏 B000158；分篇章 `sections`）
- 文本：原文 B000026、止觀校訂本 B000083／B000364、四家合註 B000029、手抄稿 B000027、廣海明月 B000035、廣論止觀初探 B000036／B000211
- 段落資料：`data/lamrim/segments/{科判編號}.json`
- 原始資料：`data/amec/raw/`（大慈恩月光藏 API 下載）
- 決策紀錄：`docs/adr/`；術語表：`CONTEXT.md`；計畫：`docs/PLAN.md`

更新資料：

```
python tools/fetch_amec.py      # 需能連到 amec.amrtf.org
python tools/build_segments.py
```

文本取自[大慈恩月光藏](https://amec.amrtf.org/)，依其[智慧財產權聲明](https://amec.amrtf.org/copyright)作非營利使用，內容未經增刪。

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
- GitHub Actions（`.github/workflows/ci.yml`）在每次推送執行 lint、build、test。
