import type { FastifyInstance } from 'fastify';
import { DomUtils, parseDocument } from 'htmlparser2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '../helpers/db.js';
import { BASE_URL, FOOTER, startReaderEnv, textOf, type ReaderEnv } from '../helpers/reader.js';

/** 里程碑 3 驗收條件（docs/specs/milestones.md 3.5）。期望值從資料庫與來源動態取得。 */

interface Seg {
  id: string;
  seg_id: string;
  title: string;
  start_page: number | null;
  end_page: number | null;
  seq: number;
  section_key: string;
  section_title: string;
}

let env: ReaderEnv;
let app: FastifyInstance;
let db: TestDatabase;
let segs: Seg[];
const pages = new Map<string, string>();

const get = (url: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url, headers });

const attr = (html: string, re: RegExp) => re.exec(html)?.[1];
const hrefOf = (html: string, rel: 'prev' | 'next') =>
  attr(html, new RegExp(`<a[^>]*\\brel="${rel}"[^>]*href="([^"]+)"`)) ??
  attr(html, new RegExp(`<a[^>]*href="([^"]+)"[^>]*\\brel="${rel}"`));

function expectOriginalText(body: string, original: string, segId: string) {
  const left = DomUtils.findOne(
    (el) => el.attribs.id === 'yuanwen-content',
    parseDocument(body).children,
  )!;
  expect(left, segId).toBeTruthy();
  const heading = DomUtils.findOne((el) => 'data-segment-heading' in el.attribs, left.children)!;
  expect(heading, segId).toBeTruthy();
  DomUtils.removeElement(heading);
  // 閱讀時可加科判定位外框；移除外框後，原文的文字、標記與正文編號仍須完整保留。
  for (const anchor of DomUtils.findAll(
    (el) => el.attribs['data-outline'] === '1',
    left.children,
  )) {
    for (const child of [...anchor.children]) DomUtils.prepend(anchor, child);
    DomUtils.removeElement(anchor);
  }
  expect(DomUtils.getInnerHTML(left).trim(), segId).toBe(
    DomUtils.getInnerHTML(parseDocument(original)).trim(),
  );
}

beforeAll(async () => {
  env = await startReaderEnv();
  app = env.app;
  db = env.db;
  segs = (
    await db.pool.query<Seg>(
      `SELECT g.id, g.seg_id, g.title, g.start_page, g.end_page, g.seq,
              s.key AS section_key, s.title AS section_title
         FROM segments g JOIN sections s ON s.id = g.section_id ORDER BY g.seq`,
    )
  ).rows;
});
afterAll(async () => {
  await env.close();
});

describe('M3-1 入口 GET /（訪客）', () => {
  it('200，列出廣論卡片與頁尾，沒有登入後才有的元件', async () => {
    const res = await get('/');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('菩提道次第廣論');
    expect(res.body).toContain('href="/lamrim/"');
    expect(res.body).toContain(FOOTER);
    expect(res.body).toContain('登入');
    expect(res.body).toContain('href="/heartsutra/"');
    expect(res.body).not.toContain('我的班級');
    expect(res.body).not.toContain('本週研討');
    expect(res.body).not.toContain('尚未加入班級');
  });

  it('頁首有略過連結，主內容有 id=main；無行內 script 與事件屬性', async () => {
    const body = (await get('/')).body;
    expect(body).toMatch(/<a class="skip-link" href="#main">/);
    expect(body).toMatch(/<main id="main"/);
    expect(body).not.toMatch(/<script(?![^>]*\bsrc=)/i);
    expect(body).not.toMatch(/\son[a-z]+=/i);
  });
});

