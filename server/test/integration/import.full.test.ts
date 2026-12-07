import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { plainText } from '../../src/importer/sanitize.js';
import { importScripture, type ImportOutcome } from '../../src/importer/run.js';
import { createTestDatabase, type TestDatabase } from '../helpers/db.js';
import {
  BOOK_TABLES,
  REAL_DATA_DIR,
  copyScripture,
  count,
  idSnapshot,
} from '../helpers/importer.js';

/** 真實資料 data/lamrim 的完整匯入。期望值全部從來源檔動態計算，不寫死。 */

const LAMRIM = join(REAL_DATA_DIR, 'lamrim');
type Node = { id: string; segment?: boolean; outOfScope?: boolean; children?: Node[] };
type Item = { html: string; source: unknown; title?: string; range?: string; audio?: string };
type SegFile = Record<string, unknown> & { id: string; section: string };

const kepan = JSON.parse(readFileSync(join(LAMRIM, 'kepan.json'), 'utf8')) as {
  sections: { key: string; tree: Node[] }[];
};
const segFiles = readdirSync(join(LAMRIM, 'segments'))
  .filter((f) => f.endsWith('.json'))
  .sort();
const segs = new Map<string, SegFile>(
  segFiles.map((f) => [
    f.slice(0, -5),
    JSON.parse(readFileSync(join(LAMRIM, 'segments', f), 'utf8')),
  ]),
);

// 獨立於匯入程式的先序走訪
const preorder: { node: Node; section: string }[] = [];
const walk = (list: Node[], section: string) => {
  for (const n of list) {
    preorder.push({ node: n, section });
    walk(n.children ?? [], section);
  }
};
for (const s of kepan.sections) walk(s.tree, s.key);
const segmentNodes = preorder.filter((x) => x.node.segment && !x.node.outOfScope);
const LAYERS = ['yuanwen', 'fazun', 'hezhu', 'jiangji', 'fengshan', 'ghmy', 'zhenru'];
const items = (f: SegFile, k: string): Item[] => {
  const v = f[k];
  return v === undefined ? [] : Array.isArray(v) ? (v as Item[]) : [v as Item];
};

function ok(o: ImportOutcome) {
  if (!o.ok) throw new Error(`預期成功，卻失敗：\n${o.errors.join('\n')}`);
  return o.report;
}
function fail(o: ImportOutcome) {
  if (o.ok) throw new Error('預期失敗，卻成功');
  return o.errors;
}

let db: TestDatabase;
let first: ReturnType<typeof ok>;
beforeAll(async () => {
  db = await createTestDatabase();
  first = ok(await importScripture(db.pool, { dataDir: REAL_DATA_DIR, code: 'lamrim' }));
}, 120_000);
afterAll(async () => {
  await db.drop();
});
const q = <T extends Record<string, unknown> = Record<string, unknown>>(
  sql: string,
  p: unknown[] = [],
) => db.pool.query<T>(sql, p).then((r) => r.rows);

