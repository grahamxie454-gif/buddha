import type pg from 'pg';
import type { CatalogRows } from '../../services/catalog.js';

type Db = Pick<pg.Pool, 'query'>;

export interface ScriptureCard {
  id: number;
  code: string;
  title: string;
  shortTitle: string | null;
  sectionTitles: string[];
  segmentCount: number;
}

export interface LayerRow {
  id: number;
  code: string;
  kind: 'yuanwen' | 'fazun' | 'hezhu' | 'lecture';
  label: string;
  sortOrder: number;
  isEnabled: boolean;
  isPublicDefault: boolean;
  sourceTitle: string | null;
  noticeUrl: string | null;
  noticeText: string | null;
}

export interface ContentRow {
  id: number;
  layerId: number;
  ord: number;
  title: string | null;
  rangeText: string | null;
  audioUrl: string | null;
  html: string;
  source: Record<string, unknown>;
}

export interface LayerSize {
  layerId: number;
  count: number;
  bytes: number;
}

/** 公開經典的卡片資料（入口頁）。 */
export async function listPublicScriptures(db: Db): Promise<ScriptureCard[]> {
  const { rows } = await db.query<{
    id: string;
    code: string;
    title: string;
    short_title: string | null;
    sections: string[] | null;
    segments: string;
  }>(
    `SELECT s.id, s.code, s.title, s.short_title,
            (SELECT array_agg(x.title ORDER BY x.sort_order) FROM sections x WHERE x.scripture_id = s.id) AS sections,
            (SELECT count(*) FROM segments g WHERE g.scripture_id = s.id) AS segments
       FROM scriptures s
      WHERE s.is_public
      ORDER BY s.sort_order, s.id`,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    code: r.code,
    title: r.title,
    shortTitle: r.short_title,
    sectionTitles: r.sections ?? [],
    segmentCount: Number(r.segments),
  }));
}

/** 指定代號的經典（含是否公開）；不存在回 null。 */
export async function loadCatalogRows(db: Db, code: string): Promise<CatalogRows | null> {
  const sc = (
    await db.query<{
      id: string;
      code: string;
      title: string;
      short_title: string | null;
      is_public: boolean;
    }>('SELECT id, code, title, short_title, is_public FROM scriptures WHERE code = $1', [code])
  ).rows[0];
  if (!sc) return null;
  const scriptureId = Number(sc.id);
  const [sections, nodes, segments, presence] = await Promise.all([
    db.query<{ id: string; key: string; title: string; sort_order: number; meta: unknown }>(
      'SELECT id, key, title, sort_order, meta FROM sections WHERE scripture_id = $1',
      [scriptureId],
    ),
    db.query<{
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
    }>(
      `SELECT id, node_id, parent_id, section_id, level, title, sort_order, start_page, is_segment, out_of_scope
         FROM kepan_nodes WHERE scripture_id = $1 ORDER BY sort_order`,
      [scriptureId],
    ),
    db.query<{
      id: string;
      seg_id: string;
      section_id: string;
      node_id: string;
      title: string;
      start_page: number | null;
      end_page: number | null;
      seq: number;
    }>(
      `SELECT id, seg_id, section_id, node_id, title, start_page, end_page, seq
         FROM segments WHERE scripture_id = $1 ORDER BY seq`,
      [scriptureId],
    ),
    db.query<{ segment_id: string; code: string; n: string }>(
      `SELECT c.segment_id, l.code, count(*) AS n
         FROM segment_layer_content c
         JOIN layers l ON l.id = c.layer_id
         JOIN segments g ON g.id = c.segment_id
        WHERE g.scripture_id = $1
        GROUP BY c.segment_id, l.code`,
      [scriptureId],
    ),
  ]);
  return {
    scripture: {
      id: scriptureId,
      code: sc.code,
      title: sc.title,
      shortTitle: sc.short_title,
      isPublic: sc.is_public,
    },
    sections: sections.rows.map((r) => ({
      id: Number(r.id),
      key: r.key,
      title: r.title,
      sortOrder: r.sort_order,
      meta: (r.meta ?? {}) as Record<string, unknown>,
    })),
    nodes: nodes.rows.map((r) => ({
      id: Number(r.id),
      nodeId: r.node_id,
      parentId: r.parent_id === null ? null : Number(r.parent_id),
      sectionId: Number(r.section_id),
      level: r.level,
      title: r.title,
      sortOrder: r.sort_order,
      startPage: r.start_page,
      isSegment: r.is_segment,
      outOfScope: r.out_of_scope,
    })),
    segments: segments.rows.map((r) => ({
      id: Number(r.id),
      segId: r.seg_id,
      sectionId: Number(r.section_id),
      nodeId: Number(r.node_id),
      title: r.title,
      startPage: r.start_page,
      endPage: r.end_page,
      seq: r.seq,
    })),
    presence: presence.rows.map((r) => ({
      segmentId: Number(r.segment_id),
      layerCode: r.code,
      count: Number(r.n),
    })),
  };
}

