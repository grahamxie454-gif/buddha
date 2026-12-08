import type pg from 'pg';
import { withTx, type TxClient } from '../db/tx.js';
import { importScripture } from '../importer/run.js';
import { writeAudit } from './audit.js';

/**
 * 站主調整「講次歸哪一段、段內順序」（ADR 0063）。
 * 調整先存成 layer_arrangements（每段每層一份完整清單），按「套用」才重新匯入：
 * 逐句對應與時間區塊都照新的歸段重新計算；之後每次重新匯入也會套用這些清單。
 * 規則：每一講至少要歸在一段（要換段請用「移到其他段」），否則之後就找不回來。
 */

type Pool = Pick<pg.Pool, 'connect' | 'query'>;

export interface PlacementActor {
  id: number;
  label: string;
}

export type PlacementResult<T = object> =
  ({ ok: true; message: string } & T) | { ok: false; status: 400 | 404 | 409; message: string };

class PlacementError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

export interface PlacedItem {
  work: string;
  volume: number;
  title: string;
}

export interface LayerPlacement {
  code: string;
  label: string;
  /** 有站主調整過（以調整後的清單為準） */
  arranged: boolean;
  items: (PlacedItem & { elsewhere: string[] })[];
  /** 其他段裡有、這段沒有的講次（可加入） */
  candidates: PlacedItem[];
}

export interface SegmentPlacement {
  segId: string;
  title: string;
  layers: LayerPlacement[];
}

const key = (x: { work: string; volume: number }) => `${x.work}#${x.volume}`;
const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const toInt = (v: unknown): number | null => {
  const n = typeof v === 'string' && /^\d{1,9}$/.test(v) ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : null;
};

interface Loaded {
  scriptureId: number;
  layers: { code: string; label: string }[];
  segs: { segId: string; title: string }[];
  /** `${segId}|${layer}` → 目前（含調整）的講次清單 */
  lists: Map<string, { work: string; volume: number }[]>;
  /** `${layer}|${key}` → 標題 */
  titles: Map<string, string>;
  arranged: Set<string>;
}

async function load(db: Pick<pg.Pool, 'query'>, code: string): Promise<Loaded> {
  const sc = await db.query<{ id: string }>('SELECT id FROM scriptures WHERE code = $1', [code]);
  if (!sc.rows[0]) throw new PlacementError(404, '找不到這部經書。');
  const scriptureId = Number(sc.rows[0].id);
  const layers = (
    await db.query<{ code: string; label: string }>(
      `SELECT code, label FROM layers WHERE scripture_id = $1 AND kind = 'lecture' ORDER BY sort_order`,
      [scriptureId],
    )
  ).rows;
  const segs = (
    await db.query<{ seg_id: string; title: string }>(
      'SELECT seg_id, title FROM segments WHERE scripture_id = $1 ORDER BY seq',
      [scriptureId],
    )
  ).rows.map((r) => ({ segId: r.seg_id, title: r.title }));
  const rows = (
    await db.query<{
      seg_id: string;
      layer: string;
      title: string | null;
      work: string | null;
      volume: string | null;
    }>(
      `SELECT g.seg_id, l.code AS layer, coalesce(c.meta->>'outlineOriginalTitle',c.title) AS title, c.source->>'work' AS work, c.source->>'volume' AS volume
         FROM segment_layer_content c
         JOIN segments g ON g.id = c.segment_id
         JOIN layers l ON l.id = c.layer_id
        WHERE g.scripture_id = $1 AND l.kind = 'lecture' AND NOT (c.meta ? 'outlineOriginalTitle')
        ORDER BY g.seq, l.sort_order, c.ord`,
      [scriptureId],
    )
  ).rows;
  const lists = new Map<string, { work: string; volume: number }[]>();
  const titles = new Map<string, string>();
  for (const r of rows) {
    if (!r.work || r.volume === null || !/^\d+$/.test(r.volume)) continue;
    const k = { work: r.work, volume: Number(r.volume) };
    const lk = `${r.seg_id}|${r.layer}`;
    if (!lists.has(lk)) lists.set(lk, []);
    lists.get(lk)!.push(k);
    if (r.title) titles.set(`${r.layer}|${key(k)}`, r.title);
  }
  const arranged = new Set<string>();
  const arrs = await db.query<{ seg_id: string; layer_code: string; items: unknown }>(
    'SELECT seg_id, layer_code, items FROM layer_arrangements WHERE scripture_id = $1',
    [scriptureId],
  );
  for (const a of arrs.rows) {
    const lk = `${a.seg_id}|${a.layer_code}`;
    arranged.add(lk);
    lists.set(
      lk,
      (Array.isArray(a.items) ? a.items : []).filter(
        (x): x is { work: string; volume: number } =>
          typeof x === 'object' &&
          x !== null &&
          typeof (x as { work?: unknown }).work === 'string' &&
          typeof (x as { volume?: unknown }).volume === 'number',
      ),
    );
  }
  return { scriptureId, layers, segs, lists, titles, arranged };
}

