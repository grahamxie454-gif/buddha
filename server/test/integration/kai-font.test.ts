import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PUBLIC_DIR } from '../../src/db/paths.js';
import { startReaderEnv, type ReaderEnv } from '../helpers/reader.js';

/** 自帶楷體（ADR 0059）：分片 CSS 與字型檔齊全、可長期快取、段落頁載入它、授權全文隨附。 */

let env: ReaderEnv;
beforeAll(async () => {
  env = await startReaderEnv({ getViewer: async () => null });
});
afterAll(async () => {
  await env.close();
});

describe('自帶楷體', () => {
  const css = readFileSync(join(PUBLIC_DIR, 'css', 'kai-font.css'), 'utf8');
  const files = [...css.matchAll(/url\('(\/static\/fonts\/lxgw-wenkai-tc\/[^']+\.woff2)'\)/g)].map(
    (m) => m[1]!,
  );

  it('CSS 有分片宣告（含 unicode-range），每一片對應的字型檔都存在', () => {
    expect(files.length).toBeGreaterThan(100);
    expect((css.match(/unicode-range:/g) ?? []).length).toBe(files.length);
    expect(css).toContain("font-family: 'LXGW WenKai TC'");
    expect(css).toContain('font-display: swap');
    for (const f of files)
      expect(existsSync(join(PUBLIC_DIR, f.replace('/static/', ''))), f).toBe(true);
  });

  it('字型檔用長期快取；CSS 仍每次確認；授權全文可取得', async () => {
    const font = await env.app.inject({ method: 'GET', url: files[0]! });
    expect(font.statusCode).toBe(200);
    expect(font.headers['content-type']).toContain('font/woff2');
    expect(font.headers['cache-control']).toContain('immutable');
    const c = await env.app.inject({ method: 'GET', url: '/static/css/kai-font.css' });
    expect(c.headers['cache-control']).toBe('no-cache');
    const ofl = await env.app.inject({
      method: 'GET',
      url: '/static/fonts/lxgw-wenkai-tc/OFL.txt',
    });
    expect(ofl.statusCode).toBe(200);
    expect(ofl.body).toContain('SIL Open Font License');
  });

  it('段落頁載入 kai-font.css；楷體字型表把自帶字型排在系統楷體之後、明體之前', async () => {
    const page = await env.app.inject({ method: 'GET', url: '/lamrim/Z1/' });
    expect(page.body).toContain('/static/css/kai-font.css');
    const site = readFileSync(join(PUBLIC_DIR, 'css', 'site.css'), 'utf8');
    const kai = /--kai:([^;]+);/.exec(site)![1]!;
    expect(kai.indexOf("'標楷體'")).toBeGreaterThan(-1);
    expect(kai.indexOf("'LXGW WenKai TC'")).toBeGreaterThan(kai.indexOf("'標楷體'"));
    expect(kai.indexOf("'LXGW WenKai TC'")).toBeLessThan(kai.indexOf("'Noto Serif TC'"));
  });
});
