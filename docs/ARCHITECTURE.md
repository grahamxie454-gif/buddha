# 福智研討班網站：架構設計

- 狀態：草案，待站主審閱（2026-12-04）
- 依據：`docs/adr/0001`–`0041`（衝突時以較新者為準）、`docs/SITE.md`、`CONTEXT.md`
- 對應規格：`docs/specs/milestones.md`（第一階段七個里程碑與驗收條件）
- 範圍：本文件定「第一階段」要寫的東西，第二階段只預留欄位或表，並標明 `[PHASE 2]`。

## 1. ADR 覆蓋關係（本文件採用的最終決定）

| 主題 | 最終採用 | 被取代 |
|---|---|---|
| 對外與主機 | 站主電腦 Docker + Tailscale Funnel（ADR 0039） | 0021 的 Cloudflare Tunnel |
| 首頁 | 「福智研討班」入口（ADR 0036），廣論有自己的經典首頁 `/lamrim/`（0014） | 0013 首頁即廣論 |
| 本週研討段 | 存資料庫，由班長設定（ADR 0038） | 0020 的 `study.json` |
| 筆記儲存 | 伺服器端，登入後才看得到（0025、0027、0037） | 0001、0017 瀏覽器本機 |
| 書本頁 | 由伺服器依資料庫產生（ADR 0024） | 0019 建置期靜態頁 |
| 資料單位 | 經典 → 篇章 → 科判樹 → 段 → 句（ADR 0034） | 以廣論為唯一主題 |
| 階段 | 第一階段 / 第二階段（ADR 0040） | — |

## 2. 技術選型

| 層 | 選擇 | 理由（簡述） |
|---|---|---|
| 執行環境 | Node.js 22 LTS + TypeScript（strict） | ADR 0023 |
| HTTP 框架 | **Fastify 5**（不用 Express） | 內建請求驗證、`inject()` 可不開連接埠做整合測試、cookie／helmet／rate-limit／static 外掛齊全、TypeScript 型別完整；Express 並無明顯優勢 |
| 資料庫 | PostgreSQL 16（官方映像，含 `citext`、`pg_trgm`） | ADR 0023、0028 |
| 資料庫存取 | `pg` + 手寫 SQL，不用 ORM | 表約 20 張、查詢簡單；SQL 即文件，遷移檔也是 SQL |
| 驗證 | `zod`（環境變數與請求 body） | 單一驗證寫法 |
| 登入 | `openid-client`（Google OIDC，授權碼＋PKCE） | 不自行實作 JWT 驗簽 |
| 頁面 | **伺服器端產生 HTML**（TypeScript 樣板函式，自動跳脫），輕量瀏覽器端 JS（原生 ES module，無打包工具、無 SPA 框架） | 頁面以閱讀為主；每段一個真實網址與分享預覽（ADR 0019、0024） |
| 測試 | Vitest（單元、整合，連真實 PostgreSQL）、Playwright（端到端） | 見 `docs/PROCESS.md` 測試角色 |
| 部署 | Docker Compose：`app` + `db` 兩個服務（第 7 里程碑加 `backup`） | ADR 0023、0039 |

### 2.1 部署拓樸

```
同學瀏覽器 ──https──> Tailscale Funnel (https://<機器>.<tailnet>.ts.net)
                              │ 轉到站主電腦 127.0.0.1:3000
                    ┌─────────▼──────────┐   Docker Compose（站主電腦）
                    │ app (Node 22)      │──── db (postgres:16, volume pgdata)
                    │  Fastify, :3000    │
                    │  /data (唯讀掛載 repo 的 data/) │
                    └────────────────────┘
backup 容器／排程（M7）：pg_dump → 本機另一顆硬碟 + 加密後上傳 Google 雲端硬碟（ADR 0026）
```

主機限制（影響設計）：
- 電腦關機或 Tailscale 斷線，整站停擺（ADR 0024 已接受）。`app` 與 `db` 設 `restart: unless-stopped`，Docker 隨開機啟動。
- Funnel 在 TLS 終止後以 HTTP 轉給 `app`，並帶 `X-Forwarded-*`。`app` 的對外網址一律取自環境變數 `BASE_URL`，不從請求標頭推斷。
- Google OAuth 回呼網址 = `BASE_URL + /auth/callback`，改網域時只改 `BASE_URL` 並到 Google Cloud 更新登記（ADR 0039）。
- `app` 只綁 `127.0.0.1:3000`；`db` 不對主機開連接埠。

### 2.2 全站固定要求

- 頁尾每頁都有：「本站為研討班自學用，非福智官方網站」（ADR 0036），並附月光藏〈智慧財產權聲明〉連結。
- 每個內容層（原文、合註、講記…）的面板底部顯示該筆內容的出處：著作名、著作編號、卷次、版本、時間戳、月光藏連結，以及聲明連結與摘要（ADR 0010）。出處資料以「每筆內容」為單位存放（同一層的不同段可能來源不同，例如止觀的原文來自校訂本）。
- 書本文字不增刪修改（ADR 0010）；匯入時只移除不安全標記（見 §9.3）。

## 3. 儲存庫目錄（新增 `server/`）

