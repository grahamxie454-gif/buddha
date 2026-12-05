import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { importScripture, type ImportOutcome } from '../../src/importer/run.js';
import { createTestDatabase, type TestDatabase } from '../helpers/db.js';
import {
  BOOK_TABLES,
  FIXTURE_DIR,
  contentFingerprint,
  copyScripture,
  count,
  idSnapshot,
} from '../helpers/importer.js';

function ok(o: ImportOutcome) {
  if (!o.ok) throw new Error(`預期成功，卻失敗：\n${o.errors.join('\n')}`);
  return o.report;
}
function fail(o: ImportOutcome) {
  if (o.ok) throw new Error('預期失敗，卻成功');
  return o.errors;
}

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.drop();
});
const q = <T extends Record<string, unknown> = Record<string, unknown>>(
  sql: string,
  p: unknown[] = [],
) => db.pool.query<T>(sql, p).then((r) => r.rows);

async function reset() {
  await q('TRUNCATE scriptures, users, audit_log RESTART IDENTITY CASCADE');
}

describe('迷你經典匯入：資料對映（M2-1～M2-5、M2-13）', () => {
  const src = copyScripture(FIXTURE_DIR, 'mini');
  afterAll(() => src.cleanup());
  beforeAll(async () => {
    await reset();
    ok(await importScripture(db.pool, { dataDir: src.dataDir, code: 'mini' }));
  });

  it('列數與來源一致', async () => {
    expect(await count(db.pool, 'scriptures')).toBe(1);
    expect(await count(db.pool, 'sections')).toBe(2);
    expect(await count(db.pool, 'kepan_nodes')).toBe(5);
    expect(await count(db.pool, 'segments')).toBe(3);
    expect(await count(db.pool, 'layers')).toBe(3);
    // 1.1：yuanwen+hezhu+2 講；1.2：yuanwen；Z1：yuanwen+hezhu
    expect(await count(db.pool, 'segment_layer_content')).toBe(7);
  });

  it('seq 從 1 連續、依科判先序；篇章順序在前者在前', async () => {
    const rows = await q('SELECT seg_id, seq FROM segments ORDER BY seq');
    expect(rows).toEqual([
      { seg_id: '1.1', seq: 1 },
      { seg_id: '1.2', seq: 2 },
      { seg_id: 'Z1', seq: 3 },
    ]);
  });

  it('科判節點：父子、先序、段旗標與 meta', async () => {
    const rows = await q(
      `SELECT n.node_id, p.node_id AS parent, n.sort_order, n.is_segment, n.out_of_scope, n.meta, n.start_page, s.key AS section
       FROM kepan_nodes n LEFT JOIN kepan_nodes p ON p.id = n.parent_id JOIN sections s ON s.id = n.section_id
       ORDER BY n.sort_order`,
    );
    expect(
      rows.map((r) => [r.node_id, r.parent, r.sort_order, r.is_segment, r.out_of_scope]),
    ).toEqual([
      ['1', null, 1, false, false],
      ['1.1', '1', 2, true, false],
      ['1.2', '1', 3, true, false],
      ['Z1', null, 4, true, false],
      ['Z2', null, 5, false, true],
    ]);
    const n12 = rows.find((r) => r.node_id === '1.2')!;
    expect(n12.meta).toEqual({ startOffset: 10, note: '備註' });
    expect(n12.start_page).toBe(2);
  });

  it('outOfScope 節點沒有對應的段', async () => {
    const rows = await q(
      `SELECT 1 FROM segments s JOIN kepan_nodes n ON n.id = s.node_id WHERE n.out_of_scope`,
    );
    expect(rows).toEqual([]);
  });

  it('篇章：meta 存 textBase 與該篇使用的層（含篇章專用名稱）', async () => {
    const rows = await q('SELECT key, title, sort_order, meta FROM sections ORDER BY sort_order');
    expect(rows[0]).toMatchObject({ key: 'a', title: '甲篇', sort_order: 1 });
    expect(rows[1]!.meta).toEqual({
      textBase: { works: [['W9', [1]]] },
      layers: [{ code: 'yuanwen', label: '原文（校訂本）' }, { code: 'hezhu' }],
    });
  });

  it('層：設定、聲明網址與摘要', async () => {
    const rows = await q(
      'SELECT code, kind, label, sort_order, is_public_default, work_ids, notice_url, notice_text FROM layers ORDER BY sort_order',
    );
    expect(rows.map((r) => [r.code, r.kind, r.is_public_default])).toEqual([
      ['yuanwen', 'yuanwen', true],
      ['hezhu', 'hezhu', true],
      ['jiangji', 'lecture', false],
    ]);
    expect(rows[0]).toMatchObject({
      work_ids: ['W1'],
      notice_url: 'https://example.org/notice',
      notice_text: '測試用聲明摘要。',
    });
  });

  it('內容列：單筆層 ord=0；多筆層 ord 依陣列順序；沒有該層就沒有列', async () => {
    const rows = await q(
      `SELECT s.seg_id, l.code, c.ord FROM segment_layer_content c
       JOIN segments s ON s.id = c.segment_id JOIN layers l ON l.id = c.layer_id ORDER BY s.seq, l.sort_order, c.ord`,
    );
    expect(rows.map((r) => `${r.seg_id}/${r.code}/${r.ord}`)).toEqual([
      '1.1/yuanwen/0',
      '1.1/hezhu/0',
      '1.1/jiangji/0',
      '1.1/jiangji/1',
      '1.2/yuanwen/0',
      'Z1/yuanwen/0',
      'Z1/hezhu/0',
    ]);
  });

  it('source 與來源檔相等；range、audio、title 對應；單筆層 meta 存其餘欄位', async () => {
    const f = src.readJson('segments', '1.1.json');
    const rows = await q(
      `SELECT l.code, c.ord, c.source, c.range_text, c.audio_url, c.title, c.meta FROM segment_layer_content c
       JOIN segments s ON s.id = c.segment_id JOIN layers l ON l.id = c.layer_id WHERE s.seg_id = '1.1' ORDER BY l.sort_order, c.ord`,
    );
    expect(rows[0]!.source).toEqual(f.yuanwen.source);
    expect(rows[0]).toMatchObject({
      range_text: null,
      audio_url: null,
      title: null,
      meta: { startPage: 1, endPage: 1 },
    });
    expect(rows[1]!.source).toEqual(f.hezhu.source);
    expect(rows[3]).toMatchObject({
      source: f.jiangji[1].source,
      range_text: f.jiangji[1].range,
      audio_url: f.jiangji[1].audio,
      title: f.jiangji[1].title,
    });
  });

  it('止觀段的原文與其他篇的原文來源著作各自保存', async () => {
    const rows = await q(
      `SELECT s.seg_id, c.source->>'work' AS work FROM segment_layer_content c JOIN segments s ON s.id = c.segment_id
       JOIN layers l ON l.id = c.layer_id WHERE l.code = 'yuanwen' ORDER BY s.seq`,
    );
    expect(rows.map((r) => r.work)).toEqual(['W1', 'W1', 'W9']);
  });

  it('html 已淨化（script、on*、javascript: 移除，class 保留）；plain_text 是去標記文字', async () => {
    const [r] =
      await q(`SELECT c.html, c.plain_text FROM segment_layer_content c JOIN segments s ON s.id = c.segment_id
       JOIN layers l ON l.id = c.layer_id WHERE s.seg_id = '1.2' AND l.code = 'yuanwen'`);
    expect(r!.html).not.toMatch(/script|onclick|javascript/i);
    expect(r!.plain_text).toBe('戊己庚辛連結');
    const [k] =
      await q(`SELECT c.html, c.plain_text FROM segment_layer_content c JOIN segments s ON s.id = c.segment_id
       JOIN layers l ON l.id = c.layer_id WHERE s.seg_id = '1.1' AND l.code = 'yuanwen'`);
    expect(k!.html).toContain('class="scripture-kai"');
    expect(k!.html).toContain('<span class="pg">〔P.1〕</span>');
    expect(k!.plain_text).toBe('甲乙〔P.1〕丙丁');
    const [e] = await q(`SELECT plain_text FROM segment_layer_content WHERE title LIKE '0002%'`);
    expect(e!.plain_text).toBe('講二&1');
  });

  it('寫入 imported_at 與一筆 import.run 稽核紀錄', async () => {
    const [s] = await q('SELECT imported_at FROM scriptures');
    expect(s!.imported_at).not.toBeNull();
    const log = await q(
      'SELECT action, target_type, target_id, actor_id, actor_label FROM audit_log',
    );
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      action: 'import.run',
      target_type: 'scripture',
      target_id: 'mini',
      actor_id: null,
    });
  });
});