describe('匯入 data/lamrim（M2-1～M2-5、M2-12）', () => {
  it('M2-1 列數與來源一致', async () => {
    expect(await count(db.pool, 'scriptures')).toBe(1);
    expect((await q('SELECT code FROM scriptures'))[0]!.code).toBe('lamrim');
    expect((await q('SELECT key FROM sections ORDER BY sort_order')).map((r) => r.key)).toEqual(
      kepan.sections.map((s) => s.key),
    );
    expect(await count(db.pool, 'segments')).toBe(segFiles.length);
    expect(await count(db.pool, 'segments')).toBe(segmentNodes.length);
    expect(await count(db.pool, 'kepan_nodes')).toBe(preorder.length);
    expect(await count(db.pool, 'layers')).toBe(7);
    // 規格寫的現況數字（資料更新時請連同規格一起改）
    expect([segFiles.length, preorder.length]).toEqual([426, 646]);
    const per = await q(
      'SELECT s.key, count(*)::int AS n FROM segments g JOIN sections s ON s.id = g.section_id GROUP BY s.key ORDER BY s.key',
    );
    for (const s of kepan.sections) {
      const expected = segmentNodes.filter((x) => x.section === s.key).length;
      expect(per.find((r) => r.key === s.key)!.n).toBe(expected);
    }
  });

  it('M2-2 seg_id 與檔名一致，seq 自 1 連續，順序等於科判先序，篇章依道次排列', async () => {
    const rows = await q<{ seg_id: string; seq: number }>(
      'SELECT seg_id, seq FROM segments ORDER BY seq',
    );
    expect(rows.map((r) => r.seq)).toEqual(rows.map((_, i) => i + 1));
    expect(rows.map((r) => r.seg_id)).toEqual(segmentNodes.map((x) => x.node.id));
    expect(new Set(rows.map((r) => r.seg_id))).toEqual(new Set(segs.keys()));
    for (const id of ['0', '1.1', 'Z1', 'Z6.1.2.2.2.1.2.1.1.1'])
      expect(rows.map((r) => r.seg_id)).toContain(id);
    const secs = await q<{ key: string }>(
      'SELECT s.key FROM segments g JOIN sections s ON s.id = g.section_id ORDER BY g.seq',
    );
    // 同一篇章的段相鄰，篇章依道次排列
    const order = secs.map((r) => r.key).filter((k, i, all) => k !== all[i - 1]);
    expect(order).toEqual(['daoqian', 'xiashi', 'zhongshi', 'shangshi', 'zhiguan', 'fulu']);
    // 頁碼取自段檔
    const pages = await q('SELECT seg_id, start_page, end_page FROM segments');
    for (const p of pages) {
      const f = segs.get(p.seg_id as string)! as unknown as { startPage: number; endPage: number };
      expect([p.start_page, p.end_page]).toEqual([f.startPage, f.endPage]);
    }
  });

  it('M2-3 outOfScope 節點（若有）非段、沒有段列', async () => {
    // ADR 0064：原文補齊到 P.560 後，現行資料已沒有 outOfScope 節點；機制仍保留給日後新增的經典
    const oos = preorder.filter((x) => x.node.outOfScope).map((x) => x.node.id);
    const rows = await q<{ node_id: string; is_segment: boolean }>(
      'SELECT node_id, is_segment FROM kepan_nodes WHERE out_of_scope',
    );
    expect(rows.map((r) => r.node_id).sort()).toEqual([...oos].sort());
    expect(rows.every((r) => !r.is_segment)).toBe(true);
    expect(
      await q(
        'SELECT 1 FROM segments g JOIN kepan_nodes n ON n.id = g.node_id WHERE n.out_of_scope',
      ),
    ).toEqual([]);
    expect(await count(db.pool, 'segments')).toBe(segmentNodes.length);
  });

  it('科判先序與父子關係與 kepan.json 一致', async () => {
    const rows = await q<{ node_id: string; parent: string | null; sort_order: number }>(
      `SELECT n.node_id, p.node_id AS parent, n.sort_order FROM kepan_nodes n LEFT JOIN kepan_nodes p ON p.id = n.parent_id ORDER BY n.sort_order`,
    );
    expect(rows.map((r) => r.node_id)).toEqual(preorder.map((x) => x.node.id));
    const parentOf = new Map<string, string | null>();
    const link = (list: Node[], parent: string | null) => {
      for (const n of list) {
        parentOf.set(n.id, parent);
        link(n.children ?? [], n.id);
      }
    };
    for (const s of kepan.sections) link(s.tree, null);
    for (const r of rows) expect(r.parent, r.node_id).toBe(parentOf.get(r.node_id));
  });

  it('M2-4 內容列數與來源一致；沒有該層就沒有空列', async () => {
    let total = 0;
    for (const layer of LAYERS) {
      let rows = 0;
      let segsWith = 0;
      for (const f of segs.values()) {
        const n = items(f, layer).length;
        rows += n;
        if (n > 0) segsWith++;
      }
      total += rows;
      const got = await q<{ rows: number; segs: number }>(
        `SELECT count(*)::int AS rows, count(DISTINCT c.segment_id)::int AS segs FROM segment_layer_content c
         JOIN layers l ON l.id = c.layer_id WHERE l.code = $1`,
        [layer],
      );
      expect([layer, got[0]!.rows, got[0]!.segs]).toEqual([layer, rows, segsWith]);
    }
    expect(await count(db.pool, 'segment_layer_content')).toBe(total);
    // 每段都有 yuanwen，且單筆層 ord 都是 0
    expect(
      (
        await q(
          `SELECT 1 FROM segments g WHERE NOT EXISTS (SELECT 1 FROM segment_layer_content c JOIN layers l ON l.id=c.layer_id
           WHERE c.segment_id = g.id AND l.code = 'yuanwen')`,
        )
      ).length,
    ).toBe(0);
    expect(
      await q(
        `SELECT 1 FROM segment_layer_content c JOIN layers l ON l.id=c.layer_id WHERE l.code IN ('yuanwen','fazun','hezhu') AND c.ord <> 0`,
      ),
    ).toEqual([]);
    expect(
      await q(`SELECT 1 FROM segment_layer_content WHERE html = '' OR plain_text = ''`),
    ).toEqual([]);
  });

  it('M2-4 多筆層的 ord 依陣列順序', async () => {
    const rows = await q<{ seg_id: string; code: string; ord: number; title: string }>(
      `SELECT g.seg_id, l.code, c.ord, c.title FROM segment_layer_content c JOIN segments g ON g.id = c.segment_id
       JOIN layers l ON l.id = c.layer_id WHERE l.kind = 'lecture'`,
    );
    for (const r of rows) {
      const arr = items(segs.get(r.seg_id)!, r.code);
      expect(arr[r.ord]!.title, `${r.seg_id} ${r.code} ${r.ord}`).toBe(r.title);
    }
  });

  it('M2-5 source、range、audio 與來源檔相等；止觀段原文（校訂本）與法尊原譯來源著作不同', async () => {
    const rows = await q<{
      seg_id: string;
      code: string;
      ord: number;
      source: unknown;
      range_text: string | null;
      audio_url: string | null;
    }>(
      `SELECT g.seg_id, l.code, c.ord, c.source, c.range_text, c.audio_url FROM segment_layer_content c
       JOIN segments g ON g.id = c.segment_id JOIN layers l ON l.id = c.layer_id`,
    );
    for (const r of rows) {
      const it = items(segs.get(r.seg_id)!, r.code)[r.ord]!;
      expect(r.source, `${r.seg_id} ${r.code}`).toEqual(it.source);
      expect(r.range_text).toBe((it.range ?? '') || null);
      expect(r.audio_url).toBe((it.audio ?? '') || null);
    }
    const z1 = rows.filter((r) => r.seg_id === 'Z1');
    const work = (code: string) =>
      (z1.find((r) => r.code === code)!.source as { work: string }).work;
    expect(work('yuanwen')).not.toBe(work('fazun'));
    expect(work('fazun')).toBe('B000026');
    expect(work('yuanwen')).toContain('B000083');
  });

  it('M2-6 資料庫中每筆內容的純文字與來源完全相同；class 與頁碼標記保留', async () => {
    const rows = await q<{
      seg_id: string;
      code: string;
      ord: number;
      html: string;
      plain_text: string;
    }>(
      `SELECT g.seg_id, l.code, c.ord, c.html, c.plain_text FROM segment_layer_content c
       JOIN segments g ON g.id = c.segment_id JOIN layers l ON l.id = c.layer_id`,
    );
    let withKai = 0;
    let withBa = 0;
    let withPg = 0;
    for (const r of rows) {
      const src = items(segs.get(r.seg_id)!, r.code)[r.ord]!.html;
      expect(r.plain_text, `${r.seg_id} ${r.code}`).toBe(plainText(src));
      expect(plainText(r.html)).toBe(plainText(src));
      if (r.html.includes('scripture-kai')) withKai++;
      if (r.html.includes('supannotation-ba')) withBa++;
      if (r.html.includes('<span class="pg">〔P.')) withPg++;
    }
    expect(withKai).toBeGreaterThan(0);
    expect(withBa).toBeGreaterThan(0);
    expect(withPg).toBeGreaterThan(0);
  });

  it('M2-12 build_report.json 的 missing 為空；報告列出各層有內容的段數', () => {
    const br = JSON.parse(readFileSync(join(LAMRIM, 'build_report.json'), 'utf8')) as {
      missing: unknown[];
    };
    expect(br.missing).toEqual([]);
    expect(first.warnings.filter((w) => w.includes('missing'))).toEqual([]);
    for (const layer of LAYERS) {
      const expected = [...segs.values()].filter((f) => items(f, layer).length > 0).length;
      expect(first.coverage.find((c) => c.code === layer)!.segments, layer).toBe(expected);
    }
  });

  it('層設定：標籤、聲明網址與摘要、著作編號', async () => {
    const rows = await q<{
      code: string;
      label: string;
      notice_url: string;
      notice_text: string;
      work_ids: string[];
    }>('SELECT code, label, notice_url, notice_text, work_ids FROM layers ORDER BY sort_order');
    expect(rows.map((r) => r.code)).toEqual(LAYERS);
    expect(rows.find((r) => r.code === 'jiangji')!.label).toBe('日常老和尚講記（手抄稿）');
    expect(rows.find((r) => r.code === 'fengshan')!.label).toBe('鳳山寺版講記（手抄稿）');
    expect(rows.find((r) => r.code === 'zhenru')!.label).toBe('真如老師廣論止觀初探');
    for (const r of rows) {
      expect(r.notice_url).toBe('https://amec.amrtf.org/copyright');
      expect(r.notice_text.length).toBeGreaterThan(10);
      expect(r.work_ids.length).toBeGreaterThan(0);
    }
    const sec = await q<{ key: string; meta: { layers: { code: string; label?: string }[] } }>(
      'SELECT key, meta FROM sections',
    );
    const layersOf = (k: string) => sec.find((s) => s.key === k)!.meta.layers.map((l) => l.code);
    expect(layersOf('daoqian')).toEqual(['yuanwen', 'hezhu', 'jiangji', 'fengshan', 'ghmy']);
    expect(layersOf('xiashi')).toEqual(['yuanwen', 'hezhu', 'jiangji', 'fengshan']);
    expect(layersOf('zhongshi')).toEqual(['yuanwen', 'jiangji', 'fengshan']);
    expect(layersOf('shangshi')).toEqual(['yuanwen', 'jiangji']);
    expect(layersOf('zhiguan')).toEqual(['yuanwen', 'fazun', 'hezhu', 'jiangji', 'zhenru']);
    expect(sec.find((s) => s.key === 'zhiguan')!.meta.layers[0]!.label).toBe('原文（校訂本）');
  });

  it('M2-13 寫入 imported_at 與一筆 import.run 稽核紀錄', async () => {
    expect((await q('SELECT imported_at FROM scriptures'))[0]!.imported_at).not.toBeNull();
    const log = await q('SELECT action, target_id, detail FROM audit_log');
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ action: 'import.run', target_id: 'lamrim' });
  });
});