const titleOf = (l: Loaded, layer: string, k: { work: string; volume: number }) =>
  l.titles.get(`${layer}|${key(k)}`) ?? `${k.work} 第 ${k.volume} 卷`;

/** 某段的講次排列（後台顯示用）。 */
export async function getSegmentPlacement(
  db: Pick<pg.Pool, 'query'>,
  code: string,
  segId: string,
): Promise<SegmentPlacement | null> {
  let l: Loaded;
  try {
    l = await load(db, code);
  } catch (e) {
    if (e instanceof PlacementError) return null;
    throw e;
  }
  const seg = l.segs.find((s) => s.segId === segId);
  if (!seg) return null;
  const layers: LayerPlacement[] = l.layers.map((layer) => {
    const mine = l.lists.get(`${seg.segId}|${layer.code}`) ?? [];
    const here = new Set(mine.map(key));
    // 每一講還歸在哪些其他段
    const where = new Map<string, string[]>();
    for (const s of l.segs) {
      for (const k of l.lists.get(`${s.segId}|${layer.code}`) ?? []) {
        if (!where.has(key(k))) where.set(key(k), []);
        where.get(key(k))!.push(s.segId);
      }
    }
    const candidates: PlacedItem[] = [];
    const seen = new Set<string>();
    for (const [k, segIds] of where) {
      if (here.has(k) || seen.has(k)) continue;
      seen.add(k);
      const [work, vol] = k.split('#');
      if (segIds.length === 0) continue;
      candidates.push({
        work: work!,
        volume: Number(vol),
        title: titleOf(l, layer.code, { work: work!, volume: Number(vol) }),
      });
    }
    candidates.sort((a, b) => a.title.localeCompare(b.title, 'zh-Hant'));
    return {
      code: layer.code,
      label: layer.label,
      arranged: l.arranged.has(`${seg.segId}|${layer.code}`),
      items: mine.map((k) => ({
        ...k,
        title: titleOf(l, layer.code, k),
        elsewhere: (where.get(key(k)) ?? []).filter((s) => s !== seg.segId),
      })),
      candidates,
    };
  });
  return { segId: seg.segId, title: seg.title, layers };
}

export type PlacementOp = 'up' | 'down' | 'first' | 'last' | 'remove' | 'move' | 'add' | 'reset';

export const placementItemId = (layer: string, work: string, volume: number) =>
  `placement-${encodeURIComponent(layer)}-${encodeURIComponent(work)}-${volume}`;

export interface PlacementInput {
  scripture: unknown;
  seg: unknown;
  layer: unknown;
  op: unknown;
  work?: unknown;
  volume?: unknown;
  /** move：目的段 */
  target?: unknown;
}

const OPS: ReadonlySet<string> = new Set([
  'up',
  'down',
  'first',
  'last',
  'remove',
  'move',
  'add',
  'reset',
]);

async function run<T extends object>(
  pool: Pool,
  fn: (db: TxClient) => Promise<PlacementResult<T>>,
): Promise<PlacementResult<T>> {
  try {
    return await withTx(pool, fn);
  } catch (err) {
    if (err instanceof PlacementError)
      return { ok: false, status: err.status, message: err.message };
    throw err;
  }
}