describe('冪等與增量更新（M2-7、M2-8）', () => {
  let src: ReturnType<typeof copyScripture>;
  beforeEach(async () => {
    await reset();
    src?.cleanup();
    src = copyScripture(FIXTURE_DIR, 'mini');
  });
  afterAll(() => src?.cleanup());
  const run = (dryRun = false) =>
    importScripture(db.pool, { dataDir: src.dataDir, code: 'mini', dryRun });

  it('第二次匯入：新增 0、更新 0、刪除 0；所有書本表的列數與 id 不變', async () => {
    const first = ok(await run());
    expect(first.tables.segment_layer_content.added).toBe(7);
    const before = await idSnapshot(db.pool);
    const second = ok(await run());
    for (const t of BOOK_TABLES) {
      expect(second.tables[t], t).toMatchObject({ added: 0, updated: 0, deleted: 0 });
    }
    expect(second.tables.segment_layer_content.unchanged).toBe(7);
    expect(await idSnapshot(db.pool)).toEqual(before);
  });

  it('修改一個 hezhu.html：只有那一筆被更新，id 不變', async () => {
    ok(await run());
    const before = await idSnapshot(db.pool);
    const f = src.readJson('segments', '1.1.json');
    f.hezhu.html = '<p>改過的合註</p>';
    src.writeJson('segments/1.1.json', f);
    const r = ok(await run());
    expect(r.tables.segment_layer_content).toMatchObject({
      added: 0,
      updated: 1,
      deleted: 0,
      unchanged: 6,
    });
    for (const t of BOOK_TABLES.filter((t) => t !== 'segment_layer_content')) {
      expect(r.tables[t], t).toMatchObject({ added: 0, updated: 0, deleted: 0 });
    }
    expect(await idSnapshot(db.pool)).toEqual(before);
    const [row] =
      await q(`SELECT plain_text FROM segment_layer_content c JOIN layers l ON l.id = c.layer_id
      JOIN segments s ON s.id = c.segment_id WHERE l.code='hezhu' AND s.seg_id='1.1'`);
    expect(row!.plain_text).toBe('改過的合註');
  });

  it('只改 source、audio 或講次標題也會被偵測為更新', async () => {
    ok(await run());
    const f = src.readJson('segments', '1.1.json');
    f.jiangji[0].audio = 'https://example.org/new.mp3';
    f.yuanwen.source.version = '2';
    src.writeJson('segments/1.1.json', f);
    expect(ok(await run()).tables.segment_layer_content).toMatchObject({
      updated: 2,
      unchanged: 5,
    });
  });

  it('來源新增一筆講記、移除一段的某層：新增 1、刪除 1', async () => {
    ok(await run());
    const f = src.readJson('segments', '1.1.json');
    f.jiangji.push({ ...f.jiangji[0], title: '0003　第三講' });
    src.writeJson('segments/1.1.json', f);
    const z = src.readJson('segments', 'Z1.json');
    delete z.hezhu;
    src.writeJson('segments/Z1.json', z);
    const r = ok(await run());
    expect(r.tables.segment_layer_content).toMatchObject({ added: 1, deleted: 1, updated: 0 });
    expect(await count(db.pool, 'segment_layer_content')).toBe(7);
  });

  it('段的順序改變（互換 seq）可以匯入且 id 不變', async () => {
    ok(await run());
    const before = await q('SELECT id, seg_id FROM segments ORDER BY id');
    const k = src.readJson('kepan.json');
    const kids = k.sections[0].tree[0].children;
    kids.reverse();
    src.writeJson('kepan.json', k);
    const r = ok(await run());
    expect(r.tables.segments.updated).toBe(2);
    expect(await q('SELECT id, seg_id FROM segments ORDER BY id')).toEqual(before);
    expect((await q('SELECT seg_id FROM segments ORDER BY seq')).map((x) => x.seg_id)).toEqual([
      '1.2',
      '1.1',
      'Z1',
    ]);
  });

  it('來源移除的段（無筆記、無研討設定）被刪除，連同其內容', async () => {
    ok(await run());
    const k = src.readJson('kepan.json');
    k.sections[0].tree[0].children.pop(); // 移除 1.2
    src.writeJson('kepan.json', k);
    // 同時刪段檔，否則會因「段檔沒有對應節點」而驗證失敗
    const { rmSync } = await import('node:fs');
    rmSync(src.path('segments', '1.2.json'));
    const r = ok(await run());
    expect(r.tables.segments).toMatchObject({ deleted: 1 });
    expect(r.tables.kepan_nodes).toMatchObject({ deleted: 1 });
    expect(r.tables.segment_layer_content).toMatchObject({ deleted: 1 });
    expect(await count(db.pool, 'segments')).toBe(2);
  });

  it('後台可調的欄位（is_public_default）不會被重新匯入蓋掉', async () => {
    ok(await run());
    await q(
      `UPDATE layers SET is_public_default = false, is_enabled = false WHERE code = 'yuanwen'`,
    );
    await q(`UPDATE scriptures SET is_public = false`);
    const r = ok(await run());
    expect(r.tables.layers.updated).toBe(0);
    const [l] = await q(`SELECT is_public_default, is_enabled FROM layers WHERE code='yuanwen'`);
    expect(l).toEqual({ is_public_default: false, is_enabled: false });
  });
});

