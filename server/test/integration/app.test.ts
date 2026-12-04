import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { HEARTSUTRA_DIR } from '../../src/db/paths.js';
import { createTestDatabase, testEnv, type TestDatabase } from '../helpers/db.js';

const FOOTER = '本站為研討班自學用，非福智官方網站';

describe('站台骨架', () => {
  let db: TestDatabase;
  let app: FastifyInstance;

  beforeAll(async () => {
    db = await createTestDatabase();
    app = await buildApp({ config: loadConfig(testEnv(db.url)), pool: db.pool });
    // 測試用：在 ready 之前加一個一定會丟錯的路由，驗證 500 頁
    app.get('/__boom', () => {
      throw new Error('內部祕密細節 db-password');
    });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await db.drop();
  });

  describe('GET /healthz（M1-1）', () => {
    it('靜態檔也會壓縮（gzip）', async () => {
      const res = await app.inject({
        url: '/static/css/reader.css',
        headers: { 'accept-encoding': 'gzip' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-encoding']).toBe('gzip');
    });

    it('200，含 DB 檢查結果，不含敏感資訊', async () => {
      const res = await app.inject('/healthz');
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toMatch(/application\/json/);
      expect(res.json()).toEqual({ status: 'ok', db: 'ok' });
    });

    it('資料庫不可用時回 503 且不洩漏錯誤細節', async () => {
      const broken = {
        query: () => Promise.reject(new Error('password authentication failed for user buddha')),
      };
      const app2 = await buildApp({
        config: loadConfig(testEnv(db.url)),
        pool: broken as never,
      });
      const res = await app2.inject('/healthz');
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({ status: 'error', db: 'error' });
      expect(res.body).not.toContain('password');
      await app2.close();
    });
  });

  describe('頁面與頁尾（M1-5）', () => {
    it('GET / 為 HTML，含頁尾聲明、lang 與樣式表連結', async () => {
      const res = await app.inject('/');
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.body).toContain(FOOTER);
      expect(res.body).toContain('<html lang="zh-Hant">');
      expect(res.body).toContain('/static/css/site.css');
      expect(res.body).toContain('福智研討班');
      expect(res.body).toContain('https://amec.amrtf.org/copyright');
    });

    it('404 頁為 HTML、狀態 404、含頁尾', async () => {
      const res = await app.inject('/no/such/page');
      expect(res.statusCode).toBe(404);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.body).toContain(FOOTER);
      expect(res.body).toContain('找不到');
    });

    it('靜態檔不存在也回 404 頁', async () => {
      const res = await app.inject('/static/nope.css');
      expect(res.statusCode).toBe(404);
      expect(res.body).toContain(FOOTER);
    });

    it('500 頁含頁尾，不洩漏錯誤細節', async () => {
      const res = await app.inject('/__boom');
      expect(res.statusCode).toBe(500);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.body).toContain(FOOTER);
      expect(res.body).toContain('發生錯誤');
      expect(res.body).not.toContain('db-password');
      expect(res.body).not.toContain('內部祕密細節');
    });

    it('site.css 可取得，使用深藍金色配色、serif 字體並支援深色模式', async () => {
      const res = await app.inject('/static/css/site.css');
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/css/);
      expect(res.body).toContain('#d9b66e'); // 金（--kin）
      expect(res.body).toContain('#0a0f2e'); // 深藍（--kon）
      expect(res.body).toContain('Noto Serif TC');
      expect(res.body).toContain('prefers-color-scheme: dark');
    });
  });

  describe('心經頁 /heartsutra/（M1-6）', () => {
    it('原樣提供現有 heartsutra/index.html', async () => {
      const res = await app.inject('/heartsutra/');
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.body).toBe(readFileSync(join(HEARTSUTRA_DIR, 'index.html'), 'utf8'));
      expect(res.body).toContain('<title>心經二百六十字</title>');
    });

    it('/heartsutra 轉址到 /heartsutra/', async () => {
      const res = await app.inject('/heartsutra');
      expect(res.statusCode).toBe(301);
      expect(res.headers.location).toBe('/heartsutra/');
    });

    it('不能以路徑穿越讀到資料夾外的檔案', async () => {
      const res = await app.inject('/heartsutra/..%2Fdata%2Flamrim%2Fkepan.json');
      expect(res.statusCode).toBe(404);
    });

    it('其 CSP 以雜湊放行該頁自己的行內 script／style，且仍無 unsafe-inline script', async () => {
      const res = await app.inject('/heartsutra/');
      const csp = String(res.headers['content-security-policy']);
      const body = readFileSync(join(HEARTSUTRA_DIR, 'index.html'), 'utf8');
      const hash = (s: string) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
      const script = /<script>([\s\S]*?)<\/script>/.exec(body)![1]!;
      const style = /<style>([\s\S]*?)<\/style>/.exec(body)![1]!;
      const directive = (name: string) =>
        csp
          .split(';')
          .map((d) => d.trim())
          .find((d) => d.startsWith(name + ' ')) ?? '';
      expect(directive('script-src')).toContain(hash(script));
      expect(directive('script-src')).not.toContain('unsafe-inline');
      expect(directive('style-src-elem')).toContain(hash(style));
      expect(csp).toContain("frame-ancestors 'none'");
    });
  });

  describe('安全標頭（M1-7）', () => {
    const pages = [
      '/',
      '/no/such/page',
      '/healthz',
      '/__boom',
      '/static/css/site.css',
      '/heartsutra/',
    ];
    it.each(pages)('%s 帶有 CSP、nosniff、referrer-policy', async (url) => {
      const res = await app.inject(url);
      const csp = String(res.headers['content-security-policy']);
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("base-uri 'self'");
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['referrer-policy']).toBeTruthy();
      expect(res.headers['x-powered-by']).toBeUndefined();
    });

    it('預設 CSP 的 script-src 只有 self，沒有 unsafe-inline／unsafe-eval', async () => {
      const csp = String((await app.inject('/')).headers['content-security-policy']);
      const script = csp
        .split(';')
        .map((d) => d.trim())
        .find((d) => d.startsWith('script-src'))!;
      expect(script).toBe("script-src 'self'");
      expect(csp).not.toContain('unsafe-eval');
      expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    });

    it('HTML 頁面沒有行內 script 與事件屬性', async () => {
      const body = (await app.inject('/')).body;
      expect(body).not.toMatch(/<script(?![^>]*\bsrc=)/i);
      expect(body).not.toMatch(/\son[a-z]+=/i);
    });
  });
});