describe('M3-2 經典首頁 GET /lamrim/', () => {
  let body: string;
  beforeAll(async () => {
    body = (await get('/lamrim/')).body;
  });

  it('200、<title>、六個篇章卡片', async () => {
    expect(body).toContain('<title>菩提道次第廣論｜福智研討班</title>');
    expect(body.match(/class="section-card"/g)).toHaveLength(6);
    expect(body).toContain('展開科判');
    expect(body).toContain(FOOTER);
  });

  it('科判樹節點數與資料庫一致；段連結數一致', async () => {
    const nodes = Number((await db.pool.query('SELECT count(*) AS n FROM kepan_nodes')).rows[0].n);
    expect(body.match(/<li class="kp-node/g)).toHaveLength(nodes);
    expect(body.match(/class="kp-seg[ "]/g)).toHaveLength(segs.length);
  });

  it('預設只展開第一層：只有根節點的 details 有 open', async () => {
    const roots = Number(
      (
        await db.pool.query(
          `SELECT count(*) AS n FROM kepan_nodes p
            WHERE p.parent_id IS NULL AND EXISTS (SELECT 1 FROM kepan_nodes c WHERE c.parent_id = p.id)`,
        )
      ).rows[0].n,
    );
    expect(body.match(/<details class="kp-group"[^>]*\sopen/g)).toHaveLength(roots);
    expect(body.match(/<details class="kp-group"/g)!.length).toBeGreaterThan(roots);
  });

  it('節點可用鍵盤操作：群組是 <details><summary>，並有全部展開／收合', async () => {
    expect(body).toMatch(/<details class="kp-group"[\s\S]*?<summary class="kp-label"/);
    expect(body).toContain('data-kp-expand');
    expect(body).toContain('data-kp-collapse');
  });

  it('段節點為連結並附頁碼與科判編號；outOfScope 為灰色、不可點、註明未出版', async () => {
    expect(body).toMatch(/<a[^>]*class="kp-seg"[^>]*href="\/lamrim\/4\.1\.1\.1\/"/);
    expect(body).toMatch(/class="kp-pg">P\.\d+/);
    const oos = (
      await db.pool.query<{ node_id: string }>(
        'SELECT node_id FROM kepan_nodes WHERE out_of_scope ORDER BY sort_order',
      )
    ).rows;
    // 原文補齊到 P.560 後（ADR 0064）現行資料沒有 outOfScope 節點；有的話照舊要求灰色不可點
    expect(body.match(/<li class="kp-node kp-out"/g) ?? []).toHaveLength(oos.length);
    expect((body.match(/月光藏尚未出版/g) ?? []).length).toBeGreaterThanOrEqual(oos.length);
    for (const o of oos) {
      expect(body).not.toContain(`href="/lamrim/${o.node_id}/"`);
    }
  });

  it('有講記的段標示「有講記」；訪客沒有繼續閱讀橫幅（ADR 0069）', async () => {
    expect(body).toContain('有講記');
    expect(body).not.toContain('id="resume"');
  });

  it('/lamrim 轉址到 /lamrim/；不存在的經典 404', async () => {
    const r = await get('/lamrim');
    expect(r.statusCode).toBe(301);
    expect(r.headers.location).toBe('/lamrim/');
    expect((await get('/nope/')).statusCode).toBe(404);
    expect((await get('/nope')).statusCode).toBe(404);
  });
});

describe('M3-3／M3-4／M3-5 全部段落頁', () => {
  it('426 段（依資料庫）全部 200，左欄含原文，標題與頁碼正確', async () => {
    expect(segs.length).toBeGreaterThanOrEqual(100);
    const yuan = new Map(
      (
        await db.pool.query<{ seg_id: string; html: string }>(
          `SELECT g.seg_id, c.html FROM segment_layer_content c
             JOIN layers l ON l.id = c.layer_id AND l.code = 'yuanwen'
             JOIN segments g ON g.id = c.segment_id`,
        )
      ).rows.map((r) => [r.seg_id, r.html]),
    );
    for (const s of segs) {
      const res = await get(`/lamrim/${s.seg_id}/`);
      expect(res.statusCode, s.seg_id).toBe(200);
      pages.set(s.seg_id, res.body);
      const page = s.start_page === null ? '' : `・P.${s.start_page}`;
      expect(res.body, s.seg_id).toContain(
        `<title>${s.title}｜${s.section_title}${page}｜菩提道次第廣論｜福智研討班</title>`.replace(
          /&/g,
          '&amp;',
        ),
      );
      expectOriginalText(res.body, yuan.get(s.seg_id)!, s.seg_id);
      expect(res.body, s.seg_id).toContain(FOOTER);
      if (s.start_page !== null) expect(res.body, s.seg_id).toContain(`P.${s.start_page}`);
    }
    expect(pages.size).toBe(segs.length);
  });

  it('分享標籤：og:title／og:description／og:url／canonical／locale，不含 og:image；純 HTML 即有原文', () => {
    const s = segs.find((x) => x.seg_id === '4.1.1.1')!;
    const body = pages.get(s.seg_id)!;
    expect(body).toContain('<meta property="og:type" content="article"');
    expect(body).toContain('<meta property="og:site_name" content="福智研討班"');
    expect(body).toContain('<meta property="og:locale" content="zh_TW"');
    expect(body).toContain(`<link rel="canonical" href="${BASE_URL}/lamrim/4.1.1.1/"`);
    expect(body).toContain(`<meta property="og:url" content="${BASE_URL}/lamrim/4.1.1.1/"`);
    expect(attr(body, /<meta property="og:title" content="([^"]+)"/)).toContain(s.title);
    expect(body).not.toContain('og:image');
    for (const [segId, b] of pages) {
      const d = attr(b, /<meta property="og:description" content="([^"]*)"/)!;
      expect(d.length, segId).toBeGreaterThan(0);
      expect([...d].length, segId).toBeLessThanOrEqual(120);
      expect(d, segId).not.toMatch(/[<>]/);
      expect(attr(b, /<meta name="description" content="([^"]*)"/), segId).toBe(d);
    }
  });

  it('上一段／下一段：首尾停用、互為反向、止觀第一段接上士道最後一段、不指向 outOfScope', async () => {
    const oos = new Set(
      (
        await db.pool.query<{ node_id: string }>(
          'SELECT node_id FROM kepan_nodes WHERE out_of_scope',
        )
      ).rows.map((r) => r.node_id),
    );
    segs.forEach((s, i) => {
      const body = pages.get(s.seg_id)!;
      const prev = hrefOf(body, 'prev');
      const next = hrefOf(body, 'next');
      if (i === 0) expect(prev, s.seg_id).toBeUndefined();
      else expect(prev, s.seg_id).toBe(`/lamrim/${segs[i - 1]!.seg_id}/`);
      if (i === segs.length - 1) expect(next, s.seg_id).toBeUndefined();
      else expect(next, s.seg_id).toBe(`/lamrim/${segs[i + 1]!.seg_id}/`);
      for (const h of [prev, next]) {
        if (h) expect(oos.has(h.split('/')[2]!), `${s.seg_id} → ${h}`).toBe(false);
      }
    });
    const first = pages.get(segs[0]!.seg_id)!;
    expect(first).toContain('已是第一段');
    expect(pages.get(segs.at(-1)!.seg_id)!).toContain('已是最後段');
    const z1 = segs.findIndex((s) => s.seg_id === 'Z1');
    expect(segs[z1 - 1]!.section_key).toBe('shangshi');
    expect(hrefOf(pages.get('Z1')!, 'prev')).toBe(`/lamrim/${segs[z1 - 1]!.seg_id}/`);
  });

  it.each(['4.1.1.1', 'Z6.1.2.2.2.1.2.1.1.1'])('M3-6 麵包屑與科判樹路徑一致：%s', async (segId) => {
    const body = pages.get(segId)!;
    const { rows } = await db.pool.query<{ node_id: string; title: string }>(
      `WITH RECURSIVE up AS (
         SELECT n.* FROM kepan_nodes n WHERE n.node_id = $1
         UNION ALL SELECT p.* FROM kepan_nodes p JOIN up ON up.parent_id = p.id)
       SELECT node_id, title FROM up ORDER BY level`,
      [segId],
    );
    const ancestors = rows.slice(0, -1);
    expect(ancestors.length).toBeGreaterThan(0);
    const nav = /<nav class="crumbs"[\s\S]*?<\/nav>/.exec(body)![0];
    const hrefs = [...nav.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs).toEqual([
      '/lamrim/',
      `/lamrim/#sec-${segId.startsWith('Z') ? 'zhiguan' : 'daoqian'}`,
      ...ancestors.map((a) => `/lamrim/#n-${a.node_id}`),
    ]);
    expect(textOf(nav)).toContain(rows.at(-1)!.title);
    expect(nav).toMatch(/<span aria-current="page">/);
  });
});

