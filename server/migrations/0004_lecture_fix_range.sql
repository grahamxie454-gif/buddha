-- 0004_lecture_fix_range：講記修正可以指定「起段到迄段」（ADR 0050）。只增不改；已套用後不可修改。

-- 沒有 to_*：只指定起段，對到它所屬的整個單位；有 to_*：對到起段到迄段（含）整段，可跨面。
ALTER TABLE lecture_overrides
  ADD COLUMN to_item_title text,
  ADD COLUMN to_block      int CHECK (to_block >= 0),
  ADD CONSTRAINT lecture_overrides_to_both CHECK ((to_item_title IS NULL) = (to_block IS NULL));
