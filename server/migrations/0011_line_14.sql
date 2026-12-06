-- ADR 0064：原書有 5 頁（P.175、230、285、290 等標題較多的頁）排了 14 行，行數上限由 13 放寬為 14。
ALTER TABLE segment_sentences DROP CONSTRAINT segment_sentences_line_check;
ALTER TABLE segment_sentences ADD CONSTRAINT segment_sentences_line_check CHECK (line BETWEEN 1 AND 14);