describe('M3-18 404', () => {
  it('不存在的段、outOfScope、非段的中間科判、無斜線', async () => {
    const mid = (
      await db.pool.query<{ node_id: string }>(
        'SELECT node_id FROM kepan_nodes WHERE NOT is_segment AND NOT out_of_scope ORDER BY sort_order LIMIT 1',
      )
    ).rows[0]!.node_id;
    const oos = (
      await db.pool.query<{ node_id: string }>(
        'SELECT node_id FROM kepan_nodes WHERE out_of_scope ORDER BY sort_order LIMIT 1',
      )
    ).rows[0]?.node_id;
    for (const id of ['nope', mid, ...(oos ? [oos] : [])]) {
      const res = await get(`/lamrim/${id}/`);
      expect(res.statusCode, id).toBe(404);
      expect(res.body).toContain('href="/lamrim/"');
      expect(res.body).toContain(FOOTER);
      expect((await get(`/lamrim/${id}`)).statusCode, `${id} 無斜線`).toBe(404);
    }
    const r = await get('/lamrim/Z1');
    expect(r.statusCode).toBe(301);
    expect(r.headers.location).toBe('/lamrim/Z1/');
  });
});

describe('M3-8／M3-10 右欄分頁與層內容', () => {
  it('分頁有 tablist／tab／tabpanel 語意，tab 與 panel 相互對應', async () => {
    const body = pages.get('Z1')!;
    expect(body).toContain('role="tablist"');
    const tabs = [...body.matchAll(/<button[^>]*role="tab"[^>]*>/g)].map((m) => m[0]);
    expect(tabs.length).toBeGreaterThanOrEqual(5);
    for (const t of tabs) {
      const id = attr(t, /\bid="([^"]+)"/)!;
      const controls = attr(t, /aria-controls="([^"]+)"/)!;
      expect(body).toContain(`id="${controls}"`);
      expect(body).toMatch(new RegExp(`id="${controls}"[^>]*aria-labelledby="${id}"`));
    }
    expect(tabs.filter((t) => t.includes('aria-selected="true"'))).toHaveLength(1);
    expect(tabs.filter((t) => t.includes('tabindex="0"'))).toHaveLength(1);
    expect(body.match(/role="tabpanel"/g)!.length).toBe(tabs.length);
  });

  it('止觀段 Z1 的法尊原譯有內容；道前 1.1 的法尊原譯面板顯示「本段在此層沒有內容」', async () => {
    const fazun = await db.pool.query(
      `SELECT c.html FROM segment_layer_content c
         JOIN layers l ON l.id = c.layer_id AND l.code = 'fazun'
         JOIN segments g ON g.id = c.segment_id WHERE g.seg_id = 'Z1'`,
    );
    expect(fazun.rowCount).toBe(1);
    expect(pages.get('Z1')!).toContain(fazun.rows[0].html);
    const body = pages.get('1.1')!;
    const panel = /<div[^>]*id="panel-fazun"[\s\S]*?(?=<div[^>]*role="tabpanel"|<\/section>)/.exec(
      body,
    )![0];
    expect(panel).toContain('本段在此層沒有內容');
    expect(body).toMatch(/<button[^>]*class="tab is-empty"[^>]*data-layer="fazun"/);
  });

  it('講記類無內容的面板另標示「此系列沒有講到本段」', () => {
    const body = pages.get('Z1')!;
    const panel = /<div[^>]*id="panel-ghmy"[\s\S]*?(?=<div[^>]*role="tabpanel"|<\/section>)/.exec(
      body,
    )![0];
    expect(panel).toContain('此系列沒有講到本段');
  });

  it('合註面板有三家圖例', () => {
    const body = pages.get('1.1')!;
    expect(body).toContain('巴梭法王');
    expect(body).toContain('語王堅穩尊者');
    expect(body).toContain('妙音笑大師');
  });

  it('訪客在右欄末尾只有「登入以留言」，沒有「留言」「我的筆記」分頁，也沒有留言資料', () => {
    const body = pages.get('1.1')!;
    expect(body).toContain(`href="/auth/login?next=${encodeURIComponent('/lamrim/1.1/')}"`);
    expect(body).toContain('登入以留言');
    expect(body).not.toContain('我的筆記');
    expect(body).not.toMatch(/data-layer="(notes|comments)"/);
  });
});