describe('整套資料的冪等與增量（M2-7、M2-8、M2-11）', () => {
  it('M2-7 連續執行第二次：新增 0、更新 0、刪除 0，列數與 id 不變', async () => {
    const before = await idSnapshot(db.pool);
    const second = ok(await importScripture(db.pool, { dataDir: REAL_DATA_DIR, code: 'lamrim' }));
    for (const t of BOOK_TABLES)
      expect(second.tables[t], t).toMatchObject({ added: 0, updated: 0, deleted: 0 });
    expect(second.tables.segment_layer_content.unchanged).toBe(
      first.tables.segment_layer_content.added,
    );
    expect(await idSnapshot(db.pool)).toEqual(before);
  });

  it('M2-8 / M2-11 修改一個 hezhu.html：試跑顯示更新 1 且不寫入；正式匯入只更新那一筆', async () => {
    const src = copyScripture(REAL_DATA_DIR, 'lamrim');
    try {
      const f = src.readJson('segments', '1.1.json');
      f.hezhu.html = f.hezhu.html + '<p>新增一句</p>';
      src.writeJson('segments/1.1.json', f);
      const before = await idSnapshot(db.pool);

      const dry = ok(
        await importScripture(db.pool, { dataDir: src.dataDir, code: 'lamrim', dryRun: true }),
      );
      expect(dry.dryRun).toBe(true);
      expect(dry.tables.segment_layer_content.updated).toBe(1);
      const [row] = await q(
        `SELECT plain_text FROM segment_layer_content c JOIN segments g ON g.id=c.segment_id JOIN layers l ON l.id=c.layer_id WHERE g.seg_id='1.1' AND l.code='hezhu'`,
      );
      expect(String(row!.plain_text)).not.toContain('新增一句');
      expect(await count(db.pool, 'audit_log')).toBe(2);

      const real = ok(await importScripture(db.pool, { dataDir: src.dataDir, code: 'lamrim' }));
      expect(real.tables.segment_layer_content).toMatchObject({ added: 0, updated: 1, deleted: 0 });
      for (const t of BOOK_TABLES.filter((t) => t !== 'segment_layer_content'))
        expect(real.tables[t], t).toMatchObject({ added: 0, updated: 0, deleted: 0 });
      expect(await idSnapshot(db.pool)).toEqual(before);
    } finally {
      src.cleanup();
    }
  });
});