```
buddha/
├─ data/                      既有：科判與段資料（匯入來源）
│  └─ lamrim/{kepan.json, segments/*.json, scripture.json(新增，M2)}
├─ tools/                     既有 Python 抓取與切段工具（不動）
├─ heartsutra/ lamrim/        既有靜態頁（第一階段由伺服器原樣提供 /heartsutra/；lamrim/ 草稿僅供參考）
├─ docs/                      ADR、本文件、specs/
├─ docker-compose.yml         app + db（M7 加 backup）
├─ .env.example               環境變數範本（不含祕密）
└─ server/
   ├─ package.json  tsconfig.json  Dockerfile  .dockerignore
   ├─ migrations/             純 SQL，依檔名順序：0001_init.sql, 0002_...
   ├─ public/                 靜態檔：css/site.css（沿用心經頁配色，ADR 0018）、js/*.js、fonts/
   ├─ src/
   │  ├─ main.ts              啟動：讀設定 → 跑遷移 → 開 Fastify
   │  ├─ app.ts               buildApp(deps)：註冊外掛與路由（測試共用）
   │  ├─ config.ts            以 zod 解析環境變數，缺值即啟動失敗
   │  ├─ db/                  pool.ts、migrate.ts、queries/*.ts（每個領域一檔）
   │  ├─ auth/                oidc.ts、session.ts、csrf.ts、guards.ts、testLogin.ts
   │  ├─ services/            access.ts（可讀經典／層）、kepan.ts（記憶體快取樹）、notes.ts、classes.ts、audit.ts
   │  ├─ routes/              home.ts、scripture.ts、segment.ts、auth.ts、notes.ts、progress.ts、health.ts、admin/{index,users,classes,weekly,audit}.ts
   │  ├─ views/               layout.ts、html.ts（跳脫樣板）、home.ts、scripture.ts、segment.ts、admin/*.ts、components/{kepanTree,drawer,layerPanel,sourceBlock,footer}.ts
   │  ├─ importer/            reader.ts、validate.ts、sanitize.ts、upsert.ts、report.ts
   │  └─ cli/                 import.ts、migrate.ts、seed-test.ts、create-owner.ts
   └─ test/                   unit/、integration/（Fastify inject + 真實 PG）、e2e/（Playwright）、fixtures/
```

## 4. PostgreSQL 結構（階段一建立於 `0001_init.sql`）

慣例：主鍵 `bigint generated always as identity`；時間皆 `timestamptz`（UTC）；email 以 `citext`；列舉用 `text` + `CHECK`，便於日後擴充；所有外鍵明確指定刪除行為。

