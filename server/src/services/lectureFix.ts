import type pg from 'pg';
import { withTx, type TxClient } from '../db/tx.js';
import { writeAudit } from './audit.js';
import { unitStartBlock } from '../importer/alignLecture.js';
import { HEADING_N_START, loadLectureAnchors, type LectureAnchor } from './lectureHeadings.js';

/**
 * 講記對應的人工修正與回報（ADR 0047）。
 * 修正：站主或班長指定「第 a～b 句對到某一講的某一段」，全站生效，重新匯入也保留。
 * 回報：一般登入者按「這句對錯了」，送給自己班的班長（沒有班級則由站主處理）。
 * 修正與還原都在同一交易內寫 audit_log（含前後值）。
 */

type Pool = Pick<pg.Pool, 'connect' | 'query'>;

export interface FixActor {
  id: number;
  label: string;
}

export type FixResult<T = object> =
  ({ ok: true; message: string } & T) | { ok: false; status: 400 | 404 | 409; message: string };

class FixError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

const MAX_RANGE = 200;
/** 可以修正的對照層與它在原文句子上的屬性（ADR 0055、0061） */
export const FIX_LAYERS = { jiangji: 'j', ghmy: 'g', zhenru: 'z', fengshan: 'f' } as const;
export type FixLayer = keyof typeof FIX_LAYERS;
const parseLayer = (v: unknown): FixLayer => {
  if (v === undefined || v === null || v === '') return 'jiangji';
  if (typeof v === 'string' && Object.hasOwn(FIX_LAYERS, v)) return v as FixLayer;
  throw new FixError(400, '不支援這一層的對應修正。');
};

const toInt = (v: unknown): number | null => {
  const n = typeof v === 'string' && /^\d{1,9}$/.test(v) ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : null;
};
const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

async function run<T>(
  pool: Pool,
  fn: (db: TxClient) => Promise<FixResult<T>>,
): Promise<FixResult<T>> {
  try {
    return await withTx(pool, async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(7203002)');
      return fn(db);
    });
  } catch (err) {
    if (err instanceof FixError) return { ok: false, status: err.status, message: err.message };
    throw err;
  }
}

