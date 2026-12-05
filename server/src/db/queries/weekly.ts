import type pg from 'pg';
import type { WeeklyPoint, WeeklyRange } from '../../services/weekly.js';

type Db = Pick<pg.Pool, 'query'>;

interface Row {
  code: string;
  title: string;
  s_seg: string;
  s_title: string;
  s_seq: number;
  start_n: number | null;
  s_p: number | null;
  s_l: number | null;
  s_a: boolean | null;
  s_r: boolean | null;
  s_x: string | null;
  e_seg: string | null;
  e_title: string | null;
  e_seq: number | null;
  end_n: number | null;
  e_p: number | null;
  e_l: number | null;
  e_a: boolean | null;
  e_r: boolean | null;
  e_x: string | null;
  covered: string[] | null;
  set_by_name: string | null;
  set_on: string;
}

const SELECT = `
  SELECT s.code, s.title,
         gs.seg_id AS s_seg, gs.title AS s_title, gs.seq AS s_seq, w.start_n,
         ss.page AS s_p, ss.line AS s_l, ss.approx AS s_a, ss.by_range AS s_r, ss.excerpt AS s_x,
         ge.seg_id AS e_seg, ge.title AS e_title, ge.seq AS e_seq, w.end_n,
         se.page AS e_p, se.line AS e_l, se.approx AS e_a, se.by_range AS e_r, se.excerpt AS e_x,
         (SELECT array_agg(g.seg_id ORDER BY g.seq) FROM segments g
           WHERE g.scripture_id = w.scripture_id
             AND g.seq BETWEEN gs.seq AND COALESCE(ge.seq, gs.seq)) AS covered,
         u.display_name AS set_by_name, to_char(w.set_on, 'YYYY-MM-DD') AS set_on
    FROM weekly_study w
    JOIN scriptures s ON s.id = w.scripture_id
    JOIN segments gs ON gs.id = w.segment_id
    LEFT JOIN segment_sentences ss ON ss.segment_id = w.segment_id AND ss.n = w.start_n
    LEFT JOIN segments ge ON ge.id = w.end_segment_id
    LEFT JOIN segment_sentences se ON se.segment_id = w.end_segment_id AND se.n = w.end_n
    LEFT JOIN users u ON u.id = w.set_by`;

function toRange(r: Row): WeeklyRange {
  const start: WeeklyPoint = {
    segId: r.s_seg,
    segTitle: r.s_title,
    seq: r.s_seq,
    n: r.start_n,
    page: r.s_p,
    line: r.s_l,
    approx: r.s_a,
    byRange: r.s_r,
    excerpt: r.s_x,
  };
  const end: WeeklyPoint | null =
    r.e_seg !== null && r.end_n !== null
      ? {
          segId: r.e_seg,
          segTitle: r.e_title ?? '',
          seq: r.e_seq ?? 0,
          n: r.end_n,
          page: r.e_p,
          line: r.e_l,
          approx: r.e_a,
          byRange: r.e_r,
          excerpt: r.e_x,
        }
      : null;
  return {
    scriptureCode: r.code,
    scriptureTitle: r.title,
    start,
    end,
    covered: r.covered ?? [r.s_seg],
    setByName: r.set_by_name,
    setOn: r.set_on,
  };
}

/** 該班在某經典的本週研討範圍；沒有則 null。一次查詢（含涵蓋的段）。 */
export async function getWeeklyOfClass(
  db: Db,
  classId: number,
  scriptureId: number,
): Promise<WeeklyRange | null> {
  const { rows } = await db.query<Row>(`${SELECT} WHERE w.class_id = $1 AND w.scripture_id = $2`, [
    classId,
    scriptureId,
  ]);
  return rows[0] ? toRange(rows[0]) : null;
}

/** 該班所有經典的本週研討範圍（入口頁、後台）。 */
export async function listWeeklyOfClass(db: Db, classId: number): Promise<WeeklyRange[]> {
  const { rows } = await db.query<Row>(
    `${SELECT} WHERE w.class_id = $1 ORDER BY s.sort_order, s.id`,
    [classId],
  );
  return rows.map(toRange);
}

export interface SentenceRow {
  segmentId: number;
  segId: string;
  segTitle: string;
  seq: number;
  n: number;
  page: number;
  line: number;
  approx: boolean;
  byRange: boolean;
  excerpt: string;
}

const SENT = `SELECT g.id AS segment_id, g.seg_id, g.title AS seg_title, g.seq, ss.n, ss.page, ss.line, ss.approx, ss.by_range, ss.excerpt
                FROM segment_sentences ss JOIN segments g ON g.id = ss.segment_id`;
const toSent = (r: {
  segment_id: string;
  seg_id: string;
  seg_title: string;
  seq: number;
  n: number;
  page: number;
  line: number;
  approx: boolean;
  by_range: boolean;
  excerpt: string;
}): SentenceRow => ({
  segmentId: Number(r.segment_id),
  segId: r.seg_id,
  segTitle: r.seg_title,
  seq: r.seq,
  n: r.n,
  page: r.page,
  line: r.line,
  approx: r.approx,
  byRange: r.by_range,
  excerpt: r.excerpt,
});

/** 某段的第 n 句（客戶端只傳句序號，頁行一律由資料庫決定）。 */
export async function findSentence(
  db: Db,
  scriptureId: number,
  segId: string,
  n: number,
): Promise<SentenceRow | null> {
  const { rows } = await db.query(
    `${SENT} WHERE g.scripture_id = $1 AND g.seg_id = $2 AND ss.n = $3`,
    [scriptureId, segId, n],
  );
  return rows[0] ? toSent(rows[0]) : null;
}

export type ResolvedLine =
  { found: SentenceRow } | { missing: 'page' } | { missing: 'before-first'; first: SentenceRow };

/**
 * 把「第 page 頁第 line 行」解析成句：
 * - 起點：碰到這一行的第一句（下一句若起在這一行，估算值算前一句碰到，講記定點則不算）；
 * - 終點：句首在這一行或之前的最後一句。
 * 解析不到時回報原因：該頁沒有任何句子（page）；或輸入的行在該頁第一句之前、又沒有更早的句子可當終點（before-first）。
 */
export async function resolveLine(
  db: Db,
  scriptureId: number,
  page: number,
  line: number,
  which: 'start' | 'end',
): Promise<ResolvedLine> {
  // 取該頁及其前後各一頁的句子（句子可跨行、跨頁），依閱讀順序排好後在記憶體中比對
  const { rows } = await db.query(
    `${SENT} WHERE g.scripture_id = $1 AND ss.page BETWEEN $2 AND $3 ORDER BY g.seq, ss.n`,
    [scriptureId, page - 1, page + 1],
  );
  const list = rows.map(toSent);
  const key = (s: { page: number; line: number }) => s.page * 100 + s.line;
  const target = page * 100 + line;
  const first = list.find((s) => s.page === page);
  if (!first) return { missing: 'page' };
  if (which === 'end') {
    let hit: SentenceRow | null = null;
    for (const s of list) if (key(s) <= target) hit = s;
    return hit ? { found: hit } : { missing: 'before-first', first };
  }
  // 起點：第一個「碰到這一行」的句子。下一句若起在這一行：估算值多半起在行中，前一句的句尾還佔著這一行的開頭；
  // 講記定點（approx＝false）的句首就是該行的行首，前一句不碰這一行。
  for (const [i, s] of list.entries()) {
    const next = list[i + 1];
    const nextKey = next ? key(next) : Number.POSITIVE_INFINITY;
    if (nextKey > target || (nextKey === target && next?.approx === true)) return { found: s };
  }
  return { missing: 'before-first', first };
}
