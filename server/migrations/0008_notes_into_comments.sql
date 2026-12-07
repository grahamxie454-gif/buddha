-- 0008_notes_into_comments：個人筆記併入留言（ADR 0054）。
-- 留言多一種「整段」位置（n 為 NULL，不綁句）；字數上限放寬到 20,000；
-- 舊筆記全部複製成「整段、私人」的留言（內容與時間照舊）。notes 資料表原樣保留不刪，
-- 只把對段、經典的外鍵改成 CASCADE（舊表只是備份，不再擋住匯入刪段；留言的 RESTRICT 才是保護）。

ALTER TABLE comments ALTER COLUMN n DROP NOT NULL;

DO $$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'comments'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%length(body)%'
  LOOP
    EXECUTE format('ALTER TABLE comments DROP CONSTRAINT %I', c);
  END LOOP;
END $$;

ALTER TABLE comments ADD CONSTRAINT comments_body_len
  CHECK (deleted_at IS NOT NULL OR length(body) BETWEEN 1 AND 20000);

INSERT INTO comments (scripture_id, segment_id, n, excerpt, user_id, visibility, class_id, body,
                      created_at, updated_at)
SELECT scripture_id, segment_id, NULL, '', user_id, 'private', NULL, body, created_at, updated_at
  FROM notes
 ORDER BY id;

ALTER TABLE notes DROP CONSTRAINT notes_segment_id_fkey,
  ADD CONSTRAINT notes_segment_id_fkey FOREIGN KEY (segment_id) REFERENCES segments ON DELETE CASCADE;
ALTER TABLE notes DROP CONSTRAINT notes_scripture_id_fkey,
  ADD CONSTRAINT notes_scripture_id_fkey FOREIGN KEY (scripture_id) REFERENCES scriptures ON DELETE CASCADE;