describe('驗證失敗不寫入（M2-9）', () => {
  let src: ReturnType<typeof copyScripture>;
  beforeEach(async () => {
    await reset();
    src?.cleanup();
    src = copyScripture(FIXTURE_DIR, 'mini');
  });
  afterAll(() => src?.cleanup());
  const run = () => importScripture(db.pool, { dataDir: src.dataDir, code: 'mini' });

  it('段節點缺檔', async () => {
    const { rmSync } = await import('node:fs');
    rmSync(src.path('segments', 'Z1.json'));
    const errors = fail(await run());
    expect(errors).toEqual([expect.stringContaining('Z1')]);
    expect(await count(db.pool, 'scriptures')).toBe(0);
  });

  it('檔內 id 與檔名不符', async () => {
    const f = src.readJson('segments', '1.2.json');
    f.id = '9.9';
    src.writeJson('segments/1.2.json', f);
    const errors = fail(await run());
    expect(errors.join('\n')).toMatch(/1\.2\.json.*id「9\.9」.*檔名不符/);
    expect(await count(db.pool, 'segments')).toBe(0);
  });

  it('缺 source.version', async () => {
    const f = src.readJson('segments', '1.2.json');
    delete f.yuanwen.source.version;
    src.writeJson('segments/1.2.json', f);
    const errors = fail(await run());
    expect(errors.join('\n')).toMatch(/1\.2\.json.*source 缺少 version/);
    // 該檔解析失敗，不應再重複回報「缺檔」
    expect(errors.filter((e) => e.includes('找不到段檔'))).toEqual([]);
  });

  it('缺 yuanwen、section 不符、孤兒段檔、重複節點編號：一次列出全部錯誤', async () => {
    const a = src.readJson('segments', '1.1.json');
    delete a.yuanwen;
    src.writeJson('segments/1.1.json', a);
    const b = src.readJson('segments', 'Z1.json');
    b.section = 'a';
    src.writeJson('segments/Z1.json', b);
    src.writeJson('segments/99.json', { ...src.readJson('segments', '1.2.json'), id: '99' });
    const k = src.readJson('kepan.json');
    k.sections[1].tree.push({ id: '1.1', title: '重複', level: 1 });
    src.writeJson('kepan.json', k);
    const errors = fail(await run());
    const all = errors.join('\n');
    expect(all).toMatch(/1\.1\.json.*缺少 yuanwen/);
    expect(all).toMatch(/Z1\.json.*section「a」.*「b」/);
    expect(all).toMatch(/99\.json.*沒有對應的段節點/);
    expect(all).toMatch(/節點編號重複：1\.1/);
    expect(errors.length).toBeGreaterThanOrEqual(4);
    expect(await count(db.pool, 'scriptures')).toBe(0);
  });

  it('scripture.json 與 kepan.json 的篇章對不上、層代號重複', async () => {
    const c = src.readJson('scripture.json');
    c.sections[1].key = 'zzz';
    c.layers[1].code = 'yuanwen';
    src.writeJson('scripture.json', c);
    const all = fail(await run()).join('\n');
    expect(all).toMatch(/層代號重複：yuanwen/);
    expect(all).toMatch(/缺少篇章「b」/);
    expect(all).toMatch(/篇章「zzz」在 kepan\.json 找不到/);
  });

  it('段檔 JSON 壞掉：指出檔名，其餘檔案仍照常檢查', async () => {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(src.path('segments', '1.2.json'), '{ 壞掉');
    const f = src.readJson('segments', 'Z1.json');
    delete f.yuanwen.source.work;
    src.writeJson('segments/Z1.json', f);
    const all = fail(await run()).join('\n');
    expect(all).toMatch(/1\.2\.json：不是合法的 JSON/);
    expect(all).toMatch(/Z1\.json.*source 缺少 work/);
  });

  it('scripture.json 缺必要欄位（聲明）', async () => {
    const c = src.readJson('scripture.json');
    delete c.notice;
    src.writeJson('scripture.json', c);
    expect(fail(await run()).join('\n')).toMatch(/scripture\.json：notice/);
  });

  it('找不到代號對應的目錄', async () => {
    const errors = fail(await importScripture(db.pool, { dataDir: src.dataDir, code: 'nope' }));
    expect(errors.join('\n')).toMatch(/scripture\.json：讀不到檔案/);
  });

  it('資料庫已有資料時，驗證失敗也完全不變動', async () => {
    ok(await run());
    const fp = await contentFingerprint(db.pool);
    const f = src.readJson('segments', '1.2.json');
    delete f.yuanwen.source.work;
    src.writeJson('segments/1.2.json', f);
    fail(await run());
    expect(await contentFingerprint(db.pool)).toBe(fp);
  });

  it('警告不阻擋匯入：不在篇章設定內的層、不認得的欄位', async () => {
    const z = src.readJson('segments', 'Z1.json');
    z.jiangji = [{ html: '<p>x</p>', source: { work: 'W3', version: '1' } }];
    z.mystery = 1;
    src.writeJson('segments/Z1.json', z);
    const r = ok(await run());
    expect(r.warnings.join('\n')).toMatch(/Z1\.json.*講記.*不在篇章「b」/);
    expect(r.warnings.join('\n')).toMatch(/Z1\.json.*mystery/);
  });
});