/** 調整一段的講次（不重新匯入；按「套用」才生效）。 */
export function editPlacement(pool: Pool, actor: PlacementActor, input: PlacementInput) {
  return run(pool, async (db) => {
    const code = clean(input.scripture);
    const segId = clean(input.seg);
    const layerCode = clean(input.layer);
    const op = clean(input.op);
    if (!OPS.has(op)) throw new PlacementError(400, '不認得的操作。');
    const l = await load(db, code);
    await db.query('SELECT 1 FROM scriptures WHERE id = $1 FOR UPDATE', [l.scriptureId]);
    if (!l.segs.some((s) => s.segId === segId)) throw new PlacementError(404, '找不到這一段。');
    if (!l.layers.some((x) => x.code === layerCode))
      throw new PlacementError(400, '不支援這一層。');
    const listKey = `${segId}|${layerCode}`;
    const before = [...(l.lists.get(listKey) ?? [])];
    const layerKeys = (x: Loaded) => {
      const out = new Set<string>();
      for (const [lk, list] of x.lists) {
        if (lk.endsWith(`|${layerCode}`)) for (const k of list) out.add(key(k));
      }
      return out;
    };
    const universe = layerKeys(l);

    const save = async (seg: string, items: { work: string; volume: number }[]) => {
      await db.query(
        `INSERT INTO layer_arrangements (scripture_id, seg_id, layer_code, items, updated_by)
         VALUES ($1, $2, $3, $4::jsonb, $5)
         ON CONFLICT (scripture_id, seg_id, layer_code)
         DO UPDATE SET items = EXCLUDED.items, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [l.scriptureId, seg, layerCode, JSON.stringify(items), actor.id],
      );
      l.lists.set(`${seg}|${layerCode}`, items);
    };
    let message: string;
    let detail: Record<string, unknown> = { scripture: code, layer: layerCode, op };
    if (op === 'reset') {
      const del = await db.query(
        'DELETE FROM layer_arrangements WHERE scripture_id = $1 AND seg_id = $2 AND layer_code = $3',
        [l.scriptureId, segId, layerCode],
      );
      message =
        del.rowCount === 0
          ? '這一層沒有調整過。'
          : '已還原為匯入時的原始歸段（按「套用」後生效）。';
      detail = { ...detail, before: before.map(key) };
    } else {
      const work = clean(input.work);
      const volume = toInt(input.volume);
      if (!work || volume === null) throw new PlacementError(400, '請指定講次。');
      const item = { work, volume };
      const at = before.findIndex((k) => key(k) === key(item));
      const items = [...before];
      if (op === 'add') {
        if (at >= 0) throw new PlacementError(409, '這一講已經在這一段。');
        const exists = l.segs.some((s) =>
          (l.lists.get(`${s.segId}|${layerCode}`) ?? []).some((k) => key(k) === key(item)),
        );
        if (!exists) throw new PlacementError(404, '找不到這一講。');
        items.push(item);
        await save(segId, items);
        message = `已加入「${titleOf(l, layerCode, item)}」。`;
      } else {
        if (at < 0) throw new PlacementError(404, '這一段沒有這一講，請重新整理頁面。');
        if (op === 'up' || op === 'down' || op === 'first' || op === 'last') {
          const to =
            op === 'first' ? 0 : op === 'last' ? items.length - 1 : op === 'up' ? at - 1 : at + 1;
          if (to < 0 || to >= items.length || to === at) {
            message = op === 'up' || op === 'first' ? '已經在最前面。' : '已經在最後面。';
          } else {
            const moved = items.splice(at, 1)[0]!;
            items.splice(to, 0, moved);
            await save(segId, items);
            message = '已調整順序。';
          }
        } else if (op === 'remove') {
          items.splice(at, 1);
          await save(segId, items);
          message = `已從這一段移除「${titleOf(l, layerCode, item)}」。`;
        } else {
          const target = clean(input.target);
          if (!target || target === segId) throw new PlacementError(400, '請選另一段。');
          if (!l.segs.some((s) => s.segId === target))
            throw new PlacementError(404, '找不到目的段。');
          items.splice(at, 1);
          await save(segId, items);
          const tList = [...(l.lists.get(`${target}|${layerCode}`) ?? [])];
          if (!tList.some((k) => key(k) === key(item))) tList.push(item);
          await save(target, tList);
          message = `已把「${titleOf(l, layerCode, item)}」移到 ${target}。`;
          detail = { ...detail, target };
        }
        detail = { ...detail, item: key(item) };
      }
      if (op === 'add') detail = { ...detail, item: key(item) };
    }
    // 每一講至少歸在一段（含「還原」之後）：否則回滾
    const after = layerKeys(await load(db, code));
    for (const k of universe) {
      if (!after.has(k)) {
        throw new PlacementError(
          409,
          '這樣會有一講不屬於任何一段；要換段請用「移到其他段」，不要先移除。',
        );
      }
    }
    await db.query('UPDATE scriptures SET placement_dirty_at = now() WHERE id = $1', [
      l.scriptureId,
    ]);
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: 'placement.edit',
      targetType: 'segment',
      targetId: segId,
      detail,
    });
    return { ok: true as const, message };
  });
}

/** 有幾個調整還沒套用（調整的時間比最近一次匯入新）。 */
export async function pendingPlacement(db: Pick<pg.Pool, 'query'>, code: string): Promise<boolean> {
  const { rows } = await db.query<{ pending: boolean }>(
    `SELECT coalesce(placement_dirty_at > coalesce(imported_at, '-infinity'), false) AS pending
       FROM scriptures WHERE code = $1`,
    [code],
  );
  return rows[0]?.pending ?? false;
}

/** 套用：重新匯入這部經書（會用到資料目錄），逐句對應與時間區塊都重新計算。 */
export async function applyPlacement(
  pool: Pool,
  actor: PlacementActor,
  code: string,
  dataDir: string,
): Promise<PlacementResult> {
  const out = await importScripture(pool, { dataDir, code });
  if (!out.ok) {
    return { ok: false, status: 409, message: `套用失敗：${out.errors.slice(0, 3).join('；')}` };
  }
  await writeAudit(pool, {
    actorId: actor.id,
    actorLabel: actor.label,
    action: 'placement.apply',
    targetType: 'scripture',
    targetId: code,
    detail: { tables: out.report.tables, warnings: out.report.warnings.slice(0, 20) },
  });
  return { ok: true, message: '已套用，逐句對應已重新計算。' };
}
