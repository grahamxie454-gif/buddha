import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FOOTER, startReaderEnv, type ReaderEnv } from '../helpers/reader.js';

/** PWA（ADR 0057）：manifest、Service Worker、離線頁、圖示與每頁的連結。 */

let env: ReaderEnv;
beforeAll(async () => {
  env = await startReaderEnv({ getViewer: async () => null });
});
afterAll(async () => {
  await env.close();
});
const get = (url: string) => env.app.inject({ method: 'GET', url });

describe('PWA', () => {
  it('manifest：可安裝所需欄位齊全，圖示檔都存在', async () => {
    const res = await get('/manifest.webmanifest');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/manifest+json');
    const m = res.json();
    expect(m).toMatchObject({ display: 'standalone', start_url: '/', scope: '/', lang: 'zh-Hant' });
    expect(m.name).toContain('福智研討班');
    expect(m.short_name.length).toBeLessThanOrEqual(12);
    const sizes = m.icons.map((i: { sizes: string; purpose: string }) => `${i.sizes}:${i.purpose}`);
    expect(sizes).toEqual(
      expect.arrayContaining(['192x192:any', '512x512:any', '512x512:maskable']),
    );
    for (const i of m.icons) {
      const f = await get(i.src);
      expect(f.statusCode).toBe(200);
      expect(f.headers['content-type']).toBe('image/png');
    }
  });

  it('Service Worker 在根目錄、每次都向伺服器確認；內容有私人路徑排除清單', async () => {
    const res = await get('/sw.js');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('javascript');
    expect(res.headers['cache-control']).toBe('no-cache');
    for (const p of ['admin', 'me', 'auth', 'join', 'api']) expect(res.body).toContain(p);
  });

  it('離線頁是公開的，有頁尾聲明', async () => {
    const res = await get('/offline');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('目前沒有網路');
    expect(res.body).toContain(FOOTER);
  });

  it('每個 HTML 頁都連到 manifest、圖示，並載入 pwa.js', async () => {
    for (const url of ['/', '/lamrim/', '/offline']) {
      const body = (await get(url)).body;
      expect(body).toContain('<link rel="manifest" href="/manifest.webmanifest"');
      expect(body).toContain('rel="apple-touch-icon"');
      expect(body).toContain('/static/js/pwa.js');
    }
  });

  it('圖示 SVG 與 pwa.js 可取得', async () => {
    expect((await get('/static/icons/icon.svg')).statusCode).toBe(200);
    expect((await get('/static/js/pwa.js')).statusCode).toBe(200);
  });
});
