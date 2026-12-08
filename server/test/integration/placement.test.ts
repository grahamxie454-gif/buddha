import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyArrangements } from '../../src/importer/arrange.js';
import { readScripture } from '../../src/importer/reader.js';
import { importScripture } from '../../src/importer/run.js';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { setLectureOverride } from '../../src/services/lectureFix.js';
import { SEGMENT_TITLE_N } from '../../src/services/lectureHeadings.js';
import {
  applyPlacement,
  editPlacement,
  getSegmentPlacement,
  pendingPlacement,
} from '../../src/services/placement.js';
import { createTestDatabase, testEnv, type TestDatabase } from '../helpers/db.js';
import { REAL_DATA_DIR } from '../helpers/importer.js';

/** ADR 0063：講次歸段與排序（站主在後台調整）。用真實的 lamrim 資料。 */
const A = 'Z6.2.1.3.2.1.1'; // 必須善明所破之因相：0047、0048、0049、0067
const B = 'Z6.2.1.3.2.1.2.1.1'; // 説其所欲：0050…
const W = 'B000211';

describe('applyArrangements（純函式）', () => {
  it('把一講移到另一段、調順序；其他段不動；講次池找不到的略過並警告', async () => {
    const read = await readScripture(REAL_DATA_DIR, 'lamrim');
    const data = read.data!;
    const zr = data.config.layers.find((l) => l.code === 'zhenru')!;
    const titles = (d: typeof data, seg: string) =>
      d.segments
        .find((f) => f.id === seg)!
        .content.get(zr.jsonKey)!
        .map((x) => x.title!.slice(0, 4));
    expect(titles(data, A)).toEqual(['0047', '0048', '0049', '0067']);
    const out = applyArrangements(data, [
      {
        segId: A,
        layerCode: 'zhenru',
        items: [
          { work: W, volume: 48 },
          { work: W, volume: 47 },
          { work: W, volume: 999 },
        ],
      },
      {
        segId: B,
        layerCode: 'zhenru',
        items: [
          { work: W, volume: 49 },
          { work: W, volume: 50 },
        ],
      },
      { segId: 'nope', layerCode: 'zhenru', items: [] },
      { segId: A, layerCode: 'hezhu', items: [] },
    ]);
    expect(titles(out.data, A)).toEqual(['0048', '0047']);
    expect(titles(out.data, B)).toEqual(['0049', '0050']);
    // 移進來的講次說明為「站主指定歸入本段」；原本就在這段的保留原本的說明
    const moved = out.data.segments.find((f) => f.id === B)!.content.get(zr.jsonKey)![0]!;
    expect(moved.range).toBe('（站主指定歸入本段）');
    expect(out.warnings.join('\n')).toContain('B000211#999');
    expect(out.warnings.join('\n')).toContain('nope');
    expect(out.warnings.join('\n')).toContain('hezhu');
    // 0067 在來源資料裡、卻不在任何自訂清單：警告「新講次沒顯示」；0049 只是被移去另一段，不警告
    const newItem = out.warnings.filter((w) => w.includes('有新講次'));
    expect(newItem.join('\n')).toContain('B000211#67');
    expect(newItem.join('\n')).not.toContain('B000211#49');
    // 原始資料不被改動
    expect(titles(data, A)).toEqual(['0047', '0048', '0049', '0067']);
  });
});

