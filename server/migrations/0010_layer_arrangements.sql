-- 0010_layer_arrangements：站主在後台調整「講次歸哪一段、段內順序」（ADR 0063）。只增不改；已套用後不可修改。

-- 每筆是「某段的某個講記類層」的完整講次清單（依顯示順序）。有這筆就以它為準，沒有就用匯入的原始歸段。
-- 講次以來源作品代號與卷號辨識（來源檔重新產生後仍穩定）。重新匯入會套用這些清單。
CREATE TABLE layer_arrangements (
  scripture_id bigint      NOT NULL REFERENCES scriptures ON DELETE CASCADE,
  seg_id       text        NOT NULL,
  layer_code   text        NOT NULL,
  items        jsonb       NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  updated_by   bigint      REFERENCES users ON DELETE SET NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scripture_id, seg_id, layer_code)
);

-- 最近一次調整的時間；比 imported_at 新，代表有調整還沒套用（重新匯入）。
ALTER TABLE scriptures ADD COLUMN placement_dirty_at timestamptz;