```sql
CREATE EXTENSION IF NOT EXISTS citext;

-- ===== 書本結構（由匯入程式維護，網站執行時唯讀）=====

CREATE TABLE scriptures (                      -- 經典（ADR 0034）
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9-]*$'),  -- 網址代號：lamrim
  title       text NOT NULL,                   -- 菩提道次第廣論
  short_title text,
  is_public   boolean NOT NULL DEFAULT true,   -- 訪客可讀（ADR 0037）
  sort_order  int NOT NULL DEFAULT 0,
  imported_at timestamptz
);

CREATE TABLE sections (                        -- 篇章（道前基礎、三士道、止觀）
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scripture_id bigint NOT NULL REFERENCES scriptures ON DELETE CASCADE,
  key          text NOT NULL,                  -- daoqian / zhiguan（對應 kepan.json sections[].key）
  title        text NOT NULL,
  sort_order   int NOT NULL,
  meta         jsonb NOT NULL DEFAULT '{}',    -- textBase 等原樣保存
  UNIQUE (scripture_id, key)
);

CREATE TABLE kepan_nodes (                     -- 科判樹節點（含非段的中間層）
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scripture_id bigint NOT NULL REFERENCES scriptures ON DELETE CASCADE,
  section_id   bigint NOT NULL REFERENCES sections ON DELETE CASCADE,
  node_id      text NOT NULL,                  -- '1.2.2.1'、'Z6.1.2'；經典內唯一
  parent_id    bigint REFERENCES kepan_nodes ON DELETE CASCADE,
  level        int NOT NULL,
  title        text NOT NULL,
  sort_order   int NOT NULL,                   -- 全經典先序（深度優先）順序
  start_page   int,
  is_segment   boolean NOT NULL DEFAULT false,
  out_of_scope boolean NOT NULL DEFAULT false, -- 月光藏尚未出版（ADR 0012），列在目錄但無內容
  meta         jsonb NOT NULL DEFAULT '{}',    -- startOffset、startPhrase、note
  UNIQUE (scripture_id, node_id)
);
CREATE INDEX ON kepan_nodes (parent_id);

CREATE TABLE segments (                        -- 段 = 科判最細一層（ADR 0005）
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scripture_id bigint NOT NULL REFERENCES scriptures ON DELETE CASCADE,
  seg_id       text NOT NULL,                  -- 'Z1'、'4.1.1.1'；網址用；經典內唯一
  section_id   bigint NOT NULL REFERENCES sections ON DELETE CASCADE,
  node_id      bigint NOT NULL UNIQUE REFERENCES kepan_nodes ON DELETE CASCADE,
  title        text NOT NULL,
  start_page   int,                            -- 福智版頁碼（可為空，如 id '0'）
  end_page     int,
  seq          int NOT NULL,                   -- 閱讀順序（上一段／下一段）
  UNIQUE (scripture_id, seg_id),
  UNIQUE (scripture_id, seq)
);

CREATE TABLE layers (                          -- 每部經典可對讀的層（ADR 0034、0035）
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scripture_id  bigint NOT NULL REFERENCES scriptures ON DELETE CASCADE,
  code          text NOT NULL,                 -- yuanwen / fazun / hezhu / jiangji / ghmy / zhenru
  kind          text NOT NULL CHECK (kind IN ('yuanwen','fazun','hezhu','lecture')),
  label         text NOT NULL,                 -- 介面名稱：原文、法尊原譯、四家合註、講記…
  sort_order    int NOT NULL,
  is_enabled    boolean NOT NULL DEFAULT true,
  is_public_default boolean NOT NULL DEFAULT true,  -- 訪客預設可見（ADR 0035）
  source_title  text,                          -- 層級來源摘要（各筆內容另有精確出處）
  work_ids      text[] NOT NULL DEFAULT '{}',  -- {B000026,B000083}
  notice_url    text,                          -- https://amec.amrtf.org/copyright
  notice_text   text,                          -- 聲明摘要（ADR 0010）
  UNIQUE (scripture_id, code)
);

CREATE TABLE segment_layer_content (           -- 某段在某層的內容；講記類一段有多筆
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  segment_id   bigint NOT NULL REFERENCES segments ON DELETE CASCADE,
  layer_id     bigint NOT NULL REFERENCES layers ON DELETE CASCADE,
  ord          int NOT NULL DEFAULT 0,         -- 同層內順序（講次順序）；單筆層為 0
  title        text,                           -- 講次標題：'0259　自他一切利益…'
  range_text   text,                           -- 原 range：廣論段落／音檔／手抄頁行
  audio_url    text,
  html         text NOT NULL,                  -- 已淨化的內容 HTML（§9.3）
  plain_text   text NOT NULL,                  -- 去標記純文字（[PHASE 2] 搜尋用，階段一先存）
  source       jsonb NOT NULL,                 -- {title, work, volume, version, timestamp, url}
  meta         jsonb NOT NULL DEFAULT '{}',    -- 該筆的 startPage/endPage 等
  content_hash text NOT NULL,                  -- sha256(html + audio_url + range_text + title + source)，供匯入比對
  UNIQUE (segment_id, layer_id, ord)
);
CREATE INDEX ON segment_layer_content (layer_id);
-- [PHASE 2] CREATE EXTENSION pg_trgm; CREATE INDEX ... USING gin (plain_text gin_trgm_ops);

-- ===== 使用者、班級、權限 =====

CREATE TABLE users (                           -- 登入名單（ADR 0022）
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email        citext NOT NULL UNIQUE,         -- 名單即此表；不在表內不得登入
  google_sub   text UNIQUE,                    -- 首次登入時寫入
  display_name text NOT NULL,                  -- 初值取 Google 名稱；站主可改
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  is_owner     boolean NOT NULL DEFAULT false, -- 站主（ADR 0033）
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);
CREATE UNIQUE INDEX one_owner ON users ((true)) WHERE is_owner;  -- 全站只有一位站主

CREATE TABLE classes (                         -- 班級（ADR 0027）
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL UNIQUE,
  archived_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE class_members (                   -- 角色在此關係上（ADR 0033）
  class_id bigint NOT NULL REFERENCES classes ON DELETE CASCADE,
  user_id  bigint NOT NULL REFERENCES users ON DELETE CASCADE,
  role     text NOT NULL DEFAULT 'member' CHECK (role IN ('member','leader')),
  added_by bigint REFERENCES users,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (class_id, user_id)
);
CREATE INDEX ON class_members (user_id);

CREATE TABLE class_scriptures (                -- 班級研讀的經典（僅站主設定，ADR 0035）
  class_id     bigint NOT NULL REFERENCES classes ON DELETE CASCADE,
  scripture_id bigint NOT NULL REFERENCES scriptures ON DELETE CASCADE,
  PRIMARY KEY (class_id, scripture_id)
);
CREATE TABLE class_layers (                    -- 班級在各經典顯示的層；無任何列＝用公開預設
  class_id bigint NOT NULL REFERENCES classes ON DELETE CASCADE,
  layer_id bigint NOT NULL REFERENCES layers ON DELETE CASCADE,
  PRIMARY KEY (class_id, layer_id)
);

CREATE TABLE weekly_study (                    -- 本週研討（ADR 0038、0045）；每班每經典一列
  class_id     bigint NOT NULL REFERENCES classes ON DELETE CASCADE,
  scripture_id bigint NOT NULL REFERENCES scriptures ON DELETE CASCADE,
  segment_id   bigint NOT NULL REFERENCES segments ON DELETE RESTRICT,  -- 起點所在的段
  set_by       bigint NOT NULL REFERENCES users,
  set_on       date NOT NULL DEFAULT current_date,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  -- 0002_page_lines：範圍。start_n 為空＝舊式只指定整段；end_* 為空＝尚未設定終點
  start_n         int,                         -- 起點句序號（segment_sentences.n）
  end_segment_id  bigint REFERENCES segments ON DELETE RESTRICT,
  end_n           int,
  -- 起點、終點的段必須屬於 scripture_id 那部經典：複合外鍵 (scripture_id, segment_id)／(scripture_id, end_segment_id)
  -- → segments (scripture_id, id)（segments 另有 UNIQUE (scripture_id, id)）。終點在起點之後由應用層檢查（依 segments.seq）。
  PRIMARY KEY (class_id, scripture_id)         -- 歷史靠 audit_log
);
CREATE TABLE segment_sentences (               -- 原文每句的書本頁行（ADR 0045，0002_page_lines）
  segment_id bigint NOT NULL REFERENCES segments ON DELETE CASCADE,
  n          int    NOT NULL,                  -- 句序號，同原文 HTML 的 data-n
  page       int    NOT NULL,
  line       int    NOT NULL CHECK (line BETWEEN 1 AND 13),
  approx     boolean NOT NULL DEFAULT true,    -- 估算值（false＝講記定點）
  by_range   boolean NOT NULL DEFAULT false,   -- 頁碼只靠段起訖頁內插（止觀）：「約（可能差數行）」；必為估算
  excerpt    text   NOT NULL,                  -- 句首約 40 字
  PRIMARY KEY (segment_id, n)
);

-- ===== 筆記與閱讀進度 =====

CREATE TABLE notes (                           -- 筆記（ADR 0025、0027、0037、0032）
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      bigint NOT NULL REFERENCES users ON DELETE CASCADE,
  scripture_id bigint NOT NULL REFERENCES scriptures ON DELETE RESTRICT,
  segment_id   bigint NOT NULL REFERENCES segments ON DELETE RESTRICT,
  body         text NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),  -- 純文字
  visibility   text NOT NULL DEFAULT 'private'
               CHECK (visibility IN ('private','class','public')),
               -- public ＝ 所有登入者可見，不對網路公開（ADR 0037）
               -- 階段一：應用層只接受 'private'（見 §6）
  hidden_at     timestamptz,                   -- [PHASE 2 使用] 隱藏狀態；欄位先建
  hidden_by     bigint REFERENCES users,
  hidden_reason text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((hidden_at IS NULL) = (hidden_by IS NULL))
);
CREATE INDEX ON notes (user_id, segment_id);
CREATE INDEX ON notes (segment_id, visibility) WHERE visibility <> 'private';

CREATE TABLE reading_progress (                -- 「繼續閱讀」（已登入者，跨裝置）
  user_id      bigint NOT NULL REFERENCES users ON DELETE CASCADE,
  scripture_id bigint NOT NULL REFERENCES scriptures ON DELETE CASCADE,
  segment_id   bigint NOT NULL REFERENCES segments ON DELETE CASCADE,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, scripture_id)
);

-- ===== 工作階段與稽核 =====

CREATE TABLE sessions (
  id_hash     bytea PRIMARY KEY,               -- sha256(cookie 內的隨機權杖)；庫內不存明文
  user_id     bigint NOT NULL REFERENCES users ON DELETE CASCADE,
  csrf_token  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  user_agent  text
);
CREATE INDEX ON sessions (user_id);
CREATE INDEX ON sessions (expires_at);

CREATE TABLE audit_log (                       -- 後台操作紀錄（ADR 0032）；應用層只 INSERT
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  actor_id    bigint REFERENCES users ON DELETE SET NULL,
  actor_label text NOT NULL,                   -- 當時的名稱／email，使用者刪除後仍可讀
  action      text NOT NULL,                   -- 'user.add' 'user.disable' 'class.create' 'member.add' 'member.role' 'class.books' 'weekly.set' 'import.run' ...
  target_type text NOT NULL,
  target_id   text,
  class_id    bigint REFERENCES classes ON DELETE SET NULL,  -- 供班長範圍篩選
  detail      jsonb NOT NULL DEFAULT '{}'      -- 變更前後值
);
CREATE INDEX ON audit_log (at DESC);
CREATE INDEX ON audit_log (class_id, at DESC);

CREATE TABLE schema_migrations (               -- 由遷移程式建立
  version    text PRIMARY KEY,                 -- 檔名 '0001_init'
  checksum   text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);
```