/** 經典的全部層（含停用者，由呼叫端依可見規則過濾）。 */
export async function listLayers(db: Db, scriptureId: number): Promise<LayerRow[]> {
  const { rows } = await db.query<{
    id: string;
    code: string;
    kind: LayerRow['kind'];
    label: string;
    sort_order: number;
    is_enabled: boolean;
    is_public_default: boolean;
    source_title: string | null;
    notice_url: string | null;
    notice_text: string | null;
  }>(
    `SELECT id, code, kind, label, sort_order, is_enabled, is_public_default, source_title, notice_url, notice_text
       FROM layers WHERE scripture_id = $1 ORDER BY sort_order, id`,
    [scriptureId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    code: r.code,
    kind: r.kind,
    label: r.label,
    sortOrder: r.sort_order,
    isEnabled: r.is_enabled,
    isPublicDefault: r.is_public_default,
    sourceTitle: r.source_title,
    noticeUrl: r.notice_url,
    noticeText: r.notice_text,
  }));
}

/** 某段各層的筆數與 HTML 位元組數（決定哪些層內嵌、哪些層延後載入）。 */
export async function layerSizes(db: Db, segmentId: number): Promise<LayerSize[]> {
  const { rows } = await db.query<{ layer_id: string; n: string; bytes: string }>(
    `SELECT layer_id, count(*) AS n, sum(octet_length(html)) AS bytes
       FROM segment_layer_content WHERE segment_id = $1 GROUP BY layer_id`,
    [segmentId],
  );
  return rows.map((r) => ({
    layerId: Number(r.layer_id),
    count: Number(r.n),
    bytes: Number(r.bytes),
  }));
}

/** 某段指定各層的內容，依層與 ord 排序。 */
export async function loadContent(
  db: Db,
  segmentId: number,
  layerIds: number[],
): Promise<ContentRow[]> {
  if (layerIds.length === 0) return [];
  const { rows } = await db.query<{
    id: string;
    layer_id: string;
    ord: number;
    title: string | null;
    range_text: string | null;
    audio_url: string | null;
    html: string;
    source: unknown;
  }>(
    `SELECT id, layer_id, ord, coalesce(meta->>'outlineOriginalTitle',title) AS title, range_text, audio_url, html, source
       FROM segment_layer_content
      WHERE segment_id = $1 AND layer_id = ANY($2::bigint[])
      ORDER BY layer_id, ord`,
    [segmentId, layerIds],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    layerId: Number(r.layer_id),
    ord: r.ord,
    title: r.title,
    rangeText: r.range_text,
    audioUrl: r.audio_url,
    html: r.html,
    source: (r.source ?? {}) as Record<string, unknown>,
  }));
}

/** 講記一講的播放資訊（不含內文）：音檔與時間區塊，供底部播放列使用（ADR 0046）。 */
export interface LectureTrack {
  ord: number;
  title: string | null;
  audioUrl: string | null;
  /** [起秒, 終秒|null, 有無文字(1/0), 引文：0 無、1 引文加其他文字、2 純引文]；匯入資料沒有時間點時為空陣列 */
  blocks: [number, number | null, number, number?][];
}

export async function loadLectureTracks(
  db: Db,
  segmentId: number,
  layerId: number,
): Promise<LectureTrack[]> {
  const { rows } = await db.query<{
    ord: number;
    title: string | null;
    audio_url: string | null;
    blocks: unknown;
  }>(
    `SELECT ord, coalesce(meta->>'outlineOriginalTitle',title) AS title, audio_url, meta->'blocks' AS blocks
       FROM segment_layer_content
      WHERE segment_id = $1 AND layer_id = $2
      ORDER BY ord`,
    [segmentId, layerId],
  );
  return rows.map((r) => ({
    ord: r.ord,
    title: r.title,
    audioUrl: r.audio_url,
    blocks: Array.isArray(r.blocks) ? (r.blocks as LectureTrack['blocks']) : [],
  }));
}
