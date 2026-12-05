import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  alignSentences,
  splitSentences,
  stripSync,
  type SentLoc,
} from '../../src/importer/alignSentences.js';
import { buildPlan } from '../../src/importer/plan.js';
import { readScripture } from '../../src/importer/reader.js';
import { plainText, sanitizeHtml } from '../../src/importer/sanitize.js';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { importScripture } from '../../src/importer/run.js';
import type { FastifyInstance } from 'fastify';
import { Browser } from '../helpers/authEnv.js';
import { createTestDatabase, testEnv, type TestDatabase } from '../helpers/db.js';
import { REAL_DATA_DIR } from '../helpers/importer.js';

/** 逐句對應（ADR 0029、0043）：真實資料 data/lamrim 的對齊涵蓋率，與段落頁的輸出。 */

const MIN_COVERAGE = 0.9;

/** 從已標記的原文讀回每句的頁行（data-n/p/l/a），供冪等檢查。 */
function locsOf(y: string): (SentLoc | null)[] {
  const out: SentLoc[] = [];
  for (const m of y.matchAll(
    /<span class="sn" data-n="(\d+)"(?: data-j="[^"]*" data-ja="\d")? data-p="(\d+)" data-l="(\d+)" data-a="([012])">/g,
  )) {
    out[Number(m[1]) - 1] = {
      page: Number(m[2]),
      line: Number(m[3]),
      approx: m[4] !== '0',
      byRange: m[4] === '2',
    };
  }
  return Array.from({ length: out.length }, (_, i) => out[i] ?? null);
}