### 4.1 階段二預留（另立遷移檔，不在 `0001_init.sql`）`[PHASE 2]`

```sql
-- 0100_sentences.sql  [PHASE 2]  句對應（ADR 0029）
CREATE TABLE sentences (                       -- 原文層內容切成句
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  segment_id bigint NOT NULL REFERENCES segments ON DELETE CASCADE,
  content_id bigint NOT NULL REFERENCES segment_layer_content ON DELETE CASCADE, -- 來源：原文層那一筆
  ord        int NOT NULL,
  char_start int NOT NULL, char_end int NOT NULL,   -- 在 content.plain_text 中的位置
  UNIQUE (segment_id, ord)
);
CREATE TABLE sentence_links (                  -- 原文句 ↔ 其他層位置
  sentence_id bigint NOT NULL REFERENCES sentences ON DELETE CASCADE,
  content_id  bigint NOT NULL REFERENCES segment_layer_content ON DELETE CASCADE,
  char_start  int NOT NULL, char_end int,
  method      text NOT NULL CHECK (method IN ('auto','manual')),
  score       real, reviewed_by bigint REFERENCES users,
  PRIMARY KEY (sentence_id, content_id)
);
CREATE TABLE sentence_reports ( id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sentence_id bigint NOT NULL REFERENCES sentences, content_id bigint REFERENCES segment_layer_content,
  user_id bigint NOT NULL REFERENCES users, comment text, status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now() );              -- 「這裡對錯了」
ALTER TABLE notes ADD COLUMN sentence_id bigint REFERENCES sentences ON DELETE SET NULL;

-- 0101_threads.sql  [PHASE 2]  段落討論串（ADR 0041）
CREATE TABLE threads (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scripture_id bigint NOT NULL REFERENCES scriptures, segment_id bigint NOT NULL REFERENCES segments,
  sentence_id bigint REFERENCES sentences ON DELETE SET NULL,
  author_id bigint NOT NULL REFERENCES users ON DELETE CASCADE,
  title text NOT NULL, body text NOT NULL,
  reply_policy text NOT NULL DEFAULT 'class' CHECK (reply_policy IN ('class','all','locked')),
      -- class＝開串者所屬班級成員（任一班）；all＝所有登入者；locked＝無人可回
  hidden_at timestamptz, hidden_by bigint REFERENCES users, hidden_reason text,
  deleted_at timestamptz, created_at timestamptz NOT NULL DEFAULT now() );
CREATE TABLE replies (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  thread_id bigint NOT NULL REFERENCES threads ON DELETE CASCADE,
  author_id bigint NOT NULL REFERENCES users ON DELETE CASCADE,
  body text NOT NULL, hidden_at timestamptz, hidden_by bigint REFERENCES users, hidden_reason text,
  deleted_at timestamptz, edited_at timestamptz, created_at timestamptz NOT NULL DEFAULT now() );
-- 另：全文搜尋索引（pg_trgm，ADR 0028）；後台書本管理匯入需要的 import_runs 表（ADR 0035）。
```

### 4.2 資料模型要點
- 經典→段→句：`scriptures → sections → kepan_nodes → segments → (sentences)`；段在經典內以 `seg_id` 唯一（網址），在全庫以 `id` 唯一（外鍵）。
- 非段的科判節點（如 `1`、`1.2`）只在 `kepan_nodes`，供目錄樹與麵包屑；`out_of_scope` 節點顯示「月光藏尚未出版」且不可點。
- 層的可見性分三處：`layers.is_enabled`（整層停用）→ `layers.is_public_default`（訪客）→ `class_layers`（班級成員）。見 §5.2。
- 筆記以 `(user, segment)` 為定位，每段可有多則；階段二加 `sentence_id` 後可指到句。
- 沒有「刪除使用者」功能：停用即可（`status='disabled'`），避免孤立筆記與紀錄。

## 5. 身分、權限與登入

### 5.1 角色
| 角色 | 判定 |
|---|---|
| 訪客 | 無有效 session |
| 登入成員 | 有效 session 且 `users.status='active'` |
| 班長 | `class_members.role='leader'`（**僅對該班**有效，且班級未封存） |
| 站主 | `users.is_owner = true`（全站一位，由 `OWNER_EMAIL` 在啟動時 upsert） |

站主不需加入班級；班長同時是該班成員。權限檢查集中在 `auth/guards.ts`（`requireLogin`、`requireOwner`、`requireLeaderOf(classId)`），路由不得自行判斷。

### 5.2 書本可見規則（`services/access.ts`）
- 經典可讀：`is_public` 為真，或站主，或使用者所屬任一班的 `class_scriptures` 含它。
- 顯示哪些層（`is_enabled` 的層中）：
  - 訪客：`is_public_default` 的層。
  - 登入成員：目前選定班級（預設其第一個班，以 cookie `cls` 記憶；屬多班可切換，ADR 0036）在 `class_layers` 中勾選的層；該班對此經典沒有任何勾選 → 同訪客預設。
  - 站主：全部啟用的層。
- 原文層（`kind='yuanwen'`）永遠顯示於左欄，不受上述影響。