async function findSegment(
  db: Pick<pg.PoolClient, 'query'>,
  scripture: string,
  segId: string,
): Promise<number> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT g.id FROM segments g JOIN scriptures s ON s.id = g.scripture_id
      WHERE s.code = $1 AND g.seg_id = $2`,
    [scripture, segId],
  );
  if (!rows[0]) throw new FixError(404, '找不到這一段，請重新整理頁面後再試。');
  return Number(rows[0].id);
}

function parseRange(from: unknown, to: unknown): [number, number] {
  const a = toInt(from);
  const b = toInt(to);
  if (a === null || b === null || a < 1 || b < 1) {
    throw new FixError(400, '請指定要修正的起訖句（起句不可在迄句之後）。');
  }
  if (a < HEADING_N_START && b < HEADING_N_START) {
    if (b < a) throw new FixError(400, '請指定要修正的起訖句（起句不可在迄句之後）。');
    if (b - a + 1 > MAX_RANGE) throw new FixError(400, `一次最多修正 ${MAX_RANGE} 句。`);
  }
  return [a, b];
}

async function fixSentences(db: Pick<pg.Pool, 'query'>, segmentId: number, a: number, b: number) {
  const { rows } = await db.query<LectureAnchor>(
    'SELECT n, excerpt FROM segment_sentences WHERE segment_id = $1 ORDER BY n',
    [segmentId],
  );
  const { anchors } = await loadLectureAnchors(db, segmentId);
  const excerpts = new Map(rows.map((s) => [s.n, s.excerpt]));
  const ordered =
    anchors.length > 0
      ? anchors
          .filter((s) => s.n >= HEADING_N_START || excerpts.has(s.n))
          .map((s) => ({ n: s.n, excerpt: excerpts.get(s.n) ?? s.excerpt }))
      : rows;
  const start = ordered.findIndex((s) => s.n === a);
  const end = ordered.findIndex((s) => s.n === b);
  if (start < 0 || end < 0) throw new FixError(400, '找不到指定的句子，請重新整理頁面後再試。');
  if (end < start) throw new FixError(400, '請指定要修正的起訖句（起句不可在迄句之後）。');
  const selected = ordered.slice(start, end + 1);
  if (selected.length > MAX_RANGE) throw new FixError(400, `一次最多修正 ${MAX_RANGE} 句。`);
  return selected;
}

export interface FixInput {
  /** 對照層（預設日常講記） */
  layer?: unknown;
  scripture: unknown;
  segment: unknown;
  from: unknown;
  to: unknown;
  /** 講記項目的順序（segment_layer_content.ord） */
  item: unknown;
  block: unknown;
  /** 迄段（選填）：有的話對到「起段到迄段」整段，可跨面（ADR 0050） */
  toItem?: unknown;
  toBlock?: unknown;
}

/** 把第 from～to 句指到某一講的某一段（有文字的區塊）。 */
export function setLectureOverride(pool: Pool, actor: FixActor, input: FixInput) {
  return run(pool, async (db) => {
    const layerCode = parseLayer(input.layer);
    const code = clean(input.scripture);
    const segId = clean(input.segment);
    const item = toInt(input.item);
    const block = toInt(input.block);
    if (!code || !segId || item === null || block === null) {
      throw new FixError(400, '請指定經典、段、講次與段落。');
    }
    const [a, b] = parseRange(input.from, input.to);
    const segmentId = await findSegment(db, code, segId);

    const sents = await fixSentences(db, segmentId, a, b);
    const numbers = sents.map((s) => s.n);

    const lookup = async (ord: number) => {
      const it = await db.query<{ title: string | null; blocks: unknown }>(
        `SELECT c.title, c.meta->'blocks' AS blocks
           FROM segment_layer_content c JOIN layers l ON l.id = c.layer_id
          WHERE c.segment_id = $1 AND l.code = $2 AND c.ord = $3`,
        [segmentId, layerCode, ord],
      );
      const r = it.rows[0];
      const bs = Array.isArray(r?.blocks)
        ? (r.blocks as [number, number | null, number, number?][])
        : [];
      return { title: r?.title ?? null, blocks: bs };
    };
    const row = await lookup(item);
    if (!row.title || !row.blocks[block] || row.blocks[block]![2] !== 1) {
      throw new FixError(400, '這一講沒有這個段落，請重新整理頁面後再試。');
    }
    // 迄段（選填）
    let to: { title: string; block: number } | null = null;
    const toItem = input.toItem === undefined || input.toItem === null ? null : toInt(input.toItem);
    const toBlock =
      input.toBlock === undefined || input.toBlock === null ? null : toInt(input.toBlock);
    if (toItem !== null || toBlock !== null) {
      if (toItem === null || toBlock === null)
        throw new FixError(400, '迄段的講次與段落要一起指定。');
      if (toItem !== item || toBlock !== block) {
        if (toItem < item || (toItem === item && toBlock < block)) {
          throw new FixError(400, '迄段不可在起段之前，請重新選擇。');
        }
        const end = toItem === item ? row : await lookup(toItem);
        if (!end.title || !end.blocks[toBlock] || end.blocks[toBlock]![2] !== 1) {
          throw new FixError(400, '迄段沒有這個段落，請重新整理頁面後再試。');
        }
        to = { title: end.title, block: toBlock };
      }
    }

    const before = await db.query<{
      n: number;
      item_title: string;
      block: number;
      to_item_title: string | null;
      to_block: number | null;
    }>(
      `SELECT n, item_title, block, to_item_title, to_block FROM lecture_overrides WHERE segment_id = $1 AND layer = $3 AND n = ANY($2::int[]) ORDER BY n`,
      [segmentId, numbers, layerCode],
    );
    await db.query(
      `INSERT INTO lecture_overrides
         (segment_id, layer, n, item_title, block, to_item_title, to_block, excerpt, set_by)
       SELECT $1, $9, d.n, $4, $5, $7, $8, d.excerpt, $6 FROM unnest($2::int[], $3::text[]) AS d(n, excerpt)
       ON CONFLICT (segment_id, layer, n) DO UPDATE
         SET item_title = EXCLUDED.item_title, block = EXCLUDED.block,
             to_item_title = EXCLUDED.to_item_title, to_block = EXCLUDED.to_block,
             excerpt = EXCLUDED.excerpt, set_by = EXCLUDED.set_by, set_at = now()`,
      [
        segmentId,
        numbers,
        sents.map((s) => s.excerpt),
        row.title,
        block,
        actor.id,
        to?.title ?? null,
        to?.block ?? null,
        layerCode,
      ],
    );
    // 這些句子的回報視為已處理
    await db.query(
      `UPDATE lecture_reports SET status = 'done', handled_by = $2, handled_at = now()
        WHERE segment_id = $1 AND layer = $4 AND n = ANY($3::int[]) AND status = 'open'`,
      [segmentId, actor.id, numbers, layerCode],
    );
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: 'lecture.fix',
      targetType: 'segment',
      targetId: segId,
      detail: {
        scripture: code,
        ...(layerCode === 'jiangji' ? {} : { layer: layerCode }),
        from: a,
        to: b,
        after: { item: row.title, block, ...(to ? { toItem: to.title, toBlock: to.block } : {}) },
        before: before.rows.map((r) => ({
          n: r.n,
          item: r.item_title,
          block: r.block,
          ...(r.to_item_title ? { toItem: r.to_item_title, toBlock: r.to_block } : {}),
        })),
      },
    });
    return {
      ok: true as const,
      message:
        a >= HEADING_N_START || b >= HEADING_N_START
          ? `已修正所選的 ${sents.length} 個科判或原文句子。`
          : a === b
            ? `已修正第 ${a} 句。`
            : `已修正第 ${a}～${b} 句。`,
    };
  });
}

/** 還原第 from～to 句為自動對應（刪除人工修正）。 */
export function clearLectureOverride(
  pool: Pool,
  actor: FixActor,
  input: { layer?: unknown; scripture: unknown; segment: unknown; from: unknown; to: unknown },
) {
  return run(pool, async (db) => {
    const layerCode = parseLayer(input.layer);
    const code = clean(input.scripture);
    const segId = clean(input.segment);
    if (!code || !segId) throw new FixError(400, '請指定經典與段。');
    const [a, b] = parseRange(input.from, input.to);
    const segmentId = await findSegment(db, code, segId);
    const sents = await fixSentences(db, segmentId, a, b);
    const del = await db.query<{
      n: number;
      item_title: string;
      block: number;
      to_item_title: string | null;
      to_block: number | null;
    }>(
      `DELETE FROM lecture_overrides WHERE segment_id = $1 AND layer = $3 AND n = ANY($2::int[])
       RETURNING n, item_title, block, to_item_title, to_block`,
      [segmentId, sents.map((s) => s.n), layerCode],
    );
    if (del.rows.length === 0) {
      return { ok: true as const, message: '這些句子沒有人工修正，維持自動對應。' };
    }
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: 'lecture.unfix',
      targetType: 'segment',
      targetId: segId,
      detail: {
        scripture: code,
        ...(layerCode === 'jiangji' ? {} : { layer: layerCode }),
        from: a,
        to: b,
        before: del.rows.map((r) => ({
          n: r.n,
          item: r.item_title,
          block: r.block,
          ...(r.to_item_title ? { toItem: r.to_item_title, toBlock: r.to_block } : {}),
        })),
      },
    });
    return { ok: true as const, message: `已還原 ${del.rows.length} 句為自動對應。` };
  });
}

export interface OverrideRow {
  n: number;
  ord: number;
  block: number;
  /** 指定了起迄段時的迄段（ADR 0050） */
  toOrd?: number;
  toBlock?: number;
}

/** 某段目前有效的人工修正：講次標題找得到、區塊存在、句子沒變（excerpt 相同）者才算。 */
export async function loadOverrides(
  db: Pick<pg.Pool, 'query'>,
  segmentId: number,
  layer: FixLayer = 'jiangji',
  anchors?: LectureAnchor[],
): Promise<OverrideRow[]> {
  const { rows } = await db.query<{
    n: number;
    excerpt: string;
    ord: number;
    block: number;
    blocks: unknown;
    to_ord: number | null;
    to_block: number | null;
    to_title: string | null;
    to_blocks: unknown;
  }>(
    `SELECT o.n, o.excerpt, c.ord, o.block, c.meta->'blocks' AS blocks,
            c2.ord AS to_ord, o.to_block, o.to_item_title AS to_title, c2.meta->'blocks' AS to_blocks
       FROM lecture_overrides o
       LEFT JOIN segment_sentences s ON s.segment_id = o.segment_id AND s.n = o.n AND s.excerpt = o.excerpt
       JOIN layers l ON l.code = $2
       JOIN segment_layer_content c
         ON c.segment_id = o.segment_id AND c.layer_id = l.id AND c.title = o.item_title
       LEFT JOIN segment_layer_content c2
         ON c2.segment_id = o.segment_id AND c2.layer_id = l.id AND c2.title = o.to_item_title
      WHERE o.segment_id = $1 AND o.layer = $2 AND (s.n IS NOT NULL OR o.n >= $3)
      ORDER BY o.n`,
    [segmentId, layer, HEADING_N_START],
  );
  const headingExcerpts = new Map(
    (
      anchors ??
      (rows.some((r) => r.n >= HEADING_N_START)
        ? (await loadLectureAnchors(db, segmentId)).anchors
        : [])
    )
      .filter((s) => s.n >= HEADING_N_START)
      .map((s) => [s.n, s.excerpt]),
  );
  const out: OverrideRow[] = [];
  for (const r of rows) {
    if (r.n >= HEADING_N_START && headingExcerpts.get(r.n) !== r.excerpt) continue;
    if (!Array.isArray(r.blocks) || (r.blocks as unknown[])[r.block] === undefined) continue;
    if (r.to_title !== null) {
      // 迄段的講次或區塊不見了：這筆修正失效
      if (
        r.to_ord === null ||
        r.to_block === null ||
        !Array.isArray(r.to_blocks) ||
        (r.to_blocks as unknown[])[r.to_block] === undefined
      ) {
        continue;
      }
      out.push({ n: r.n, ord: r.ord, block: r.block, toOrd: r.to_ord, toBlock: r.to_block });
      continue;
    }
    // 只指定起段：改成所屬「單位」的起點區塊，同一單位的句子才會一起標亮（ADR 0049）
    const bs = (r.blocks as [number, number | null, number, number?][]).map((b) => ({
      hasText: b[2] === 1,
      hasQuote: (b[3] ?? 0) > 0,
      pureQuote: b[3] === 2,
    }));
    out.push({ n: r.n, ord: r.ord, block: unitStartBlock(bs, r.block) });
  }
  return out;
}

/** 在原文 HTML 套用人工修正：改寫（或補上）該句 .sn 的 data-j，data-ja 設為 2（人工修正）。起迄段寫成「講次.區塊~講次.區塊」。 */
export function applyLectureOverrides(
  html: string,
  overrides: ReadonlyArray<OverrideRow>,
  layer: FixLayer = 'jiangji',
): string {
  const attr = FIX_LAYERS[layer];
  if (overrides.length === 0) return html;
  const byN = new Map(overrides.map((o) => [o.n, o]));
  // 整個開頭標籤一起處理：data-j／data-ja 不一定緊接在 data-n 後面（ADR 0055 之後前面還有 data-g／data-z）
  return html.replace(/<span class="sn" data-n="(\d+)"([^>]*)>/g, (m, n: string, rest: string) => {
    const o = byN.get(Number(n));
    if (!o) return m;
    const ref =
      o.toOrd !== undefined && o.toBlock !== undefined
        ? `${o.ord}.${o.block}~${o.toOrd}.${o.toBlock}`
        : `${o.ord}.${o.block}`;
    const others = rest.replace(new RegExp(` data-${attr}a?="[^"]*"`, 'g'), '');
    return `<span class="sn" data-n="${n}" data-${attr}="${ref}" data-${attr}a="2"${others}>`;
  });
}

