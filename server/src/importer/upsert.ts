import type pg from 'pg';
import { stableStringify, type Plan } from './plan.js';

export const TABLES = [
  'scriptures',
  'sections',
  'kepan_nodes',
  'segments',
  'layers',
  'segment_layer_content',
] as const;
export type TableName = (typeof TABLES)[number];

export interface TableStats {
  added: number;
  updated: number;
  unchanged: number;
  deleted: number;
}

export interface UpsertResult {
  scriptureId: number;
  tables: Record<TableName, TableStats>;
}

/** 來源已移除、但仍被筆記或本週研討設定引用的段（不可默默刪除）。 */
export class ImportBlockedError extends Error {
  constructor(public readonly blocked: { segId: string; notes: number; weekly: number }[]) {
    super(
      `來源已移除下列段，但資料庫中仍有筆記或本週研討設定引用，不可刪除：\n${blocked
        .map((b) => `  - 段 ${b.segId}（筆記 ${b.notes} 則、本週研討設定 ${b.weekly} 筆）`)
        .join('\n')}`,
    );
    this.name = 'ImportBlockedError';
  }
}

const same = (a: unknown, b: unknown) => stableStringify(a) === stableStringify(b);
const newStats = (): TableStats => ({ added: 0, updated: 0, unchanged: 0, deleted: 0 });

/**
 * 依自然鍵 upsert。呼叫端負責交易（BEGIN／COMMIT／ROLLBACK）。
 * - 以 JS 比對現況與計畫，所以報告的「新增／更新／未變／刪除」是精確的；主鍵 id 永不改變。
 * - 先刪過時的內容與段（先檢查引用），再 upsert，最後刪過時的節點、層、篇章。
 * - 後台可調整的欄位（is_public、is_enabled、is_public_default）只在新增時採用設定檔的值。
 */
