import type pg from 'pg';
import { contentHash, type Plan, type PlannedContent } from './plan.js';
import { markLectureHeadings } from '../services/lectureHeadings.js';

interface Move {
  fromSegment: string;
  toSegment: string;
  fromN: number;
  toN: number;
  excerpt: string;
}
interface Correction {
  segment_id: string;
  seg_id: string;
  layer: string;
  n: number;
  excerpt: string;
  item_title: string;
  to_item_title: string | null;
  set_micros: string;
}
interface Report {
  id: string;
  segment_id: string;
  seg_id: string;
  n: number;
  excerpt: string;
  layer: string;
  reporter_id: string | null;
  status: string;
}
export interface OutlineTransferStats {
  corrections: number;
  reports: number;
  lectures: number;
}
export class OutlineTransferError extends Error {}
interface SavedLecture {
  title: string;
  range_text: string | null;
  audio_url: string | null;
  html: string;
  plain_text: string;
  source: Record<string, unknown>;
  meta: Record<string, unknown>;
}

/** 先保留移動科判所引用的講記；upsert 與移轉由呼叫端放在同一交易。 */
export async function prepareOutlineTransfers(db: pg.PoolClient, plan: Plan) {
  const moves: Move[] = [];
  const sourceKeys = new Set<string>();
  const targetKeys = new Set<string>();
  for (const row of plan.content.filter((c) => c.layerCode === 'yuanwen')) {
    const entries = row.meta.outlineTransfers;
    if (entries === undefined) continue;
    const anchors = new Map(markLectureHeadings(row.html).anchors.map((a) => [a.n, a.excerpt]));
    if (!Array.isArray(entries)) throw new OutlineTransferError('科判移轉資料格式不正確。');
    for (const entry of entries) {
      const m = entry as Partial<Move> | null;
      if (
        !m ||
        typeof m.fromSegment !== 'string' ||
        !plan.segments.some((s) => s.segId === m.fromSegment) ||
        m.fromSegment === row.segId ||
        !Number.isInteger(m.fromN) ||
        m.fromN! < 1_000_000 ||
        m.fromN! >= 2_000_000 ||
        !Number.isInteger(m.toN) ||
        m.toN! < 3_000_000 ||
        m.toN! >= 4_000_000 ||
        typeof m.excerpt !== 'string' ||
        !m.excerpt
      )
        throw new OutlineTransferError('科判移轉資料格式不正確。');
      const sourceKey = `${m.fromSegment}|${m.fromN}`,
        targetKey = `${row.segId}|${m.toN}`;
      if (
        sourceKeys.has(sourceKey) ||
        targetKeys.has(targetKey) ||
        anchors.get(m.toN!) !== m.excerpt
      )
        throw new OutlineTransferError('科判移轉內容或編號不一致。');
      sourceKeys.add(sourceKey);
      targetKeys.add(targetKey);
      moves.push({ ...m, toSegment: row.segId } as Move);
    }
  }
  const stats: OutlineTransferStats = { corrections: 0, reports: 0, lectures: 0 };
  if (!moves.length) return { stats, apply: async () => {} };
  await db.query('SELECT pg_advisory_xact_lock(7203002)');
  const segments = (
    await db.query<{ id: string; seg_id: string }>(
      'SELECT g.id,g.seg_id FROM segments g JOIN scriptures s ON s.id=g.scripture_id WHERE s.code=$1',
      [plan.scripture.code],
    )
  ).rows;
  const ids = new Map(segments.map((s) => [s.seg_id, s.id]));
  if (!ids.size) return { stats, apply: async () => {} };
  const corrections = (
    await db.query<Correction>(
      `SELECT o.*,g.seg_id,(extract(epoch FROM o.set_at)*1000000)::bigint::text AS set_micros FROM lecture_overrides o JOIN segments g ON g.id=o.segment_id JOIN scriptures s ON s.id=g.scripture_id WHERE s.code=$1 AND o.n>=1000000 FOR UPDATE OF o`,
      [plan.scripture.code],
    )
  ).rows;
  const reports = (
    await db.query<Report>(
      `SELECT r.id,r.segment_id,g.seg_id,r.n,r.excerpt,r.layer,r.reporter_id,r.status FROM lecture_reports r JOIN segments g ON g.id=r.segment_id JOIN scriptures s ON s.id=g.scripture_id WHERE s.code=$1 AND r.n>=1000000 FOR UPDATE OF r`,
      [plan.scripture.code],
    )
  ).rows;
  const oldCorrections: { move: Move; row: Correction }[] = [];
  const oldReports: { move: Move; row: Report }[] = [];
  const renamed = new Map<Correction, { start: string; end: string }>();
  for (const move of moves) {
    if (!ids.has(move.fromSegment) || !ids.has(move.toSegment)) continue;
    const references = corrections.filter(
      (r) =>
        r.excerpt === move.excerpt &&
        ((r.seg_id === move.fromSegment && r.n === move.fromN) ||
          (r.seg_id === move.toSegment && r.n === move.toN)),
    );
    for (const row of references)
      if (row.seg_id === move.fromSegment) oldCorrections.push({ move, row });
    for (const row of references) {
      if (
        references.some(
          (other) =>
            other !== row &&
            other.layer === row.layer &&
            (BigInt(other.set_micros) > BigInt(row.set_micros) ||
              (other.set_micros === row.set_micros && other.seg_id === move.toSegment)),
        )
      )
        continue;
      if (row.to_item_title && row.to_item_title !== row.item_title) {
        // 範圍必須連同中間所有講次保留。使用獨立副本，避免改動目的段既有順序及自動對應。
        const range = (
          await db.query<SavedLecture>(
            `SELECT c.title,c.range_text,c.audio_url,c.html,c.plain_text,c.source,c.meta
          FROM segment_layer_content c JOIN layers l ON l.id=c.layer_id
          WHERE c.segment_id=$1 AND l.code=$2 AND c.ord BETWEEN
            (SELECT ord FROM segment_layer_content WHERE segment_id=$1 AND layer_id=l.id AND title=$3 LIMIT 1) AND
            (SELECT ord FROM segment_layer_content WHERE segment_id=$1 AND layer_id=l.id AND title=$4 LIMIT 1)
          ORDER BY c.ord`,
            [row.segment_id, row.layer, row.item_title, row.to_item_title],
          )
        ).rows;
        if (
          !range.length ||
          range[0]!.title !== row.item_title ||
          range.at(-1)!.title !== row.to_item_title
        )
          throw new OutlineTransferError('跨講次的科判修正範圍不完整，匯入已取消。');
        const current = plan.content
          .filter((c) => c.segId === move.toSegment && c.layerCode === row.layer)
          .sort((a, b) => a.ord - b.ord);
        const start = current.findIndex((c) => c.title === row.item_title);
        if (start >= 0 && range.every((r, i) => current[start + i]?.title === r.title)) continue;
        const group = `${move.fromSegment}:${move.fromN}:${row.layer}`;
        const names: string[] = [];
        let ord = 1 + Math.max(-1, ...current.map((c) => c.ord));
        for (const saved of range) {
          const original =
            typeof saved.meta.outlineOriginalTitle === 'string'
              ? saved.meta.outlineOriginalTitle
              : saved.title;
          const title = `${original} [outline:${group}]`;
          const content: Omit<PlannedContent, 'contentHash'> = {
            segId: move.toSegment,
            layerCode: row.layer,
            ord: ord++,
            title,
            rangeText: saved.range_text,
            audioUrl: saved.audio_url,
            html: saved.html,
            plainText: saved.plain_text,
            source: saved.source,
            meta: { ...saved.meta, outlineOriginalTitle: original },
          };
          plan.content.push({ ...content, contentHash: contentHash(content) });
          names.push(title);
          stats.lectures++;
        }
        renamed.set(row, { start: names[0]!, end: names.at(-1)! });
        continue;
      }
      for (const title of [row.item_title, row.to_item_title]) {
        if (
          !title ||
          plan.content.some(
            (c) => c.segId === move.toSegment && c.layerCode === row.layer && c.title === title,
          )
        )
          continue;
        const saved = (
          await db.query<{
            title: string;
            range_text: string | null;
            audio_url: string | null;
            html: string;
            plain_text: string;
            source: Record<string, unknown>;
            meta: Record<string, unknown>;
          }>(
            `SELECT c.title,c.range_text,c.audio_url,c.html,c.plain_text,c.source,c.meta FROM segment_layer_content c JOIN layers l ON l.id=c.layer_id WHERE c.segment_id=ANY($1::bigint[]) AND l.code=$2 AND c.title=$3 ORDER BY (c.segment_id=$4) DESC LIMIT 1`,
            [
              [ids.get(move.fromSegment), ids.get(move.toSegment)],
              row.layer,
              title,
              ids.get(move.toSegment),
            ],
          )
        ).rows[0];
        if (!saved)
          throw new OutlineTransferError(
            `移動科判 ${move.fromSegment} → ${move.toSegment} 時，找不到既有人工修正引用的講記「${title}」，匯入已取消。`,
          );
        const content: Omit<PlannedContent, 'contentHash'> = {
          segId: move.toSegment,
          layerCode: row.layer,
          ord:
            1 +
            Math.max(
              -1,
              ...plan.content
                .filter((c) => c.segId === move.toSegment && c.layerCode === row.layer)
                .map((c) => c.ord),
            ),
          title: saved.title,
          rangeText: saved.range_text,
          audioUrl: saved.audio_url,
          html: saved.html,
          plainText: saved.plain_text,
          source: saved.source,
          meta: saved.meta,
        };
        plan.content.push({ ...content, contentHash: contentHash(content) });
        stats.lectures++;
      }
    }
    for (const row of reports.filter(
      (r) => r.seg_id === move.fromSegment && r.n === move.fromN && r.excerpt === move.excerpt,
    )) {
      if (
        row.status === 'open' &&
        row.reporter_id !== null &&
        reports.some(
          (r) =>
            r.seg_id === move.toSegment &&
            r.n === move.toN &&
            r.layer === row.layer &&
            r.reporter_id === row.reporter_id &&
            r.status === 'open',
        )
      )
        throw new OutlineTransferError(
          `科判 ${move.toSegment} 有重複的未處理回報，匯入已取消，請先處理回報。`,
        );
      oldReports.push({ move, row });
    }
  }
  return {
    stats,
    apply: async () => {
      for (const { move, row } of oldCorrections) {
        const names = renamed.get(row);
        await db.query(
          `INSERT INTO lecture_overrides (segment_id,layer,n,item_title,block,to_item_title,to_block,excerpt,set_by,set_at)
        SELECT $1,layer,$2,$7::text,block,$8::text,to_block,excerpt,set_by,set_at FROM lecture_overrides WHERE segment_id=$3 AND layer=$4 AND n=$5 AND excerpt=$6
        ON CONFLICT(segment_id,layer,n) DO UPDATE SET item_title=EXCLUDED.item_title,block=EXCLUDED.block,to_item_title=EXCLUDED.to_item_title,to_block=EXCLUDED.to_block,excerpt=EXCLUDED.excerpt,set_by=EXCLUDED.set_by,set_at=EXCLUDED.set_at WHERE lecture_overrides.set_at<EXCLUDED.set_at`,
          [
            ids.get(move.toSegment),
            move.toN,
            row.segment_id,
            row.layer,
            row.n,
            move.excerpt,
            names?.start ?? row.item_title,
            names?.end ?? row.to_item_title,
          ],
        );
        await db.query(
          'DELETE FROM lecture_overrides WHERE segment_id=$1 AND layer=$2 AND n=$3 AND excerpt=$4',
          [row.segment_id, row.layer, row.n, move.excerpt],
        );
        stats.corrections++;
      }
      for (const [row, names] of renamed) {
        if (oldCorrections.some((x) => x.row === row)) continue;
        if (row.item_title !== names.start || row.to_item_title !== names.end)
          await db.query(
            'UPDATE lecture_overrides SET item_title=$1,to_item_title=$2 WHERE segment_id=$3 AND layer=$4 AND n=$5',
            [names.start, names.end, row.segment_id, row.layer, row.n],
          );
      }
      for (const { move, row } of oldReports) {
        await db.query('UPDATE lecture_reports SET segment_id=$1,n=$2 WHERE id=$3', [
          ids.get(move.toSegment),
          move.toN,
          row.id,
        ]);
        stats.reports++;
      }
    },
  };
}