### 5.3 Google OIDC 登入流程（ADR 0022）
1. `GET /auth/login?next=/lamrim/Z1/`：產生 `state`、`nonce`、PKCE `code_verifier`，連同 `next`（只接受以 `/` 開頭的站內路徑）存入短效（10 分鐘）簽章 cookie `oauth_tx`（httpOnly、sameSite=lax、secure），轉址到 Google。範圍 `openid email profile`。
2. `GET /auth/callback`：驗 `state`、換取 token、驗 id_token（簽章、`aud`、`nonce`、`exp`），要求 `email_verified=true`。
3. 以 `google_sub` 找使用者；找不到則以 email（不分大小寫）找名單。仍找不到或 `status='disabled'` → 顯示 403「您的帳號不在名單內，請聯絡班長」，不建立 session。名單內且尚無 `google_sub` → 寫入；已有 `google_sub` 但與此次不同 → 拒絕並記錄。
4. 成功：更新 `last_login_at`，建立 session，轉到 `next` 或 `/`。
5. 不保存任何密碼、Google token（只用一次）。

### 5.4 Session 與 CSRF
- Cookie：生產 `__Host-sid`（`Secure; HttpOnly; SameSite=Lax; Path=/`，無 Domain）；本機 http 開發用 `sid`。是否加 `Secure` 依 `BASE_URL` 是否為 https，不依請求協定（Funnel 後的 app 看到的是 http）。
- 值為 32 位元組隨機權杖；庫內只存 sha256。有效期 30 天、滑動延長（每日最多更新一次）；登出即刪除該列；停用使用者時刪除其所有 session。
- CSRF（三層）：
  1. SameSite=Lax（跨站 POST 不帶 cookie）。
  2. 所有非 GET/HEAD 請求要求 `Origin`（缺少時用 `Referer`）主機等於 `BASE_URL` 主機。
  3. 同步權杖：session 的 `csrf_token`，表單以隱藏欄位 `_csrf`、`fetch` 以標頭 `X-CSRF-Token` 帶回；不符 → 403。權杖由伺服器寫入頁面 `<meta name="csrf-token">`。
- 所有會變更狀態的操作都用 POST/PATCH/DELETE，GET 絕不改資料；登出為 `POST /auth/logout`。
- 其他：`@fastify/helmet`（CSP：`script-src 'self'`，不用行內 script/事件屬性；`frame-ancestors 'none'`）、`@fastify/rate-limit`（`/auth/*` 與筆記寫入）；書本 HTML 與筆記一律在輸出時跳脫或已淨化。

### 5.5 測試用登入（繞過 Google）
- `POST /auth/test-login`（body `{email}`）僅在環境變數 `TEST_LOGIN_ENABLED=1` 時才**註冊路由**；否則該路徑回 404。
- `config.ts` 規則：`NODE_ENV=production` 且 `TEST_LOGIN_ENABLED=1` → 程序啟動即失敗並印出錯誤（雙重保險）。`docker-compose.yml` 預設不設此變數；測試用 `docker-compose.test.yml` 覆寫。
- email 仍須在名單內、狀態正常（走同一套名單與停用邏輯），建立的 session 與正式登入相同；因此 e2e 能測到權限，而不需 Google。
- 整合測試可直接呼叫 `createSession(userId)` 取得 cookie。

## 6. 路由與權限矩陣（第一階段）

欄位：訪＝訪客；成＝登入成員；班＝該班班長（對自己班）；主＝站主。○＝允許，✕＝拒絕（未登入回 302 到 `/auth/login`，已登入無權回 403；資料不存在或無權知道其存在時回 404）。
所有 `POST/PATCH/DELETE` 另需 CSRF（§5.4）。

### 6.1 公開閱讀與系統
| 方法 路徑 | 說明 | 訪 | 成 | 班 | 主 |
|---|---|---|---|---|---|
| GET `/` | 福智研討班入口；訪客：公開經典列表；登入：所屬班級、本週研討段、班級經典 | ○ | ○ | ○ | ○ |
| GET `/{code}/` | 經典首頁（篇章卡片、科判樹、繼續閱讀、本週研討標記）。`code` 如 `lamrim`；不存在或無權讀回 404 | ○* | ○* | ○* | ○ |
| GET `/{code}/{segId}/` | 段落頁（科判節點存在但非段、或超出範圍回 404；僅一層子段的節點不自動轉址） | ○* | ○* | ○* | ○ |
| GET `/heartsutra/…`、`/static/…`、`/favicon.ico`、`/robots.txt` | 靜態檔（心經頁原樣提供） | ○ | ○ | ○ | ○ |
| GET `/healthz` | 存活檢查（含 DB `select 1`），不含敏感資訊 | ○ | ○ | ○ | ○ |

\* 受 §5.2 約束：非公開經典需有權限。段落頁對「筆記」分頁：訪客的 HTML 完全不含任何筆記內容，只有「登入以寫筆記」連結（ADR 0037）。

### 6.2 認證
| 方法 路徑 | 說明 | 訪 | 成 | 班 | 主 |
|---|---|---|---|---|---|
| GET `/auth/login` | 轉到 Google；已登入則直接轉 `next` | ○ | ○ | ○ | ○ |
| GET `/auth/callback` | Google 回呼 | ○ | ○ | ○ | ○ |
| POST `/auth/logout` | 登出 | ✕ | ○ | ○ | ○ |
| POST `/auth/test-login` | 僅測試環境存在（§5.5） | 測試 | — | — | — |
| GET `/api/me` | 目前使用者與角色、所屬班級（JSON）；訪客回 401 | ✕ | ○ | ○ | ○ |

### 6.3 筆記與進度（JSON API；階段一只有私人筆記）