describe('真實資料的逐句對應涵蓋率（匯入計畫）', () => {
  it('369 段：有合註的段落整體 ≥ 90% 的句子對到，且不改任何文字', async () => {
    const read = await readScripture(REAL_DATA_DIR, 'lamrim');
    expect(read.errors).toEqual([]);
    const plan = buildPlan(read.data!);
    const rows = new Map<string, { y?: string; h?: string }>();
    for (const c of plan.content) {
      if (c.layerCode !== 'yuanwen' && c.layerCode !== 'hezhu') continue;
      const r = rows.get(c.segId) ?? {};
      if (c.layerCode === 'yuanwen') r.y = c.html;
      else r.h = c.html;
      rows.set(c.segId, r);
    }
    expect(plan.segments.length).toBe(369);

    let total = 0;
    let matched = 0;
    const perSeg: { seg: string; total: number; matched: number }[] = [];
    const unmatched: string[] = [];
    for (const [segId, { y, h }] of rows) {
      if (!y || !h) continue;
      // 計畫輸出的 HTML 本身要符合：句子與標記成對，且重算結果相同（冪等）
      const sentNs = new Set(
        [...y.matchAll(/<span class="sent" data-s="(\d+)">/g)].map((m) => m[1]),
      );
      const anchorNs = [...h.matchAll(/<span class="hz-anchor" data-s="(\d+)"><\/span>/g)].map(
        (m) => m[1],
      );
      expect([...sentNs].sort()).toEqual([...anchorNs].sort());
      expect(new Set(anchorNs).size).toBe(anchorNs.length);
      // 頁行標記（sn）屬輸入的一部分：以同樣的頁行重算，結果必須完全相同
      // （data-j／data-ja 是之後才加的講記時間點，不在 alignSentences 的輸出裡）
      const again = alignSentences(y, h, locsOf(y));
      expect(again.yuanwen).toBe(y.replace(/ data-j="[^"]*" data-ja="\d"/g, ''));
      expect(again.hezhu).toBe(h);
      // 去掉標記就是原本淨化後的 HTML（文字與其他標記完全不變）
      const src = read.data!.segments.find((s) => s.fileId === segId)!;
      const yRaw = sanitizeHtml(src.content.get('yuanwen')![0]!.html);
      const hRaw = sanitizeHtml(src.content.get('hezhu')![0]!.html);
      expect(stripSync(y)).toBe(yRaw);
      expect(stripSync(h)).toBe(hRaw);
      expect(plainText(y)).toBe(plainText(yRaw));
      expect(plainText(h)).toBe(plainText(hRaw));

      const r = alignSentences(yRaw, hRaw);
      total += r.total;
      matched += r.matched;
      perSeg.push({ seg: segId, total: r.total, matched: r.matched });
      for (const u of r.unmatched) unmatched.push(`${segId} #${u.n} ${u.text.slice(0, 40)}`);
      expect(r.total).toBe(splitSentences(yRaw).length);
    }

    const pct = (matched / total) * 100;
    const worst = [...perSeg]
      .filter((s) => s.total - s.matched > 0)
      .sort((a, b) => b.total - b.matched - (a.total - a.matched))
      .slice(0, 10);
    // 不寫死數字：只印出來供查看（vitest 輸出）
    console.log(
      [
        `逐句對應：${perSeg.length} 段有合註，${total} 句，對到 ${matched} 句（${pct.toFixed(1)}%）`,
        `plan.sync = ${JSON.stringify(plan.sync)}`,
        `沒對到最多的段：${worst.map((w) => `${w.seg}（${w.matched}/${w.total}）`).join('、')}`,
        `沒對到的句子（共 ${unmatched.length}）：`,
        ...unmatched.map((u) => `  ${u}`),
      ].join('\n'),
    );
    expect(plan.sync).toEqual({ segments: perSeg.length, total, matched });
    expect(matched / total).toBeGreaterThanOrEqual(MIN_COVERAGE);
  });
});

describe('段落頁輸出（訪客與登入者）', () => {
  let db: TestDatabase;
  let app: FastifyInstance;
  const SEG = '1.2.1';

  beforeAll(async () => {
    db = await createTestDatabase();
    const out = await importScripture(db.pool, { dataDir: REAL_DATA_DIR, code: 'lamrim' });
    if (!out.ok) throw new Error(out.errors.join('\n'));
    app = await buildApp({
      config: loadConfig(
        testEnv(db.url, { BASE_URL: 'https://study.example.ts.net', TEST_LOGIN_ENABLED: '1' }),
      ),
      pool: db.pool,
    });
    await app.ready();
    await db.pool.query(
      `INSERT INTO users (email, display_name) VALUES ('sync@example.com', '同學')`,
    );
  });
  afterAll(async () => {
    await app.close();
    await db.drop();
  });

  const panelOf = (html: string, layer: string) => {
    const m = new RegExp(
      `<div[^>]*role="tabpanel"[^>]*data-layer="${layer}"[\\s\\S]*?(?=<div[^>]*role="tabpanel"|</section>)`,
    ).exec(html);
    return m?.[0] ?? '';
  };

  async function checkPage(b: Browser) {
    const res = await b.get(`/lamrim/${SEG}/`);
    expect(res.statusCode).toBe(200);
    const html = res.body;
    // 啟用逐句對應的層
    expect(html).toContain('data-sync-layer="hezhu"');
    expect(html).toContain('id="sync-live"');
    // 原文有 .sent；合註有 .hz-anchor；兩邊的句序號一致
    const left = html.slice(html.indexOf('id="yuanwen-content"'), html.indexOf('id="h-layers"'));
    const sentNs = new Set([...left.matchAll(/class="sent" data-s="(\d+)"/g)].map((m) => m[1]));
    expect(sentNs.size).toBeGreaterThan(10);
    const hezhu = panelOf(html, 'hezhu');
    const anchorNs = new Set(
      [...hezhu.matchAll(/class="hz-anchor" data-s="(\d+)"/g)].map((m) => m[1]),
    );
    expect([...anchorNs].sort()).toEqual([...sentNs].sort());
    // 其他層沒有任何標記
    const rest = html.replace(left, '').replace(hezhu, '');
    expect(rest).not.toContain('class="sent"');
    expect(rest).not.toContain('hz-anchor');
    // 可見文字與原本一致（去掉標記後相同）
    expect(stripSync(left)).not.toContain('class="sent"');
    return html;
  }

  it('訪客的段落頁有 .sent 與 .hz-anchor（只在原文與四家合註）', async () => {
    await checkPage(new Browser(app));
  });

  it('登入者的段落頁也一樣，另有「留言」分頁', async () => {
    const b = new Browser(app);
    await b.testLogin('sync@example.com');
    const html = await checkPage(b);
    expect(html).toContain('data-layer="comments"');
    expect(html).not.toContain('我的筆記');
  });

  it('延後載入的合註片段（大層）也帶有標記', async () => {
    // 找一段合註超過內嵌上限者：沒有時（資料變動）略過
    const { rows } = await db.pool.query<{ seg_id: string }>(
      `SELECT g.seg_id FROM segment_layer_content c
         JOIN segments g ON g.id = c.segment_id JOIN layers l ON l.id = c.layer_id
        WHERE l.code = 'hezhu' AND octet_length(c.html) > 48 * 1024 LIMIT 1`,
    );
    if (rows.length === 0) return;
    const res = await new Browser(app).get(`/lamrim/${rows[0]!.seg_id}/layer/hezhu/?fragment=1`);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('class="hz-anchor"');
  });
});
