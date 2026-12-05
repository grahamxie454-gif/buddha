import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { buildApp, type AppDeps } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { importScripture } from '../../src/importer/run.js';
import { createTestDatabase, testEnv, type TestDatabase } from './db.js';
import { FakeGoogle, type FakeIdentity, type TokenTamper } from './fakeGoogle.js';
import { FIXTURE_DIR } from './importer.js';

export const AUTH_BASE_URL = 'https://study.example.ts.net';
export const DENIED_TEXT = '您的帳號不在名單內，請聯絡班長';

export interface AuthEnv {
  db: TestDatabase;
  google: FakeGoogle;
  app: FastifyInstance;
  /** 新的瀏覽器（獨立 cookie jar） */
  browser: () => Browser;
  /** 直接在資料庫新增名單內的使用者 */
  addUser: (
    email: string,
    name?: string,
    extra?: { status?: 'active' | 'disabled' },
  ) => Promise<number>;
  close: () => Promise<void>;
}

export interface StartOptions {
  env?: Record<string, string>;
  deps?: Partial<AppDeps>;
  /** 匯入迷你經典（為了測段落頁） */
  withBooks?: boolean;
}

export async function startAuthEnv(opts: StartOptions = {}): Promise<AuthEnv> {
  const google = new FakeGoogle();
  await google.start();
  const db = await createTestDatabase();
  if (opts.withBooks) {
    const out = await importScripture(db.pool, { dataDir: FIXTURE_DIR, code: 'mini' });
    if (!out.ok) throw new Error(out.errors.join('\n'));
  }
  const config = loadConfig(
    testEnv(db.url, {
      BASE_URL: AUTH_BASE_URL,
      GOOGLE_CLIENT_ID: google.clientId,
      GOOGLE_CLIENT_SECRET: google.clientSecret,
      TEST_LOGIN_ENABLED: '1',
      ...opts.env,
    }),
  );
  const app = await buildApp({
    config,
    pool: db.pool,
    oidcIssuer: google.issuer,
    // 測試會大量使用測試登入；速率限制另有專屬測試
    authRateLimit: { max: 100_000, timeWindowMs: 60_000 },
    ...opts.deps,
  });
  await app.ready();
  return {
    db,
    google,
    app,
    browser: () => new Browser(app),
    addUser: async (email, name, extra) => {
      const { rows } = await db.pool.query(
        `INSERT INTO users (email, display_name, status) VALUES ($1, $2, $3) RETURNING id`,
        [email, name ?? email.split('@')[0], extra?.status ?? 'active'],
      );
      return Number(rows[0].id);
    },
    close: async () => {
      await app.close();
      await db.drop();
      await google.stop();
    },
  };
}

interface Cookie {
  name: string;
  value: string;
  raw: string;
}

/** 極簡瀏覽器：保存 cookie、寫入請求自動帶 Origin。 */
export class Browser {
  jar = new Map<string, Cookie>();
  /** 最近一次回應的 Set-Cookie 原始字串（檢查屬性用） */
  lastSetCookie: string[] = [];
  constructor(
    readonly app: FastifyInstance,
    readonly origin = AUTH_BASE_URL,
  ) {}

  cookie(name: string): string | undefined {
    return this.jar.get(name)?.value;
  }

  async req(opts: InjectOptions): Promise<LightMyRequestResponse> {
    const headers: Record<string, string> = { ...(opts.headers as Record<string, string>) };
    const cookies = [...this.jar.values()].map((c) => `${c.name}=${c.value}`).join('; ');
    if (cookies && !headers.cookie) headers.cookie = cookies;
    const method = String(opts.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD' && !('origin' in headers))
      headers.origin = this.origin;
    const res = await this.app.inject({ ...opts, headers });
    this.lastSetCookie = ([] as string[]).concat((res.headers['set-cookie'] as string[]) ?? []);
    for (const raw of this.lastSetCookie) {
      const [pair = '', ...attrs] = raw.split(';');
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = attrs.some(
        (a) => /^\s*max-age=0\s*$/i.test(a) || /^\s*expires=thu, 01 jan 1970/i.test(a),
      );
      if (expired || value === '') this.jar.delete(name);
      else this.jar.set(name, { name, value, raw });
    }
    return res;
  }

  get(url: string, headers: Record<string, string> = {}) {
    return this.req({ method: 'GET', url, headers });
  }

  /** 測試用登入（繞過 Google）；回傳 CSRF 權杖 */
  async testLogin(email: string): Promise<string> {
    const res = await this.req({ method: 'POST', url: '/auth/test-login', payload: { email } });
    if (res.statusCode !== 200) throw new Error(`test-login ${email} 失敗：${res.statusCode}`);
    return res.json().csrfToken as string;
  }

  /** 走完整個 Google 流程：/auth/login → 假 Google 同意 → /auth/callback。回傳最後一個回應。 */
  async loginWithGoogle(
    google: FakeGoogle,
    identity: FakeIdentity,
    opts: { next?: string; join?: string; tamper?: TokenTamper } = {},
  ): Promise<LightMyRequestResponse> {
    const q = new URLSearchParams();
    if (opts.next !== undefined) q.set('next', opts.next);
    if (opts.join !== undefined) q.set('join', opts.join);
    const start = await this.get(`/auth/login${q.size > 0 ? `?${q.toString()}` : ''}`);
    if (start.statusCode !== 302) throw new Error(`/auth/login 回 ${start.statusCode}`);
    const { path } = google.authorize(start.headers.location as string, identity, opts.tamper);
    return this.get(path);
  }

  async csrfFromPage(url = '/'): Promise<string> {
    const res = await this.get(url);
    const m = /<meta name="csrf-token" content="([^"]+)"/.exec(res.body);
    if (!m) throw new Error('頁面沒有 csrf-token');
    return m[1]!;
  }
}
