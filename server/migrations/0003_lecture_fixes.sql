-- 0003_lecture_fixes：講記對應的人工修正與回報（ADR 0047）。只增不改；已套用後不可修改。

-- 站主／班長指定「這一句對到講記哪一講的哪一段」；優先於匯入時自動算出的對應，重新匯入也保留。
-- 以講次標題（如 '014B'）而不是順序記錄講次；excerpt 是修正當時該句句首，句子之後變了就不套用。
CREATE TABLE lecture_overrides (
  segment_id bigint      NOT NULL REFERENCES segments ON DELETE CASCADE,
  n          int         NOT NULL CHECK (n >= 1),
  item_title text        NOT NULL,
  block      int         NOT NULL CHECK (block >= 0),
  excerpt    text        NOT NULL,
  set_by     bigint      REFERENCES users ON DELETE SET NULL,
  set_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (segment_id, n)
);

-- 一般同學按「這句對錯了」的回報；送給回報者目前班級的班長，沒有班級的由站主處理。
CREATE TABLE lecture_reports (
  id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  segment_id  bigint      NOT NULL REFERENCES segments ON DELETE CASCADE,
  n           int         NOT NULL CHECK (n >= 1),
  excerpt     text        NOT NULL,
  reporter_id bigint      REFERENCES users ON DELETE SET NULL,
  class_id    bigint      REFERENCES classes ON DELETE SET NULL,
  note        text,
  status      text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  handled_by  bigint      REFERENCES users ON DELETE SET NULL,
  handled_at  timestamptz
);
-- 同一個人對同一句，未處理的回報只留一則
CREATE UNIQUE INDEX lecture_reports_open_once
  ON lecture_reports (reporter_id, segment_id, n) WHERE status = 'open';
CREATE INDEX lecture_reports_open_class ON lecture_reports (class_id) WHERE status = 'open';