describe('M3-15 大段的首次繪製與延後載入', () => {
  it('最大的段（0）：首頁 HTML 小於 1 MB 且 < 1 秒；講記大層改為延後載入', async () => {
    const t0 = Date.now();
    const res = await get('/lamrim/0/');
    const ms = Date.now() - t0;
    expect(res.statusCode).toBe(200);
    const bytes = Buffer.byteLength(res.body);
    console.info(`段 0 首次繪製 HTML：${(bytes / 1024).toFixed(0)} KB，${ms} ms`);
    expect(bytes).toBeLessThan(1_000_000);
    expect(ms).toBeLessThan(1000);
    expect(res.body).toMatch(/id="panel-ghmy"[^>]*data-src="\/lamrim\/0\/layer\/ghmy\/"/);
    expect(res.body.match(/<details class="lect"/g) ?? []).toHaveLength(
      0, // 講記類在 0 段都超過內嵌上限，皆延後載入
    );
  });

  it('片段端點 ?fragment=1：回傳 ghmy 全部 264 則，每則收合的 <details>，音檔 preload=none', async () => {
    const n = Number(
      (
        await db.pool.query(
          `SELECT count(*) AS n FROM segment_layer_content c
             JOIN layers l ON l.id = c.layer_id AND l.code = 'ghmy'
             JOIN segments g ON g.id = c.segment_id WHERE g.seg_id = '0'`,
        )
      ).rows[0].n,
    );
    const res = await get('/lamrim/0/layer/ghmy/?fragment=1');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.body).not.toContain('<html');
    expect(res.body.match(/<details class="lect" data-ord="\d+">/g)).toHaveLength(n);
    expect(res.body).not.toMatch(/<details class="lect"[^>]*\sopen/);
    expect(res.body).toMatch(
      /<audio[^>]*preload="none"[^>]*src="https:\/\/cdn\.amec\.amrtf\.org\//,
    );
    expect(res.body).toContain('在月光藏開啟');
    expect(res.body).toContain('月光藏〈智慧財產權聲明〉');
    expect(res.headers['x-robots-tag']).toBe('noindex');
  });

  it('不帶 fragment 的同一路徑是完整獨立頁（無 JS 備援），含頁尾', async () => {
    const res = await get('/lamrim/Z1/layer/zhenru/');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<html lang="zh-Hant">');
    expect(res.body).toContain(FOOTER);
  });

  it('YouTube 連結不當作音檔：只有 cdn.amec.amrtf.org 用 <audio>，其餘為連結', async () => {
    // 止觀初探多數講有 mp3（ADR 0065）；只有 YouTube 的那一講（0096）仍是連結
    const res = await get('/lamrim/Z6.2.1.3.2.1.2.1.2.1.3/layer/zhenru/?fragment=1');
    expect(res.body).toContain('youtu.be');
    expect(res.body).not.toMatch(/<audio[^>]*youtu/);
    expect(res.body).toMatch(
      /<a href="https:\/\/youtu\.be\/[^"]+" target="_blank" rel="noopener noreferrer"/,
    );
  });

  it('層片段端點：不存在的層、原文層、他人看不到的層皆 404', async () => {
    expect((await get('/lamrim/Z1/layer/nope/?fragment=1')).statusCode).toBe(404);
    expect((await get('/lamrim/Z1/layer/yuanwen/?fragment=1')).statusCode).toBe(404);
    expect((await get('/lamrim/nope/layer/hezhu/?fragment=1')).statusCode).toBe(404);
  });
});