describe('被引用的段不可刪除（M2-10）', () => {
  let src: ReturnType<typeof copyScripture>;
  beforeEach(async () => {
    await reset();
    src?.cleanup();
    src = copyScripture(FIXTURE_DIR, 'mini');
    ok(await importScripture(db.pool, { dataDir: src.dataDir, code: 'mini' }));
  });
  afterAll(() => src?.cleanup());

  async function removeSegment12() {
    const k = src.readJson('kepan.json');
    k.sections[0].tree[0].children.pop();
    src.writeJson('kepan.json', k);
    const { rmSync } = await import('node:fs');
    rmSync(src.path('segments', '1.2.json'));
  }

  it('有留言引用：匯入失敗並列出該段，資料不變', async () => {
    const [u] = await q<{ id: string }>(
      `INSERT INTO users (email, display_name) VALUES ('a@example.com','甲') RETURNING id`,
    );
    const [s] = await q<{ id: string; scripture_id: string }>(
      `SELECT id, scripture_id FROM segments WHERE seg_id='1.2'`,
    );
    await q(
      `INSERT INTO comments (user_id, scripture_id, segment_id, n, excerpt, visibility, body)
       VALUES ($1,$2,$3,NULL,'','private','筆記')`,
      [u!.id, s!.scripture_id, s!.id],
    );
    await removeSegment12();
    const fp = await contentFingerprint(db.pool);
    const errors = fail(await importScripture(db.pool, { dataDir: src.dataDir, code: 'mini' }));
    expect(errors.join('\n')).toMatch(/段 1\.2（留言 1 則、本週研討設定 0 筆）/);
    expect(await contentFingerprint(db.pool)).toBe(fp);
    expect(await count(db.pool, 'comments')).toBe(1);
  });

  it('有本週研討設定引用：匯入失敗並列出該段', async () => {
    const [u] = await q<{ id: string }>(
      `INSERT INTO users (email, display_name) VALUES ('b@example.com','乙') RETURNING id`,
    );
    const [c] = await q<{ id: string }>(`INSERT INTO classes (name) VALUES ('甲班') RETURNING id`);
    const [s] = await q<{ id: string; scripture_id: string }>(
      `SELECT id, scripture_id FROM segments WHERE seg_id='1.2'`,
    );
    await q(
      `INSERT INTO weekly_study (class_id, scripture_id, segment_id, set_by) VALUES ($1,$2,$3,$4)`,
      [c!.id, s!.scripture_id, s!.id, u!.id],
    );
    await removeSegment12();
    const errors = fail(await importScripture(db.pool, { dataDir: src.dataDir, code: 'mini' }));
    expect(errors.join('\n')).toMatch(/段 1\.2（留言 0 則、本週研討設定 1 筆）/);
    expect(await count(db.pool, 'segments')).toBe(3);
  });
});

