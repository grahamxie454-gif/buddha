-- 0007_comments：原文逐句留言（ADR 0053）。留言掛在某段的某一句（segment_sentences.n）；
-- 回覆只有一層，沿用原留言的可見範圍；私人留言沒有回覆。

CREATE TABLE comments (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scripture_id  bigint NOT NULL REFERENCES scriptures ON DELETE RESTRICT,
  segment_id    bigint NOT NULL REFERENCES segments ON DELETE RESTRICT,
  n             int NOT NULL CHECK (n >= 1),         -- 原文句序號；重新匯入若句序變動，以 excerpt 辨認
  excerpt       text NOT NULL,                       -- 發表時該句的句首
  parent_id     bigint REFERENCES comments ON DELETE CASCADE,
  user_id       bigint NOT NULL REFERENCES users ON DELETE CASCADE,
  visibility    text NOT NULL CHECK (visibility IN ('private','class','public')),
  class_id      bigint REFERENCES classes ON DELETE CASCADE,   -- 同班級留言所屬的班
  body          text NOT NULL DEFAULT '',
  deleted_at    timestamptz,                         -- 有回覆的留言被作者刪除：保留位置、清空內容
  hidden_at     timestamptz,
  hidden_by     bigint REFERENCES users ON DELETE SET NULL,
  hidden_reason text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((visibility = 'class') = (class_id IS NOT NULL)),
  CHECK (parent_id IS NULL OR visibility <> 'private'),
  CHECK (deleted_at IS NOT NULL OR length(body) BETWEEN 1 AND 5000),
  CHECK ((hidden_at IS NULL) = (hidden_reason IS NULL))
);
CREATE INDEX comments_segment ON comments (segment_id, n, created_at);
CREATE INDEX comments_parent ON comments (parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX comments_user ON comments (user_id);
