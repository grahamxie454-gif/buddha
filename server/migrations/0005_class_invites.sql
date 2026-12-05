-- 0005_class_invites：班級邀請連結（ADR 0051）。成員連結 7 天內不限人數；班長連結單次使用。
-- 權杖以明文保存，讓班長／站主之後仍能在後台看到並複製連結（只存在登入後的後台；備份有加密）。

CREATE TABLE class_invites (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  class_id   bigint NOT NULL REFERENCES classes ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('member','leader')),
  token      text NOT NULL UNIQUE CHECK (length(token) >= 32),
  created_by bigint REFERENCES users ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  use_count  int NOT NULL DEFAULT 0,
  used_at    timestamptz,                      -- 最近一次使用；班長連結用過即失效
  used_by    bigint REFERENCES users ON DELETE SET NULL
);
CREATE INDEX class_invites_class ON class_invites (class_id, created_at DESC);