describe('--dry-run（M2-11）', () => {
  const src = copyScripture(FIXTURE_DIR, 'mini');
  afterAll(() => src.cleanup());
  beforeEach(reset);

  it('空資料庫上試跑：報告與實際匯入相同，但資料庫沒有任何變動', async () => {
    const dry = ok(
      await importScripture(db.pool, { dataDir: src.dataDir, code: 'mini', dryRun: true }),
    );
    expect(dry.dryRun).toBe(true);
    expect(dry.tables.segments.added).toBe(3);
    for (const t of [...BOOK_TABLES, 'audit_log']) expect(await count(db.pool, t), t).toBe(0);
    const real = ok(await importScripture(db.pool, { dataDir: src.dataDir, code: 'mini' }));
    expect({ ...real, dryRun: true }).toEqual(dry);
  });

  it('已匯入後試跑：報告顯示會更新的筆數，但不寫入、不加稽核紀錄', async () => {
    ok(await importScripture(db.pool, { dataDir: src.dataDir, code: 'mini' }));
    const copy = copyScripture(FIXTURE_DIR, 'mini');
    try {
      const f = copy.readJson('segments', '1.1.json');
      f.hezhu.html = '<p>新</p>';
      copy.writeJson('segments/1.1.json', f);
      const fp = await contentFingerprint(db.pool);
      const dry = ok(
        await importScripture(db.pool, { dataDir: copy.dataDir, code: 'mini', dryRun: true }),
      );
      expect(dry.tables.segment_layer_content.updated).toBe(1);
      expect(await contentFingerprint(db.pool)).toBe(fp);
    } finally {
      copy.cleanup();
    }
  });
});