> 2026-12-05 更新（ADR 0054）：個人筆記已併入留言。下表的 `/api/notes*` 與 `/me/notes` 已移除（`/me/notes` 轉到 `/me/comments`），`notes` 資料表僅留作備份；筆記與整段留言的內容見 ADR 0053、0054。繼續閱讀（`/api/progress`）不變。
| 方法 路徑 | 說明 | 訪 | 成 | 班 | 主 |
|---|---|---|---|---|---|
| GET `/api/notes?scripture={code}&segment={segId}` | 列出**自己**在該段的筆記 | ✕ | ○ | ○ | ○ |
| POST `/api/notes` | 新增 `{scripture, segment, body}`；`visibility` 只接受 `private`（其他值 400） | ✕ | ○ | ○ | ○ |
| PATCH `/api/notes/{id}` | 修改自己的筆記內容 | ✕ | 本人 | 本人 | 本人 |
| DELETE `/api/notes/{id}` | 刪除自己的筆記 | ✕ | 本人 | 本人 | 本人 |
| GET `/me/notes` | 我的全部筆記列表（依經典與段分組，連回段落頁） | ✕ | ○ | ○ | ○ |
| PUT `/api/progress` | 記錄繼續閱讀位置 `{scripture, segment}` | ✕ | ○ | ○ | ○ |
| PUT `/api/weekly` | 段落頁把一句設為本週起點／終點 `{scripture, segment, n, which:'start'\|'end', class?}`；頁行由資料庫依句序號決定。成員 403、他班班長與不存在的班 404；限流依登入者 | 401 | 403 | 自己班 | ○ |

他人的筆記 id 一律回 404（不洩漏存在）。站主與班長**不能**讀取他人私人筆記（ADR 0032）。階段二加：GET `/api/notes/shared`、可見度切換、隱藏／取消隱藏 `POST /admin/notes/{id}/hide`。

### 6.4 後台（伺服器產生的表單頁；全部在 `/admin` 下）
後台入口條件：站主，或至少是一個未封存班級的班長；其他登入者 403。

| 方法 路徑 | 說明 | 訪 | 成 | 班 | 主 |
|---|---|---|---|---|---|
| GET `/admin` | 後台首頁：站主看全部；班長看自己的班 | ✕ | 403 | ○ | ○ |
| GET `/admin/users` | 使用者名單 | ✕ | 403 | 403 | ○ |
| POST `/admin/users` | 新增名單 email＋顯示名稱 | ✕ | 403 | 403 | ○ |
| POST `/admin/users/{id}` | 修改顯示名稱 | ✕ | 403 | 403 | ○ |
| POST `/admin/users/{id}/status` | 停用／恢復（停用即清除其 session）；不可停用站主 | ✕ | 403 | 403 | ○ |
| GET `/admin/classes` | 班級列表（站主：全部；班長：自己的班） | ✕ | 403 | ○(僅自己班) | ○ |
| POST `/admin/classes` | 建立班級 | ✕ | 403 | 403 | ○ |
| POST `/admin/classes/{id}` | 改名 | ✕ | 403 | 403 | ○ |
| POST `/admin/classes/{id}/archive`、`/unarchive` | 封存／取消封存 | ✕ | 403 | 403 | ○ |
| GET `/admin/classes/{id}` | 班級維護頁（成員、本週研討段、研讀書本） | ✕ | 403 | 自己班；他班 404 | ○ |
| POST `/admin/classes/{id}/members` | 以 email 加入**已在名單**的使用者為成員；不在名單回錯誤 | ✕ | 403 | 自己班 | ○ |
| POST `/admin/classes/{id}/members/{userId}/remove` | 移出成員；班長只能移出「成員」，不能移出班長 | ✕ | 403 | 自己班（僅 member） | ○ |
| POST `/admin/classes/{id}/members/{userId}/role` | 指定／取消班長 | ✕ | 403 | 403 | ○ |
| POST `/admin/classes/{id}/books` | 設定該班研讀的經典與層（寫 `class_scriptures`、`class_layers`） | ✕ | 403 | 403 | ○ |
| POST `/admin/classes/{id}/weekly` | 設定本週研討段（舊式整段）`{scripture, segment}`（該經典須在該班經典內） | ✕ | 403 | 自己班 | ○ |
| POST `/admin/classes/{id}/weekly/range` | 輸入頁-行設定本週研討範圍 `{scripture, start?, end?}`（如 `5-4`；伺服器解析成句並回報解析結果，ADR 0045） | ✕ | 403 | 自己班 | ○ |
| POST `/admin/classes/{id}/weekly/clear` | 清除本週研討範圍 | ✕ | 403 | 自己班 | ○ |
| GET `/admin/audit` | 操作紀錄（可依班級、操作者篩選） | ✕ | 403 | 403 | ○ |

註：
- 「自己班」＝請求者在該班 `role='leader'` 且班級未封存；站主不受限。越權一律不改資料並寫入伺服器日誌。
- 班長設定本週研討段可選擇的段限於該班研讀經典；選段介面用經典的科判樹（共用元件）。
- 每個變更操作在**同一交易**內寫 `audit_log`。
- 階段二後台增加：筆記隱藏、書本管理與匯入（ADR 0035）；班長可看本班紀錄。

## 7. 頁面渲染要點（細節見規格第 3 里程碑）

- 段落頁一次輸出所有「該使用者可見的層」的內容，右欄分頁以 JS 切換（`#layer=hezhu` 記在網址 hash，並以 localStorage 記住上次所選層）。單層在該段超過 48 KB（如廣海明月段 0 有 264 則）時不內嵌，改於第一次開啟分頁時由 `GET /{code}/{segId}/layer/{layer}/?fragment=1` 取得 HTML 片段（M3 實作，見 `docs/specs/m3-ui.md` §3）。講記層內每講以 `<details>` 或標題分隔，附該講出處與音檔連結。
- 內容 HTML 內的 class 由 `public/css/site.css` 定義樣式：`scripture-kai`（楷體，ADR 0031）、`scripture-fangsong`、`scripture-outline`、`supannotation-ba/yu/miao`（合註三家顏色）、`pg`（頁碼標記）、`title1–3`、`indent`、`no-indent`、`table`、`super_`、`sub_` 等（取自現有 segments 資料）。
- 科判樹與抽屜共用同一元件（ADR 0016）；整棵樹（約 570 節點）於 app 啟動時載入記憶體快取；匯入後需重啟 app（見 §9.4）。
- 每段頁 `<title>`、`og:*`、`<link rel=canonical>` 由伺服器輸出（ADR 0019、0024）。

## 8. 設定（環境變數，`.env.example`）

