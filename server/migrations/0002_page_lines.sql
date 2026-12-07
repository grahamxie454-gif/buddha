-- 0002_page_lines：原文每句的書本頁行，與本週研討的「範圍」（ADR 0045）。只增不改，可直接套用在已有資料的資料庫。
-- 已套用後不可修改（checksum 不符會使啟動失敗）。

-- 原文每一句的頁行：匯入時依原文頁碼標記與講記的「廣論段落」估算（approx＝估算值，非講記定點）。
-- 句序號 n 與原文 HTML 的 data-n 相同（每段內從 1 起算）；匯入時整段覆蓋。
CREATE TABLE segment_sentences (
  segment_id bigint  NOT NULL REFERENCES segments ON DELETE CASCADE,
  n          int     NOT NULL CHECK (n >= 1),
  page       int     NOT NULL CHECK (page >= 1),
  line       int     NOT NULL CHECK (line BETWEEN 1 AND 13),
  approx     boolean NOT NULL DEFAULT true,
  -- 頁碼取自「段起訖頁內插」（止觀；沒有文中頁碼標記可依）：只能當約略位置，可能差數行
  by_range   boolean NOT NULL DEFAULT false,
  excerpt    text    NOT NULL,                       -- 句首約 40 字，後台顯示「解析到哪一句」
  CONSTRAINT segment_sentences_range_is_approx CHECK (approx OR NOT by_range),
  PRIMARY KEY (segment_id, n)
);
CREATE INDEX segment_sentences_page ON segment_sentences (page);

-- 本週研討改成範圍：segment_id 沿用為「起點所在的段」。
--   start_n 為空＝舊式資料（只指定一段，視為整段）；
--   end_* 為空＝尚未設定終點。
-- 起點、終點所在的段必須屬於同一部經典（weekly_study.scripture_id）：以 (scripture_id, id) 的複合外鍵由資料庫保證。
-- end_segment_id 為空時不檢查（MATCH SIMPLE）。
ALTER TABLE segments
  ADD CONSTRAINT segments_scripture_id_id UNIQUE (scripture_id, id);

ALTER TABLE weekly_study
  ADD COLUMN start_n         int CHECK (start_n >= 1),
  ADD COLUMN end_segment_id  bigint REFERENCES segments ON DELETE RESTRICT,
  ADD COLUMN end_n           int CHECK (end_n >= 1),
  ADD CONSTRAINT weekly_start_same_scripture
    FOREIGN KEY (scripture_id, segment_id) REFERENCES segments (scripture_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT weekly_end_same_scripture
    FOREIGN KEY (scripture_id, end_segment_id) REFERENCES segments (scripture_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT weekly_end_pair
    CHECK ((end_segment_id IS NULL) = (end_n IS NULL)),
  ADD CONSTRAINT weekly_end_needs_start
    CHECK (end_segment_id IS NULL OR start_n IS NOT NULL),
  -- 同一段內終點不得在起點之前；跨段的先後（依 segments.seq）由應用層檢查並寫入稽核
  ADD CONSTRAINT weekly_same_segment_order
    CHECK (end_segment_id IS NULL OR end_segment_id <> segment_id OR end_n >= start_n);
CREATE INDEX weekly_study_end_segment ON weekly_study (end_segment_id) WHERE end_segment_id IS NOT NULL;