describe('M3-9 層可見規則', () => {
  async function distinctive(layerCode: string, segId: string) {
    const { rows } = await db.pool.query<{ html: string }>(
      `SELECT c.html FROM segment_layer_content c
         JOIN layers l ON l.id = c.layer_id AND l.code = $1
         JOIN segments g ON g.id = c.segment_id WHERE g.seg_id = $2 ORDER BY c.ord LIMIT 1`,
      [layerCode, segId],
    );
    return rows[0]!.html;
  }

  it('is_public_default=false 的層：訪客頁面完全不含其內容與分頁，原文層不受影響', async () => {
    const hezhu = await distinctive('hezhu', '1.1');
    expect((await get('/lamrim/1.1/')).body).toContain(hezhu);
    await db.pool.query(`UPDATE layers SET is_public_default = false WHERE code = 'hezhu'`);
    try {
      const res = await get('/lamrim/1.1/');
      expect(res.body).not.toContain(hezhu);
      expect(res.body).not.toContain('data-layer="hezhu"');
      expect(res.body).not.toContain('巴梭法王');
      expectOriginalText(res.body, await distinctive('yuanwen', '1.1'), '1.1');
      expect((await get('/lamrim/1.1/layer/hezhu/?fragment=1')).statusCode).toBe(404);
    } finally {
      await db.pool.query(`UPDATE layers SET is_public_default = true WHERE code = 'hezhu'`);
    }
    expect((await get('/lamrim/1.1/')).body).toContain(hezhu);
  });

  it('is_enabled=false 的層同樣不出現', async () => {
    await db.pool.query(`UPDATE layers SET is_enabled = false WHERE code = 'jiangji'`);
    try {
      const res = await get('/lamrim/1.1/');
      expect(res.body).not.toContain('data-layer="jiangji"');
      expect((await get('/lamrim/1.1/layer/jiangji/?fragment=1')).statusCode).toBe(404);
    } finally {
      await db.pool.query(`UPDATE layers SET is_enabled = true WHERE code = 'jiangji'`);
    }
  });
});