```
# --- 基本 ---
NODE_ENV=production                 # production | development | test
PORT=3000
BASE_URL=https://pc-name.tailnet-name.ts.net   # 對外網址；決定 Google 回呼與 cookie Secure
LOG_LEVEL=info
TRUST_PROXY=1                       # 位於 Funnel 後（信任最後 1 層代理）；直連請設 false

# --- 資料庫 ---
POSTGRES_USER=buddha
POSTGRES_PASSWORD=change-me         # compose 用
POSTGRES_DB=buddha
DATABASE_URL=postgres://buddha:change-me@db:5432/buddha

# --- 登入 ---
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
OWNER_EMAIL=owner@example.com       # 啟動時 upsert 為站主並加入名單
SESSION_SECRET=                     # 至少 32 字元隨機；簽 oauth_tx cookie
SESSION_TTL_DAYS=30

# --- 測試（生產環境禁用；NODE_ENV=production 時設為 1 會使啟動失敗）---
TEST_LOGIN_ENABLED=0

# --- 資料匯入 ---
DATA_DIR=/data                      # 容器內掛載 repo 的 data/（唯讀）

# --- 備份（第 7 里程碑）---
BACKUP_DIR=./backups                # 主機上的本機備份資料夾（掛載到 backup 容器的 /backups）
BACKUP_HOUR=3                       # 每天幾點備份（依 TZ）
BACKUP_RETENTION_DAYS=30
AGE_PUBLIC_KEY=                     # 加密公鑰（age1…，可多把）；私鑰由站主離線保管，絕不放在伺服器
RCLONE_REMOTE=gdrive:buddha-backups # rclone 遠端:資料夾；設定檔在 RCLONE_CONFIG_DIR（預設 ./rclone）
RCLONE_CONFIG_DIR=./rclone
TZ=Asia/Taipei
BACKUP_UID=1000                     # Linux：備份容器的使用者／群組（id -u／id -g）
BACKUP_GID=1000
# 備份失敗通知：依 §11.2-2 預設，寫日誌與 status.json（並同步到雲端資料夾）；無 Email
```

備份實作為 compose 的 `backup` 服務（ADR 0042）：`scripts/backup.sh`（匯出→加密→上傳→清理）、`scripts/restore.sh`（還原到新資料庫＋健康檢查）、`scripts/backup-entrypoint.sh`（每日排程迴圈、`now`／`check`／`restore`／`status`／`health`）。

`config.ts` 以 zod 解析；缺必要值或格式錯誤（如 `BASE_URL` 非 https 且 `NODE_ENV=production`）→ 啟動失敗並說明哪個變數。`.env` 不入版控。

## 9. 資料庫遷移與匯入

### 9.1 遷移
- 純 SQL 檔放 `server/migrations/NNNN_name.sql`，只增不改（已套用的檔案改動 → checksum 不符，啟動失敗）。
- 小型執行器 `db/migrate.ts`：取 `pg_advisory_lock`，建 `schema_migrations`，依檔名排序，每檔一個交易，成功才記錄版本。`app` 啟動時自動執行；也可 `docker compose run --rm app node dist/cli/migrate.js`。
- 不做自動回滾；還原靠備份（§M7）。

### 9.2 匯入程式契約（`node dist/cli/import.js --scripture lamrim [--dry-run]`）
輸入（唯讀）：
- `${DATA_DIR}/lamrim/scripture.json`（M2 新增的設定檔，ADR 0034「在設定檔登記」）：經典代號與名稱、篇章順序、層清單。範例：
  ```json
  {"code":"lamrim","title":"菩提道次第廣論","public":true,
   "layers":[
     {"code":"yuanwen","kind":"yuanwen","label":"原文","jsonKey":"yuanwen","shape":"single","order":1,"publicDefault":true},
     {"code":"fazun","kind":"fazun","label":"法尊原譯","jsonKey":"fazun","shape":"single","order":2,"publicDefault":true},
     {"code":"hezhu","kind":"hezhu","label":"四家合註","jsonKey":"hezhu","shape":"single","order":3,"publicDefault":true},
     {"code":"jiangji","kind":"lecture","label":"講記（南普陀版）","jsonKey":"jiangji","shape":"list","order":4,"publicDefault":true},
     {"code":"ghmy","kind":"lecture","label":"廣海明月","jsonKey":"ghmy","shape":"list","order":5,"publicDefault":true},
     {"code":"zhenru","kind":"lecture","label":"止觀初探（真如老師）","jsonKey":"zhenru","shape":"list","order":6,"publicDefault":true}],
   "notice":{"url":"https://amec.amrtf.org/copyright","text":"（月光藏〈智慧財產權聲明〉摘要）"}}
  ```
- `${DATA_DIR}/lamrim/kepan.json`：`sections[].{key,title,textBase,tree}`，`tree` 為巢狀節點 `{id,title,level,startPage,startOffset,startPhrase,segment,outOfScope,note,children}`。
- `${DATA_DIR}/lamrim/segments/*.json`：`{id,section,title,startPage,endPage,yuanwen|fazun|hezhu:{html,source,...}, jiangji|ghmy|zhenru:[{title,range,audio,html,source}]}`。

映射：
| 來源 | 目的 |
|---|---|
| `sections[]` | `sections`（`meta`＝textBase） |
| 樹中每個節點 | `kepan_nodes`（`node_id`＝`id`；`sort_order`＝深度優先序；`segment:true`→`is_segment`） |
| `segment:true` 節點＋同名 segment 檔 | `segments`（`seg_id`＝`id`；`seq`＝節點先序，跳過 `outOfScope`）；頁碼取檔內 `startPage/endPage` |
| `single` 形狀的鍵 | `segment_layer_content`，`ord=0`；`title`、`range_text`、`audio_url` 空；`source`＝其 `source`；`meta` 存該物件的其餘欄位（如 `startPage`） |
| `list` 形狀的鍵 | 每元素一列，`ord`＝陣列索引；`range`→`range_text`、`audio`→`audio_url` |

