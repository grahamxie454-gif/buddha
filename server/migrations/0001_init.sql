-- 0001_init：第一階段全部資料表（docs/ARCHITECTURE.md §4）。只增不改；已套用後修改會使啟動失敗（checksum 不符）。
-- schema_migrations 由遷移執行器（src/db/migrate.ts）自行建立，不在此檔。
-- 階段二的表（sentences、threads…）另立遷移檔，不在此。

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

CREATE TABLE sections (                        -- 篇章（道前基礎、止觀）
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

CREATE TABLE weekly_study (                    -- 本週研討段（ADR 0038）；每班每經典一列
  class_id     bigint NOT NULL REFERENCES classes ON DELETE CASCADE,
  scripture_id bigint NOT NULL REFERENCES scriptures ON DELETE CASCADE,
  segment_id   bigint NOT NULL REFERENCES segments ON DELETE RESTRICT,
  set_by       bigint NOT NULL REFERENCES users,
  set_on       date NOT NULL DEFAULT current_date,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (class_id, scripture_id)         -- 歷史靠 audit_log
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