// ---------- 回報 ----------

export interface ReportInput {
  layer?: unknown;
  scripture: unknown;
  segment: unknown;
  n: unknown;
  note?: unknown;
}

export function reportLecture(
  pool: Pool,
  reporter: FixActor & { classId: number | null },
  input: ReportInput,
) {
  return run(pool, async (db) => {
    const layerCode = parseLayer(input.layer);
    const code = clean(input.scripture);
    const segId = clean(input.segment);
    const n = toInt(input.n);
    if (!code || !segId || n === null || n < 1) throw new FixError(400, '請先點選一句原文。');
    const note = clean(input.note).slice(0, 500) || null;
    const segmentId = await findSegment(db, code, segId);
    const [sentence] = await fixSentences(db, segmentId, n, n);
    const ins = await db.query(
      `INSERT INTO lecture_reports (segment_id, layer, n, excerpt, reporter_id, class_id, note)
       VALUES ($1, $7, $2, $3, $4, $5, $6)
       ON CONFLICT (reporter_id, segment_id, layer, n) WHERE status = 'open' DO NOTHING`,
      [segmentId, n, sentence!.excerpt, reporter.id, reporter.classId, note, layerCode],
    );
    return {
      ok: true as const,
      message:
        ins.rowCount === 0
          ? '你已回報過這一句，班長還沒處理。'
          : reporter.classId === null
            ? '已回報給站主，謝謝。'
            : '已回報給班長，謝謝。',
    };
  });
}

