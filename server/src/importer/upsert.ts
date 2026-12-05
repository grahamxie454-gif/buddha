import type pg from 'pg';
import { stableStringify, type Plan } from './plan.js';

export const TABLES = [
  'scriptures',
  'sections',
  'kepan_nodes',
  'segments',
  'layers',
  'segment_layer_content',
  'segment_sentences',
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

/** 來源已移除、但仍被留言或本週研討設定引用的段（不可默默刪除）。 */
export class ImportBlockedError extends Error {
  constructor(public readonly blocked: { segId: string; notes: number; weekly: number }[]) {
    super(
      `來源已移除下列段，但資料庫中仍有留言或本週研討設定引用，不可刪除：\n${blocked
        .map((b) => `  - 段 ${b.segId}（留言 ${b.notes} 則、本週研討設定 ${b.weekly} 筆）`)
        .join('\n')}`,
    );
    this.name = 'ImportBlockedError';
  }
}

/** 重新匯入後，本週研討的範圍端點（句）不見了或先後顛倒：不可默默改動班長設定的範圍。 */
export class ImportWeeklyRangeError extends Error {
  constructor(public readonly problems: { className: string; segId: string; why: string }[]) {
    super(
      `重新匯入會讓下列班級的本週研討範圍變得不對，匯入已取消（資料庫沒有任何改動）。` +
        `請先到後台清除該班的本週研討範圍，匯入完成後再重新設定：\n${problems
          .map((p) => `  - 班級「${p.className}」：${p.why}（段 ${p.segId}）`)
          .join('\n')}`,
    );
    this.name = 'ImportWeeklyRangeError';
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
    await c.query<{
      id: string;
      title: string;
      short_title: string | null;
      sort_order: number;
      admin_edited: boolean;
    }>('SELECT id, title, short_title, sort_order, admin_edited FROM scriptures WHERE code = $1', [
      sc.code,
    ])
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
    // 站主在後台改過名稱／排序：以站主的為準，不被匯入資料覆蓋（ADR 0052）
    if (
      !exS.admin_edited &&
      (exS.title !== sc.title ||
        exS.short_title !== sc.shortTitle ||
        exS.sort_order !== sc.sortOrder)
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
        admin_edited: boolean;
        source_title: string | null;
        work_ids: string[];
        notice_url: string | null;
        notice_text: string | null;
      }>(
        'SELECT id, code, kind, label, sort_order, admin_edited, source_title, work_ids, notice_url, notice_text FROM layers WHERE scripture_id = $1',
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
      // 站主改過名稱／排序的層沿用站主的值
      const label = ex.admin_edited ? ex.label : l.label;
      const sortOrder = ex.admin_edited ? ex.sort_order : l.sortOrder;
      const unchanged =
        ex.kind === l.kind &&
        ex.label === label &&
        ex.sort_order === sortOrder &&
        ex.source_title === l.sourceTitle &&
        same(ex.work_ids, l.workIds) &&
        ex.notice_url === l.noticeUrl &&
        ex.notice_text === l.noticeText;
      if (!unchanged) {
        await c.query(
          'UPDATE layers SET kind=$2, label=$3, sort_order=$4, source_title=$5, work_ids=$6, notice_url=$7, notice_text=$8 WHERE id=$1',
          [ex.id, l.kind, label, sortOrder, l.sourceTitle, l.workIds, l.noticeUrl, l.noticeText],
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
      'SELECT segment_id, count(*) AS n FROM comments WHERE segment_id = ANY($1) GROUP BY segment_id',
      [ids],
    );
    const weekly = await c.query<{ segment_id: string; n: string }>(
      `SELECT segment_id, count(*) AS n FROM (
         SELECT segment_id FROM weekly_study WHERE segment_id = ANY($1)
         UNION ALL
         SELECT end_segment_id FROM weekly_study WHERE end_segment_id = ANY($1)
       ) w GROUP BY segment_id`,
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

  // ---- segment_sentences（原文每句的頁行；整段覆蓋）----
  {
    const stat = tables.segment_sentences;
    // 鎖住 weekly_study（允許讀、擋寫）：從讀取班長設定的端點、覆蓋句子到檢查完畢之間，班長不能改範圍
    await c.query('LOCK TABLE weekly_study IN SHARE ROW EXCLUSIVE MODE');
    // 覆蓋之前先記下每個端點「現在」指的是哪一句（句首），之後比對新資料同一個句序號是不是還是同一句
    const endpointExcerpts = async () =>
      (
        await c.query<{
          id: string;
          name: string;
          seg_id: string;
          start_x: string | null;
          end_x: string | null;
        }>(
          `SELECT w.class_id || '/' || w.scripture_id AS id, c.name, g.seg_id,
                  ss.excerpt AS start_x, se.excerpt AS end_x
             FROM weekly_study w
             JOIN classes c ON c.id = w.class_id
             JOIN segments g ON g.id = w.segment_id
             LEFT JOIN segment_sentences ss ON ss.segment_id = w.segment_id AND ss.n = w.start_n
             LEFT JOIN segment_sentences se
               ON se.segment_id = w.end_segment_id AND se.n = w.end_n
            WHERE w.scripture_id = $1 AND w.start_n IS NOT NULL`,
          [scriptureId],
        )
      ).rows;
    const oldEndpoints = new Map((await endpointExcerpts()).map((r) => [r.id, r]));
    const ex = (
      await c.query<{
        segment_id: string;
        n: number;
        page: number;
        line: number;
        approx: boolean;
        by_range: boolean;
        excerpt: string;
      }>(
        `SELECT ss.segment_id, ss.n, ss.page, ss.line, ss.approx, ss.by_range, ss.excerpt
           FROM segment_sentences ss JOIN segments g ON g.id = ss.segment_id
          WHERE g.scripture_id = $1`,
        [scriptureId],
      )
    ).rows;
    const exByKey = new Map(ex.map((r) => [`${r.segment_id}\0${r.n}`, r]));
    const want = new Map<string, (typeof plan.sentences)[number] & { segment: number }>();
    for (const x of plan.sentences) {
      const seg = segmentId.get(x.segId)!;
      want.set(`${seg}\0${x.n}`, { ...x, segment: seg });
    }
    const up: {
      segment: number;
      n: number;
      page: number;
      line: number;
      approx: boolean;
      byRange: boolean;
      excerpt: string;
    }[] = [];
    for (const [key, x] of want) {
      const e = exByKey.get(key);
      if (!e) {
        stat.added++;
        up.push(x);
      } else if (
        e.page !== x.page ||
        e.line !== x.line ||
        e.approx !== x.approx ||
        e.by_range !== x.byRange ||
        e.excerpt !== x.excerpt
      ) {
        stat.updated++;
        up.push(x);
      } else stat.unchanged++;
    }
    const gone = ex.filter((r) => !want.has(`${r.segment_id}\0${r.n}`));
    if (gone.length > 0) {
      await c.query(
        `DELETE FROM segment_sentences ss USING unnest($1::bigint[], $2::int[]) AS d(seg, n)
          WHERE ss.segment_id = d.seg AND ss.n = d.n`,
        [gone.map((r) => Number(r.segment_id)), gone.map((r) => r.n)],
      );
      stat.deleted += gone.length;
    }
    const CHUNK = 2000;
    for (let i = 0; i < up.length; i += CHUNK) {
      const part = up.slice(i, i + CHUNK);
      await c.query(
        `INSERT INTO segment_sentences (segment_id, n, page, line, approx, by_range, excerpt)
         SELECT * FROM unnest($1::bigint[], $2::int[], $3::int[], $4::int[], $5::boolean[], $6::boolean[], $7::text[])
         ON CONFLICT (segment_id, n) DO UPDATE
           SET page = EXCLUDED.page, line = EXCLUDED.line, approx = EXCLUDED.approx,
               by_range = EXCLUDED.by_range, excerpt = EXCLUDED.excerpt`,
        [
          part.map((x) => x.segment),
          part.map((x) => x.n),
          part.map((x) => x.page),
          part.map((x) => x.line),
          part.map((x) => x.approx),
          part.map((x) => x.byRange),
          part.map((x) => x.excerpt),
        ],
      );
    }

    // 班長設定的本週研討範圍：端點必須仍然存在，且起點不在終點之後
    const bad = await c.query<{ name: string; seg_id: string; why: string }>(
      `SELECT c.name, g.seg_id,
              CASE
                WHEN NOT EXISTS (SELECT 1 FROM segment_sentences s
                                  WHERE s.segment_id = w.segment_id AND s.n = w.start_n)
                  THEN '起點的句子已不存在'
                WHEN w.end_segment_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM segment_sentences s
                                  WHERE s.segment_id = w.end_segment_id AND s.n = w.end_n)
                  THEN '終點的句子已不存在'
                ELSE '起點已在終點之後'
              END AS why
         FROM weekly_study w
         JOIN classes c ON c.id = w.class_id
         JOIN segments g ON g.id = w.segment_id
         LEFT JOIN segments ge ON ge.id = w.end_segment_id
        WHERE w.scripture_id = $1 AND w.start_n IS NOT NULL
          AND (
            NOT EXISTS (SELECT 1 FROM segment_sentences s
                         WHERE s.segment_id = w.segment_id AND s.n = w.start_n)
            OR (w.end_segment_id IS NOT NULL AND (
                 NOT EXISTS (SELECT 1 FROM segment_sentences s
                              WHERE s.segment_id = w.end_segment_id AND s.n = w.end_n)
                 OR (ge.seq, w.end_n) < (g.seq, w.start_n)))
          )`,
      [scriptureId],
    );
    if (bad.rows.length > 0) {
      throw new ImportWeeklyRangeError(
        bad.rows.map((r) => ({ className: r.name, segId: r.seg_id, why: r.why })),
      );
    }

    // 句序號還在，但可能已經指向另一句（新資料在前面多了或少了句子）：比對覆蓋前後的句首
    const shifted: { className: string; segId: string; why: string }[] = [];
    const shortX = (x: string) => `「${[...x].slice(0, 20).join('')}」`;
    for (const now of await endpointExcerpts()) {
      const was = oldEndpoints.get(now.id);
      if (!was) continue;
      for (const [label, a, b] of [
        ['起點', was.start_x, now.start_x],
        ['終點', was.end_x, now.end_x],
      ] as const) {
        if (a !== null && b !== null && a !== b) {
          shifted.push({
            className: now.name,
            segId: now.seg_id,
            why: `${label}的句序號現在對到另一句：原為${shortX(a)}，新資料為${shortX(b)}`,
          });
        }
      }
    }
    if (shifted.length > 0) throw new ImportWeeklyRangeError(shifted);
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