describe('後台調整與套用', () => {
  let db: TestDatabase;
  let actor: { id: number; label: string };

  beforeAll(async () => {
    db = await createTestDatabase();
    const out = await importScripture(db.pool, { dataDir: REAL_DATA_DIR, code: 'lamrim' });
    if (!out.ok) throw new Error(out.errors.join('\n'));
    const u = await db.pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, is_owner) VALUES ('o@example.com','站主',true) RETURNING id`,
    );
    actor = { id: Number(u.rows[0]!.id), label: '站主' };
  }, 120_000);
  afterAll(async () => {
    await db.drop();
  });

  const edit = (seg: string, op: string, extra: Record<string, unknown> = {}) =>
    editPlacement(db.pool, actor, {
      scripture: 'lamrim',
      seg,
      layer: 'zhenru',
      op,
      work: W,
      volume: 47,
      ...extra,
    });
  const titlesOf = async (seg: string) =>
    (await getSegmentPlacement(db.pool, 'lamrim', seg))!.layers
      .find((l) => l.code === 'zhenru')!
      .items.map((i) => i.title.slice(0, 4));
  const dbTitles = async (seg: string) =>
    (
      await db.pool.query<{ title: string }>(
        `SELECT c.title FROM segment_layer_content c
           JOIN segments g ON g.id = c.segment_id JOIN layers l ON l.id = c.layer_id
          WHERE g.seg_id = $1 AND l.code = 'zhenru' ORDER BY c.ord`,
        [seg],
      )
    ).rows.map((r) => r.title.slice(0, 4));

  it('一開始沒有調整：顯示匯入的歸段，沒有待套用的變更', async () => {
    expect(await titlesOf(A)).toEqual(['0047', '0048', '0049', '0067']);
    expect(await pendingPlacement(db.pool, 'lamrim')).toBe(false);
    const p = (await getSegmentPlacement(db.pool, 'lamrim', A))!;
    const zr = p.layers.find((l) => l.code === 'zhenru')!;
    expect(zr.arranged).toBe(false);
    // 0067 複習也在另外兩段
    expect(zr.items.find((i) => i.title.startsWith('0067'))!.elsewhere.length).toBeGreaterThan(0);
    // 其他段的講次可以加入，這段已有的不會出現在候選
    expect(zr.candidates.some((c) => c.title.startsWith('0050'))).toBe(true);
    expect(zr.candidates.some((c) => c.work === 'B000211' && c.volume === 47)).toBe(false);
  });

  it('上下移動、還原；到頂或到底只提示', async () => {
    expect((await edit(A, 'up')).ok).toBe(true); // 0047 已在最前面
    expect(await titlesOf(A)).toEqual(['0047', '0048', '0049', '0067']);
    expect((await edit(A, 'down')).ok).toBe(true);
    expect(await titlesOf(A)).toEqual(['0048', '0047', '0049', '0067']);
    expect(await pendingPlacement(db.pool, 'lamrim')).toBe(true);
    // 還沒套用：網站上的內容不變
    expect(await dbTitles(A)).toEqual(['0047', '0048', '0049', '0067']);
    const r = await edit(A, 'reset');
    expect(r.ok && r.message).toContain('還原');
    expect(await titlesOf(A)).toEqual(['0047', '0048', '0049', '0067']);
  });

  it('移至底端／頂端會保留其他講次相對順序，重複移到同一端不變動清單', async () => {
    expect((await edit(A, 'last')).ok).toBe(true);
    expect(await titlesOf(A)).toEqual(['0048', '0049', '0067', '0047']);
    expect((await edit(A, 'last')).ok).toBe(true);
    expect(await titlesOf(A)).toEqual(['0048', '0049', '0067', '0047']);
    expect((await edit(A, 'first')).ok).toBe(true);
    expect(await titlesOf(A)).toEqual(['0047', '0048', '0049', '0067']);
    expect((await edit(A, 'first')).ok).toBe(true);
    expect(await titlesOf(A)).toEqual(['0047', '0048', '0049', '0067']);
    expect(await dbTitles(A)).toEqual(['0047', '0048', '0049', '0067']);
    await edit(A, 'reset');
  });

  it('只剩一段有的講次不能直接移除（會找不回來）；複習那種多段都有的可以；整筆回滾', async () => {
    const r = await edit(A, 'remove');
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(await titlesOf(A)).toEqual(['0047', '0048', '0049', '0067']);
    expect((await edit(A, 'remove', { volume: 67 })).ok).toBe(true);
    expect(await titlesOf(A)).toEqual(['0047', '0048', '0049']);
    await edit(A, 'reset');
  });

  it('驗證：不認得的操作、層、段、講次；加入已在本段的講次', async () => {
    expect(await edit(A, 'fly')).toMatchObject({ ok: false, status: 400 });
    expect(await edit(A, 'up', { layer: 'hezhu' })).toMatchObject({ ok: false, status: 400 });
    expect(await edit('nope', 'up')).toMatchObject({ ok: false, status: 404 });
    expect(await edit(A, 'up', { volume: 999 })).toMatchObject({ ok: false, status: 404 });
    expect(await edit(A, 'up', { volume: 'x' })).toMatchObject({ ok: false, status: 400 });
    expect(await edit(A, 'add')).toMatchObject({ ok: false, status: 409 });
    expect(await edit(A, 'move', { target: A })).toMatchObject({ ok: false, status: 400 });
    expect(await edit(A, 'move', { target: 'nope' })).toMatchObject({ ok: false, status: 404 });
    expect(await pendingPlacement(db.pool, 'lamrim')).toBe(true); // 先前的上下移動留下了待套用標記
  });

  it('移到另一段 → 套用：講次真的換段、逐句對應照新歸段重算；重新匯入仍保留；還原後恢復', async () => {
    expect((await edit(A, 'move', { target: B })).ok).toBe(true);
    expect(await titlesOf(A)).toEqual(['0048', '0049', '0067']);
    expect((await titlesOf(B)).slice(-1)).toEqual(['0047']);
    const applied = await applyPlacement(db.pool, actor, 'lamrim', REAL_DATA_DIR);
    expect(applied.ok).toBe(true);
    expect(await pendingPlacement(db.pool, 'lamrim')).toBe(false);
    expect(await dbTitles(A)).toEqual(['0048', '0049', '0067']);
    expect((await dbTitles(B)).includes('0047')).toBe(true);
    // 移進來的講次有說明，段 B 的原文句子也參與重算（data-z 的講次序號指到新的清單）
    const y = (
      await db.pool.query<{ html: string }>(
        `SELECT c.html FROM segment_layer_content c
           JOIN segments g ON g.id = c.segment_id JOIN layers l ON l.id = c.layer_id
          WHERE g.seg_id = $1 AND l.kind = 'yuanwen'`,
        [B],
      )
    ).rows[0]!.html;
    const maxOrd = Math.max(...[...y.matchAll(/ data-z="(\d+)\./g)].map((m) => Number(m[1])));
    expect(maxOrd).toBeLessThan((await dbTitles(B)).length);
    // 之後的一般重新匯入也套用同樣的歸段
    const again = await importScripture(db.pool, { dataDir: REAL_DATA_DIR, code: 'lamrim' });
    expect(again.ok).toBe(true);
    expect(await dbTitles(A)).toEqual(['0048', '0049', '0067']);
    // 還原兩段並套用：回到原本
    await edit(A, 'reset');
    await edit(B, 'reset');
    expect((await applyPlacement(db.pool, actor, 'lamrim', REAL_DATA_DIR)).ok).toBe(true);
    expect(await dbTitles(A)).toEqual(['0047', '0048', '0049', '0067']);
    expect((await dbTitles(B)).includes('0047')).toBe(false);
  }, 120_000);

  it('人工加入講記並套用後，即使沒有自動對應也能修正本科判標題', async () => {
    expect((await edit('1.1', 'add')).ok).toBe(true);
    expect((await applyPlacement(db.pool, actor, 'lamrim', REAL_DATA_DIR)).ok).toBe(true);
    const app = await buildApp({ config: loadConfig(testEnv(db.url)), pool: db.pool });
    try {
      const initial = await app.inject({ method: 'GET', url: '/lamrim/1.1/' });
      expect(initial.statusCode).toBe(200);
      expect(initial.body).toContain('id="zr-lect-bar"');
      const row = (
        await db.pool.query<{ ord: number; blocks: number[][] }>(
          `SELECT c.ord,c.meta->'blocks' AS blocks FROM segment_layer_content c JOIN layers l ON l.id=c.layer_id JOIN segments g ON g.id=c.segment_id WHERE g.seg_id='1.1' AND l.code='zhenru' ORDER BY c.ord`,
        )
      ).rows[0]!;
      const block = row.blocks.findIndex((b) => b[2] === 1);
      expect(block).toBeGreaterThanOrEqual(0);
      expect(
        (
          await setLectureOverride(db.pool, actor, {
            scripture: 'lamrim',
            segment: '1.1',
            layer: 'zhenru',
            from: SEGMENT_TITLE_N,
            to: SEGMENT_TITLE_N,
            item: row.ord,
            block,
          })
        ).ok,
      ).toBe(true);
      const reloaded = await app.inject({ method: 'GET', url: '/lamrim/1.1/' });
      const heading = new RegExp(`<span class="sn" data-n="${SEGMENT_TITLE_N}"([^>]*)>`).exec(
        reloaded.body,
      )![1]!;
      expect(heading).toContain('data-za="2"');
      expect(heading).toContain('data-z="');
    } finally {
      await app.close();
      await edit('1.1', 'reset');
      expect((await applyPlacement(db.pool, actor, 'lamrim', REAL_DATA_DIR)).ok).toBe(true);
    }
  }, 120_000);

  it('稽核紀錄寫下每次調整與套用', async () => {
    const rows = (
      await db.pool.query<{ action: string }>(
        `SELECT action FROM audit_log WHERE action IN ('placement.edit','placement.apply')`,
      )
    ).rows.map((r) => r.action);
    expect(rows).toContain('placement.edit');
    expect(rows).toContain('placement.apply');
  });
});