export interface ReportRow {
  id: number;
  scripture: string;
  layer: FixLayer;
  segId: string;
  segTitle: string;
  n: number;
  excerpt: string;
  reporter: string | null;
  className: string | null;
  note: string | null;
  status: 'open' | 'done';
  createdAt: Date;
}

/** 回報清單：站主看全部；班長看自己班的未處理回報（含已處理的最近 50 則）。 */
export async function listReports(
  db: Pick<pg.Pool, 'query'>,
  scope: { all: true } | { classIds: number[] },
): Promise<ReportRow[]> {
  const where = 'all' in scope ? 'TRUE' : 'r.class_id = ANY($1::bigint[])';
  const params = 'all' in scope ? [] : [scope.classIds];
  const { rows } = await db.query<{
    id: string;
    code: string;
    layer: FixLayer;
    seg_id: string;
    seg_title: string;
    n: number;
    excerpt: string;
    reporter: string | null;
    class_name: string | null;
    note: string | null;
    status: 'open' | 'done';
    created_at: Date;
  }>(
    `SELECT r.id, sc.code, r.layer, g.seg_id, g.title AS seg_title, r.n, r.excerpt, u.display_name AS reporter,
            c.name AS class_name, r.note, r.status, r.created_at
       FROM lecture_reports r
       JOIN segments g ON g.id = r.segment_id
       JOIN scriptures sc ON sc.id = g.scripture_id
       LEFT JOIN users u ON u.id = r.reporter_id
       LEFT JOIN classes c ON c.id = r.class_id
      WHERE ${where}
      ORDER BY (r.status = 'open') DESC, r.created_at DESC
      LIMIT 200`,
    params,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    scripture: r.code,
    layer: r.layer,
    segId: r.seg_id,
    segTitle: r.seg_title,
    n: r.n,
    excerpt: r.excerpt,
    reporter: r.reporter,
    className: r.class_name,
    note: r.note,
    status: r.status,
    createdAt: r.created_at,
  }));
}

/** 標為已處理。班長只能處理自己班的回報（scope 同 listReports）。 */
export async function resolveReport(
  pool: Pool,
  actor: FixActor,
  id: number,
  scope: { all: true } | { classIds: number[] },
): Promise<FixResult> {
  const where = 'all' in scope ? 'TRUE' : 'class_id = ANY($3::bigint[])';
  const params: unknown[] = 'all' in scope ? [id, actor.id] : [id, actor.id, scope.classIds];
  const r = await pool.query(
    `UPDATE lecture_reports SET status = 'done', handled_by = $2, handled_at = now()
      WHERE id = $1 AND status = 'open' AND ${where}`,
    params,
  );
  return r.rowCount === 0
    ? { ok: false, status: 404, message: '找不到這則回報，或已處理。' }
    : { ok: true, message: '已標為處理完成。' };
}
