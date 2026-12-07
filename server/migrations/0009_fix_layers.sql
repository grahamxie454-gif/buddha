-- 0009_fix_layers：對應修正與回報延伸到廣海明月、止觀初探（ADR 0061）。只增不改；已套用後不可修改。

-- 既有資料都是日常講記（jiangji）；之後每一筆多記錄是哪一層。
ALTER TABLE lecture_overrides ADD COLUMN layer text NOT NULL DEFAULT 'jiangji';
ALTER TABLE lecture_overrides DROP CONSTRAINT lecture_overrides_pkey;
ALTER TABLE lecture_overrides ADD PRIMARY KEY (segment_id, layer, n);

ALTER TABLE lecture_reports ADD COLUMN layer text NOT NULL DEFAULT 'jiangji';
DROP INDEX lecture_reports_open_once;
CREATE UNIQUE INDEX lecture_reports_open_once
  ON lecture_reports (reporter_id, segment_id, layer, n) WHERE status = 'open';