describe('真實資料上的驗證失敗不寫入（M2-9）', () => {
  async function freshDb() {
    const d = await createTestDatabase();
    return d;
  }
  it.each([
    [
      '刪掉某段節點的檔案',
      (s: ReturnType<typeof copyScripture>) => rmSync(s.path('segments', '1.2.1.json')),
      /1\.2\.1\.json.*找不到段檔/,
    ],
    [
      '檔內 id 與檔名不符',
      (s: ReturnType<typeof copyScripture>) => {
        const f = s.readJson('segments', 'Z2.json');
        f.id = 'Z2x';
        s.writeJson('segments/Z2.json', f);
      },
      /Z2\.json.*id「Z2x」.*檔名不符/,
    ],
    [
      '缺 source.version',
      (s: ReturnType<typeof copyScripture>) => {
        const f = s.readJson('segments', '1.1.json');
        delete f.hezhu.source.version;
        s.writeJson('segments/1.1.json', f);
      },
      /1\.1\.json.*hezhu.*source 缺少 version/,
    ],
  ])('%s', async (_name, mutate, pattern) => {
    const d = await freshDb();
    const src = copyScripture(REAL_DATA_DIR, 'lamrim');
    try {
      mutate(src);
      const errors = fail(await importScripture(d.pool, { dataDir: src.dataDir, code: 'lamrim' }));
      expect(errors.join('\n')).toMatch(pattern);
      for (const t of [...BOOK_TABLES, 'audit_log']) expect(await count(d.pool, t), t).toBe(0);
    } finally {
      src.cleanup();
      await d.drop();
    }
  });
});
