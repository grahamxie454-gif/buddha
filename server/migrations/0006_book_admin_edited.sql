-- 0006_book_admin_edited：站主在後台改過經典／層的名稱或排序後，之後重新匯入不再覆蓋它們（ADR 0052）。
ALTER TABLE scriptures ADD COLUMN admin_edited boolean NOT NULL DEFAULT false;
ALTER TABLE layers     ADD COLUMN admin_edited boolean NOT NULL DEFAULT false;