export async function upsertPlan(c: pg.PoolClient, plan: Plan): Promise<UpsertResult> {
  const tables = Object.fromEntries(TABLES.map((t) => [t, newStats()])) as Record<
    TableName,
    TableStats
  >;
  await c.query('SELECT pg_advisory_xact_lock(7203002)');

  // ---- scriptures ----
  const sc = plan.scripture;
  const exS = (
    await c.query<{ id: string; title: string; short_title: string | null; sort_order: number }>(
      'SELECT id, title, short_title, sort_order FROM scriptures WHERE code = $1',
      [sc.code],
    )
  ).rows[0];
  let scriptureId: number;
  if (!exS) {
    scriptureId = Number(
      (
        await c.query<{ id: string }>(
          'INSERT INTO scriptures (code, title, short_title, is_public, sort_order) VALUES ($1,$2,$3,$4,$5) RETURNING id',
          [sc.code, sc.title, sc.shortTitle, sc.isPublic, sc.sortOrder],
        )
      ).rows[0]!.id,
    );
    tables.scriptures.added++;
  } else {
    scriptureId = Number(exS.id);
    if (
      exS.title !== sc.title ||
      exS.short_title !== sc.shortTitle ||
      exS.sort_order !== sc.sortOrder
    ) {
      await c.query('UPDATE scriptures SET title=$2, short_title=$3, sort_order=$4 WHERE id=$1', [
        scriptureId,
        sc.title,
        sc.shortTitle,
        sc.sortOrder,
      ]);
      tables.scriptures.updated++;
    } else tables.scriptures.unchanged++;
  }

  // ---- sections ----
  const sectionId = new Map<string, number>();
  const exSections = new Map(
    (
      await c.query<{ id: string; key: string; title: string; sort_order: number; meta: unknown }>(
        'SELECT id, key, title, sort_order, meta FROM sections WHERE scripture_id = $1',
        [scriptureId],
      )
    ).rows.map((r) => [r.key, r]),
  );
  for (const s of plan.sections) {
    const ex = exSections.get(s.key);
    if (!ex) {
      const r = await c.query<{ id: string }>(
        'INSERT INTO sections (scripture_id, key, title, sort_order, meta) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [scriptureId, s.key, s.title, s.sortOrder, s.meta],
      );
      sectionId.set(s.key, Number(r.rows[0]!.id));
      tables.sections.added++;
    } else {
      sectionId.set(s.key, Number(ex.id));
      if (ex.title !== s.title || ex.sort_order !== s.sortOrder || !same(ex.meta, s.meta)) {
        await c.query('UPDATE sections SET title=$2, sort_order=$3, meta=$4 WHERE id=$1', [
          ex.id,
          s.title,
          s.sortOrder,
          s.meta,
        ]);
        tables.sections.updated++;
      } else tables.sections.unchanged++;
    }
  }

  // ---- layers ----
  const layerId = new Map<string, number>();
  const exLayers = new Map(
    (
      await c.query<{
        id: string;
        code: string;
        kind: string;
        label: string;
        sort_order: number;
        source_title: string | null;
        work_ids: string[];
        notice_url: string | null;
        notice_text: string | null;
      }>(
        'SELECT id, code, kind, label, sort_order, source_title, work_ids, notice_url, notice_text FROM layers WHERE scripture_id = $1',
        [scriptureId],
      )
    ).rows.map((r) => [r.code, r]),
  );
  for (const l of plan.layers) {
    const ex = exLayers.get(l.code);
    if (!ex) {
      const r = await c.query<{ id: string }>(
        `INSERT INTO layers (scripture_id, code, kind, label, sort_order, is_public_default, source_title, work_ids, notice_url, notice_text)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [
          scriptureId,
          l.code,
          l.kind,
          l.label,
          l.sortOrder,
          l.isPublicDefault,
          l.sourceTitle,
          l.workIds,
          l.noticeUrl,
          l.noticeText,
        ],
      );
      layerId.set(l.code, Number(r.rows[0]!.id));
      tables.layers.added++;
    } else {
      layerId.set(l.code, Number(ex.id));
      const unchanged =
        ex.kind === l.kind &&
        ex.label === l.label &&
        ex.sort_order === l.sortOrder &&
        ex.source_title === l.sourceTitle &&
        same(ex.work_ids, l.workIds) &&
        ex.notice_url === l.noticeUrl &&
        ex.notice_text === l.noticeText;
      if (!unchanged) {
        await c.query(
          'UPDATE layers SET kind=$2, label=$3, sort_order=$4, source_title=$5, work_ids=$6, notice_url=$7, notice_text=$8 WHERE id=$1',
          [
            ex.id,
            l.kind,
            l.label,
            l.sortOrder,
            l.sourceTitle,
            l.workIds,
            l.noticeUrl,
            l.noticeText,
          ],
        );
        tables.layers.updated++;
      } else tables.layers.unchanged++;
    }
  }

  // ---- 現有的段與內容；先處理來源已移除的 ----
  const desiredSegIds = new Set(plan.segments.map((s) => s.segId));
  const exSegments = new Map(
    (
      await c.query<{
        id: string;
        seg_id: string;
        section_id: string;
        node_id: string;
        title: string;
        start_page: number | null;
        end_page: number | null;
        seq: number;
      }>(
        'SELECT id, seg_id, section_id, node_id, title, start_page, end_page, seq FROM segments WHERE scripture_id = $1',
        [scriptureId],
      )
    ).rows.map((r) => [r.seg_id, r]),
  );
  const stale = [...exSegments.values()].filter((s) => !desiredSegIds.has(s.seg_id));
  if (stale.length > 0) {
    const ids = stale.map((s) => Number(s.id));
    const notes = await c.query<{ segment_id: string; n: string }>(
      'SELECT segment_id, count(*) AS n FROM notes WHERE segment_id = ANY($1) GROUP BY segment_id',
      [ids],
    );
    const weekly = await c.query<{ segment_id: string; n: string }>(
      'SELECT segment_id, count(*) AS n FROM weekly_study WHERE segment_id = ANY($1) GROUP BY segment_id',
      [ids],
    );
    const nMap = new Map(notes.rows.map((r) => [r.segment_id, Number(r.n)]));
    const wMap = new Map(weekly.rows.map((r) => [r.segment_id, Number(r.n)]));
    const blocked = stale
      .filter((s) => nMap.has(s.id) || wMap.has(s.id))
      .map((s) => ({ segId: s.seg_id, notes: nMap.get(s.id) ?? 0, weekly: wMap.get(s.id) ?? 0 }));
    if (blocked.length > 0) throw new ImportBlockedError(blocked);
  }

  const exContent = (
    await c.query<{
      id: string;
      segment_id: string;
      layer_id: string;
      ord: number;
      content_hash: string;
    }>(
      `SELECT c.id, c.segment_id, c.layer_id, c.ord, c.content_hash
       FROM segment_layer_content c JOIN segments s ON s.id = c.segment_id WHERE s.scripture_id = $1`,
      [scriptureId],
    )
  ).rows;
  const segByDbId = new Map([...exSegments.values()].map((s) => [s.id, s.seg_id]));
  const layerByDbId = new Map([...exLayers.values()].map((l) => [l.id, l.code]));
  const desiredContentKeys = new Set(
    plan.content.map((x) => `${x.segId}\0${x.layerCode}\0${x.ord}`),
  );
  const exContentByKey = new Map<string, (typeof exContent)[number]>();
  const staleContent: string[] = [];
  for (const r of exContent) {
    const key = `${segByDbId.get(r.segment_id)}\0${layerByDbId.get(r.layer_id)}\0${r.ord}`;
    if (desiredContentKeys.has(key)) exContentByKey.set(key, r);
    else staleContent.push(r.id);
  }
  if (staleContent.length > 0) {
    await c.query('DELETE FROM segment_layer_content WHERE id = ANY($1)', [
      staleContent.map(Number),
    ]);
    tables.segment_layer_content.deleted += staleContent.length;
  }
  if (stale.length > 0) {
    await c.query('DELETE FROM segments WHERE id = ANY($1)', [stale.map((s) => Number(s.id))]);
    tables.segments.deleted += stale.length;
    for (const s of stale) exSegments.delete(s.seg_id);
  }

  // ---- kepan_nodes（先序；父節點一定先處理）----
  const nodeId = new Map<string, number>();
  const exNodes = new Map(
    (
      await c.query<{
        id: string;
        node_id: string;
        parent_id: string | null;
        section_id: string;
        level: number;
        title: string;
        sort_order: number;
        start_page: number | null;
        is_segment: boolean;
        out_of_scope: boolean;
        meta: unknown;
      }>(
        'SELECT id, node_id, parent_id, section_id, level, title, sort_order, start_page, is_segment, out_of_scope, meta FROM kepan_nodes WHERE scripture_id = $1',
        [scriptureId],
      )
    ).rows.map((r) => [r.node_id, r]),
  );
  for (const n of plan.nodes) {
    const parent = n.parentNodeId === null ? null : (nodeId.get(n.parentNodeId) ?? null);
    const section = sectionId.get(n.sectionKey)!;
    const ex = exNodes.get(n.nodeId);
    if (!ex) {
      const r = await c.query<{ id: string }>(
        `INSERT INTO kepan_nodes (scripture_id, section_id, node_id, parent_id, level, title, sort_order, start_page, is_segment, out_of_scope, meta)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [
          scriptureId,
          section,
          n.nodeId,
          parent,
          n.level,
          n.title,
          n.sortOrder,
          n.startPage,
          n.isSegment,
          n.outOfScope,
          n.meta,
        ],
      );
      nodeId.set(n.nodeId, Number(r.rows[0]!.id));
      tables.kepan_nodes.added++;
    } else {
      nodeId.set(n.nodeId, Number(ex.id));
      const unchanged =
        (ex.parent_id === null ? null : Number(ex.parent_id)) === parent &&
        Number(ex.section_id) === section &&
        ex.level === n.level &&
        ex.title === n.title &&
        ex.sort_order === n.sortOrder &&
        ex.start_page === n.startPage &&
        ex.is_segment === n.isSegment &&
        ex.out_of_scope === n.outOfScope &&
        same(ex.meta, n.meta);
      if (!unchanged) {
        await c.query(
          `UPDATE kepan_nodes SET section_id=$2, parent_id=$3, level=$4, title=$5, sort_order=$6, start_page=$7,
             is_segment=$8, out_of_scope=$9, meta=$10 WHERE id=$1`,
          [
            ex.id,
            section,
            parent,
            n.level,
            n.title,
            n.sortOrder,
            n.startPage,
            n.isSegment,
            n.outOfScope,
            n.meta,
          ],
        );
        tables.kepan_nodes.updated++;
      } else tables.kepan_nodes.unchanged++;
    }
  }

  // ---- segments ----
  // seq 有唯一限制：先把將要變動 seq 的段暫時設成負數，避免互換時撞鍵
  const moving = plan.segments.filter((s) => {
    const ex = exSegments.get(s.segId);
    return ex && ex.seq !== s.seq;
  });
  if (moving.length > 0) {
    await c.query('UPDATE segments SET seq = -id WHERE id = ANY($1)', [
      moving.map((s) => Number(exSegments.get(s.segId)!.id)),
    ]);
  }
  const segmentId = new Map<string, number>();
  for (const s of plan.segments) {
    const ex = exSegments.get(s.segId);
    const section = sectionId.get(s.sectionKey)!;
    const node = nodeId.get(s.segId)!;
    if (!ex) {
      const r = await c.query<{ id: string }>(
        `INSERT INTO segments (scripture_id, seg_id, section_id, node_id, title, start_page, end_page, seq)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [scriptureId, s.segId, section, node, s.title, s.startPage, s.endPage, s.seq],
      );
      segmentId.set(s.segId, Number(r.rows[0]!.id));
      tables.segments.added++;
    } else {
      segmentId.set(s.segId, Number(ex.id));
      const unchanged =
        Number(ex.section_id) === section &&
        Number(ex.node_id) === node &&
        ex.title === s.title &&
        ex.start_page === s.startPage &&
        ex.end_page === s.endPage &&
        ex.seq === s.seq;
      if (!unchanged) {
        await c.query(
          'UPDATE segments SET section_id=$2, node_id=$3, title=$4, start_page=$5, end_page=$6, seq=$7 WHERE id=$1',
          [ex.id, section, node, s.title, s.startPage, s.endPage, s.seq],
        );
        tables.segments.updated++;
      } else tables.segments.unchanged++;
    }
  }

  // ---- segment_layer_content ----
  for (const x of plan.content) {
    const seg = segmentId.get(x.segId)!;
    const layer = layerId.get(x.layerCode)!;
    const ex = exContentByKey.get(`${x.segId}\0${x.layerCode}\0${x.ord}`);
    if (!ex) {
      await c.query(
        `INSERT INTO segment_layer_content (segment_id, layer_id, ord, title, range_text, audio_url, html, plain_text, source, meta, content_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          seg,
          layer,
          x.ord,
          x.title,
          x.rangeText,
          x.audioUrl,
          x.html,
          x.plainText,
          x.source,
          x.meta,
          x.contentHash,
        ],
      );
      tables.segment_layer_content.added++;
    } else if (ex.content_hash !== x.contentHash) {
      await c.query(
        `UPDATE segment_layer_content SET title=$2, range_text=$3, audio_url=$4, html=$5, plain_text=$6, source=$7, meta=$8, content_hash=$9 WHERE id=$1`,
        [
          ex.id,
          x.title,
          x.rangeText,
          x.audioUrl,
          x.html,
          x.plainText,
          x.source,
          x.meta,
          x.contentHash,
        ],
      );
      tables.segment_layer_content.updated++;
    } else tables.segment_layer_content.unchanged++;
  }

  // ---- 刪除來源已不存在的節點、層、篇章 ----
  const desiredNodes = new Set(plan.nodes.map((n) => n.nodeId));
  const staleNodes = [...exNodes.values()].filter((n) => !desiredNodes.has(n.node_id));
  if (staleNodes.length > 0) {
    await c.query('DELETE FROM kepan_nodes WHERE id = ANY($1)', [
      staleNodes.map((n) => Number(n.id)),
    ]);
    tables.kepan_nodes.deleted += staleNodes.length;
  }
  const desiredLayers = new Set(plan.layers.map((l) => l.code));
  const staleLayers = [...exLayers.values()].filter((l) => !desiredLayers.has(l.code));
  if (staleLayers.length > 0) {
    await c.query('DELETE FROM layers WHERE id = ANY($1)', [staleLayers.map((l) => Number(l.id))]);
    tables.layers.deleted += staleLayers.length;
  }
  const desiredSections = new Set(plan.sections.map((s) => s.key));
  const staleSections = [...exSections.values()].filter((s) => !desiredSections.has(s.key));
  if (staleSections.length > 0) {
    await c.query('DELETE FROM sections WHERE id = ANY($1)', [
      staleSections.map((s) => Number(s.id)),
    ]);
    tables.sections.deleted += staleSections.length;
  }

  return { scriptureId, tables };
}