行為：
1. **驗證先行**（任一失敗則不寫入，輸出報告後以非零離開）：每個 `segment:true` 且非 `outOfScope` 的節點都有檔案、檔案的 `id` 與檔名一致、`section` 對得上、`seg_id`/`node_id` 無重複、每則內容有 `source.work` 與 `source.version`、`yuanwen` 必須存在。
2. **單一交易**，依自然鍵 upsert（`code`、`(scripture,key)`、`(scripture,node_id)`、`(scripture,seg_id)`、`(segment,layer,ord)`）。內容以 `content_hash` 比對，未變者不寫。
3. **冪等**：連續執行兩次，第二次回報「新增 0、更新 0」，資料列 `id` 不變（筆記的外鍵不受影響）。
4. 來源已不存在的列：內容列與無筆記／研討設定引用的段可刪除；被引用的段（`notes`、`weekly_study` 以 `RESTRICT`）則使匯入失敗並列出，不默默刪除。
5. 報告：各表新增／更新／未變／刪除數、警告清單（如某段缺合註屬正常，不算錯誤）。`--dry-run` 只輸出報告並回滾。
6. 結束時寫 `scriptures.imported_at`；非 dry-run 時寫一筆 `audit_log`（`import.run`，actor＝系統）。

### 9.3 HTML 淨化（`importer/sanitize.ts`）
白名單：`p span div h1–h6 blockquote br hr ul ol li table thead tbody tr th td figure figcaption sup sub strong em b i u a img`；屬性僅 `class`、`colspan`、`rowspan`、`href`（僅 http/https/站內）、`src`（同左）、`title`；移除 `script/style/iframe/object`、所有 `on*` 屬性、`javascript:` 連結。**測試要求**：對全部 369 個段檔，淨化前後的「純文字內容」逐字相同（確保不改文字，ADR 0010）。

### 9.4 匯入與快取
科判樹與層設定在 app 啟動時載入記憶體（約 570 節點）。匯入完成後須重啟 `app`（`docker compose restart app`）以重新載入；階段二後台匯入時改為進程內重新整理。

## 10. 測試策略（架構面）
- 單元：淨化、路徑與麵包屑、上一段／下一段、權限判斷函式。
- 整合（Vitest + `app.inject()` + 真實 PG，每次測試檔建立獨立 schema/資料庫、跑遷移與測試資料）：權限矩陣逐列測試（§6 每個路由 × 四種角色）、匯入冪等、CSRF 拒絕。
- 端到端（Playwright，`docker-compose.test.yml` 啟動，`TEST_LOGIN_ENABLED=1`）：每個里程碑的主流程並截圖。
- 測試資料：`server/test/fixtures/` 含迷你經典（3 段、2 層）與使用者（站主、班長 A、成員 A、班長 B、停用者）。

## 11. 假設與待站主決定

### 11.1 假設（未經站主指定，採最簡單做法；站主可否決）
1. HTTP 框架選 Fastify、不用 ORM、不用前端打包工具、客戶端 JS 為原生 ES module。
2. 登入名單即 `users` 表；`OWNER_EMAIL` 啟動時自動成為站主；沒有「刪除使用者」，只有停用。
3. 站主不需屬於班級也可進入後台與讀所有層；站主**不能**讀他人私人筆記。
4. 班長只能新增／移出「成員」；不能移出其他班長、不能指定班長（僅站主）。班長以 email 加入已在名單的人，看不到全站名單。
5. 一人可屬多班；已登入時目前班級用 cookie `cls` 記憶；無班級的登入者視同訪客的書本設定，首頁提示「尚未加入班級，請聯絡班長」。
6. 筆記為純文字，每段可有多則，上限 20,000 字；階段一只有「我的筆記」，另有簡單的 `/me/notes` 列表頁。
7. 「繼續閱讀」：只屬於登入者，存伺服器 `reading_progress`（跨裝置）；訪客不記錄也不顯示（ADR 0069，取代原先的 localStorage）。
8. `weekly_study` 每班每經典一列（覆蓋式），歷史只留在 `audit_log`；「本週」不做自動換週，由班長手動更換。
9. 上一段／下一段可跨篇章（例如上士道最後一段接止觀第一段）；`outOfScope` 節點不在導覽中。
10. 段落頁一次載入所有可見層（頁面較大但無需 API）；11MB 的段資料中單段多在數十 KB 級，若實測過大再改分層載入。
11. 分享預覽僅文字（`og:title`、`og:description`＝原文開頭約 100 字），不產生圖片。
12. `robots.txt` 允許索引書本頁，禁止 `/admin`、`/api`、`/auth`、`/me`。
13. Session 有效 30 天滑動；後台操作無額外二次驗證。
14. 階段一不做：Email 通知、站內通知、名單批次匯入（逐筆新增）、使用者自助改名。
15. 備份用 `age` 加密＋`rclone` 上傳；站主端保管 age 私鑰（ADR 0026「加密金鑰由站主保管」）。

### 11.2 真正需要站主決定
1. **Google 登入設定**：需要站主在 Google Cloud 建立 OAuth 用戶端（網站類型），登記 `BASE_URL/auth/callback`。Funnel 網址（`*.ts.net`）是否可登記為授權網域，需站主實測；若 Google 拒絕，則需改用自有網域（影響 M4 時程）。
2. **備份失敗通知方式**（ADR 0026 只說「通知站主」）：Email（需 SMTP 帳號）、或只寫本機日誌與雲端硬碟資料夾內的狀態檔？預設假設：階段一寫日誌與狀態檔，Email 待站主提供 SMTP。**M7 已依預設實作**：`status.json`＋`backup.log`、狀態檔同步到雲端資料夾、`backup` 容器 healthcheck 轉 unhealthy；站主提供 SMTP 後再加 Email。
3. **站主電腦的作業系統**（Windows＋Docker Desktop／macOS／Linux）：影響開機自動啟動與排程備份的寫法（M7）。**M7 採 Windows＋Docker Desktop 為主**（Linux／macOS 並列）；備份排程做在 `backup` 容器內，不依賴作業系統排程器。
4. **心經頁**：第一階段是否維持原樣由伺服器提供 `/heartsutra/`（假設是），轉入統一資料格式留到日後。
5. **月光藏授權告知信**（`docs/PLAN.md` 第 4 項）是否已寄出：不阻擋開發，但公開 Funnel 網址前建議先寄。
6. **同學名單的初始來源**：站主給 email 清單由站主於後台逐筆輸入，或提供 CSV 讓匯入程式一次建立？（假設逐筆輸入。）