describe('M3-13 出處與聲明', () => {
  it('原文欄與每個層面板都有出處／聲明連結；講記每則有自己的版本', async () => {
    const body = (await get('/lamrim/Z1/')).body;
    const left = /<section class="pane pane-left"[\s\S]*?<\/section>/.exec(body)![0];
    expect(left).toContain('class="source-line"');
    expect(left).toContain('在月光藏開啟');
    expect(left).toContain('月光藏〈智慧財產權聲明〉');
    const panels = body.split('role="tabpanel"').slice(1);
    expect(panels.length).toBeGreaterThanOrEqual(5);
    // 延後載入的層（data-src）在片段裡才有出處，這裡只檢查已內嵌的層
    // （分頁順序改過之後，最後一個面板不一定是延後載入的那個，不能再靠頁尾連結混過去）
    const inline = panels.filter((p) => !/\bdata-src="/.test(p.slice(0, p.indexOf('>'))));
    expect(inline.length).toBeGreaterThanOrEqual(4);
    for (const p of inline) expect(p).toContain('https://amec.amrtf.org/copyright');
    // 止觀的原文與法尊原譯來源著作不同，各自顯示（M2-5）
    const fz = await get('/lamrim/Z1/layer/zhenru/?fragment=1');
    const items = fz.body.match(/<details class="lect" data-ord="\d+">/g)!.length;
    expect(fz.body.match(/class="source-line"/g)).toHaveLength(items);
    expect(fz.body.match(/版本 /g)!.length).toBeGreaterThanOrEqual(items);
  });
});

describe('安全與標頭', () => {
  it('CSP 的 media-src 只放行本站與月光藏 CDN；img-src 不含外部主機', async () => {
    const csp = String((await get('/lamrim/Z1/')).headers['content-security-policy']);
    const dir = (n: string) =>
      csp
        .split(';')
        .map((d) => d.trim())
        .find((d) => d.startsWith(n + ' '));
    expect(dir('media-src')).toBe("media-src 'self' https://cdn.amec.amrtf.org");
    expect(dir('img-src')).toBe("img-src 'self' data:");
    expect(dir('script-src')).toBe("script-src 'self'");
  });

  it('段落頁、經典首頁沒有行內 script 與事件屬性；只載入 /static/js/ 的 module', async () => {
    for (const url of ['/lamrim/', '/lamrim/Z1/', '/lamrim/4.1.1.1/']) {
      const body = (await get(url)).body;
      expect(body, url).not.toMatch(/<script(?![^>]*\bsrc=)/i);
      expect(body, url).not.toMatch(/\son[a-z]+="/i);
      expect(body, url).toMatch(/<script type="module" src="\/static\/js\/[a-z]+\.js">/);
    }
  });

  it('robots.txt：允許書本頁，禁止 /admin /api /auth /join /me', async () => {
    const res = await get('/robots.txt');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/plain/);
    for (const p of ['/admin', '/api', '/auth', '/join', '/me'])
      expect(res.body).toContain(`Disallow: ${p}`);
    expect(res.body).not.toMatch(/Disallow:\s*\/\s*$/m);
  });

  it('靜態 JS 與 CSS 可取得', async () => {
    for (const f of [
      'segment.js',
      'scripture.js',
      'portal.js',
      'tabs.js',
      'drawer.js',
      'tree.js',
    ]) {
      const r = await get(`/static/js/${f}`);
      expect(r.statusCode, f).toBe(200);
      expect(r.headers['content-type'], f).toMatch(/javascript/);
    }
    expect((await get('/static/css/reader.css')).statusCode).toBe(200);
  });

  it('程式與樣式每次都向伺服器確認更新（no-cache + ETag，沒變回 304），更新網站後不會混用舊程式', async () => {
    for (const u of ['/static/js/lecture.js', '/static/css/reader.css']) {
      const r = await get(u);
      expect(r.headers['cache-control'], u).toBe('no-cache');
      const etag = String(r.headers.etag);
      expect(etag, u).toBeTruthy();
      const again = await get(u, { 'if-none-match': etag });
      expect(again.statusCode, u).toBe(304);
    }
  });

  it('字型：楷體與明體字型堆疊（ADR 0031）', async () => {
    const css = (await get('/static/css/site.css')).body;
    expect(css).toMatch(/--kai:\s*'Kaiti TC',\s*'BiauKai',\s*'DFKai-SB',\s*'KaiTi',\s*'STKaiti'/);
    expect(css).toMatch(
      /--serif:\s*'Noto Serif TC',\s*'Songti TC',\s*'PMingLiU',\s*'Source Han Serif TC'/,
    );
    const reader = (await get('/static/css/reader.css')).body;
    expect(reader).toMatch(/\.scripture-kai\s*\{\s*font-family:\s*var\(--kai\)/);
    expect(reader).toMatch(/\.supannotation-ba[\s\S]*?font-family:\s*var\(--serif\)/);
    for (const k of ['ba', 'yu', 'miao']) expect(css).toContain(`--${k}:`);
  });
});
