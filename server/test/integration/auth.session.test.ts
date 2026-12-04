import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createSession } from '../../src/auth/session.js';
import { createTestDatabase, testEnv } from '../helpers/db.js';
import { AUTH_BASE_URL, startAuthEnv, type AuthEnv } from '../helpers/authEnv.js';

/** session、Cookie、登出、CSRF、守衛、/api/me、測試登入、速率限制（M4-7…M4-13）。 */
let env: AuthEnv;
const q = async (sql: string, p: unknown[] = []) => (await env.db.pool.query(sql, p)).rows;
const sessionCount = async () => Number((await q('SELECT count(*)::int AS n FROM sessions'))[0].n);

let ownerId: number;
let memberId: number;
beforeAll(async () => {
  env = await startAuthEnv({ withBooks: true });
});
afterAll(async () => {
  await env.close();
});
beforeEach(async () => {
  await q('DELETE FROM sessions');
  await q('DELETE FROM audit_log');
  await q('DELETE FROM class_members');
  await q('DELETE FROM classes');
  await q('DELETE FROM users');
  ownerId = await env.addUser('owner@example.com', '站主');
  await q('UPDATE users SET is_owner = true WHERE id = $1', [ownerId]);
  memberId = await env.addUser('member@example.com', '小明');
});

async function makeClass(name: string, archived = false): Promise<number> {
  const r = await q(
    `INSERT INTO classes (name, archived_at) VALUES ($1, ${archived ? 'now()' : 'NULL'}) RETURNING id`,
    [name],
  );
  return Number(r[0].id);
}

describe('Cookie 與 session 儲存（M4-7）', () => {
  it('https：名稱 __Host-sid，HttpOnly、SameSite=Lax、Path=/、Secure、無 Domain', async () => {
    const b = env.browser();
    await b.testLogin('member@example.com');
    const raw = b.lastSetCookie.find((c) => c.startsWith('__Host-sid='))!;
    expect(raw).toBeDefined();
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=Lax/i);
    expect(raw).toMatch(/Path=\//i);
    expect(raw).toMatch(/;\s*Secure/i);
    expect(raw).not.toMatch(/Domain=/i);
    expect(raw).toMatch(/Max-Age=2592000/); // 30 天
  });

  it('http（本機開發）：名稱 sid、沒有 Secure', async () => {
    const e2 = await startAuthEnv({ env: { BASE_URL: 'http://localhost:3000' } });
    try {
      await e2.addUser('a@example.com');
      const b = e2.browser();
      b.jar.clear();
      const res = await e2.app.inject({
        method: 'POST',
        url: '/auth/test-login',
        payload: { email: 'a@example.com' },
      });
      const raw = ([] as string[])
        .concat(res.headers['set-cookie'] as string[])
        .find((c) => c.startsWith('sid='))!;
      expect(raw).toBeDefined();
      expect(raw).toMatch(/HttpOnly/i);
      expect(raw).toMatch(/SameSite=Lax/i);
      expect(raw).not.toMatch(/Secure/i);
    } finally {
      await e2.close();
    }
  });

  it('資料庫裡的 id_hash 是權杖的 SHA-256，不是明文；權杖為 256 位元隨機', async () => {
    const b = env.browser();
    await b.testLogin('member@example.com');
    const token = b.cookie('__Host-sid')!;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const rows = await q('SELECT id_hash, csrf_token, user_id FROM sessions');
    expect(rows).toHaveLength(1);
    const hash = createHash('sha256').update(token).digest();
    expect(Buffer.compare(rows[0].id_hash, hash)).toBe(0);
    expect(rows[0].id_hash.toString('utf8')).not.toContain(token);
    expect(rows[0].csrf_token).not.toBe(token);
    expect(Number(rows[0].user_id)).toBe(memberId);
  });

  it('不同登入得到不同權杖', async () => {
    const a = env.browser();
    const b = env.browser();
    await a.testLogin('member@example.com');
    await b.testLogin('member@example.com');
    expect(a.cookie('__Host-sid')).not.toBe(b.cookie('__Host-sid'));
  });

  it('偽造或亂填的 session cookie 視為訪客', async () => {
    const b = env.browser();
    b.jar.set('__Host-sid', { name: '__Host-sid', value: 'x'.repeat(43), raw: '' });
    expect((await b.get('/api/me')).statusCode).toBe(401);
    b.jar.set('__Host-sid', { name: '__Host-sid', value: 'x'.repeat(5000), raw: '' });
    expect((await b.get('/api/me')).statusCode).toBe(401);
  });

  it('30 天滑動到期：超過一天才續期並重送 cookie；一天內不寫資料庫', async () => {
    const b = env.browser();
    await b.testLogin('member@example.com');
    const first = (await q('SELECT expires_at, last_seen_at FROM sessions'))[0];

    await b.get('/api/me');
    const same = (await q('SELECT expires_at, last_seen_at FROM sessions'))[0];
    expect(same.last_seen_at).toEqual(first.last_seen_at); // 一天內不更新
    expect(b.lastSetCookie).toEqual([]);

    // 模擬已過了 5 天：到期日剩 25 天、上次使用在 5 天前
    await q(
      `UPDATE sessions SET last_seen_at = now() - interval '5 days', expires_at = now() + interval '25 days'`,
    );
    const res = await b.get('/api/me');
    expect(res.statusCode).toBe(200);
    const after = (await q(`SELECT expires_at, (expires_at - now()) AS left FROM sessions`))[0];
    expect(after.left.days).toBeGreaterThanOrEqual(29); // 回到約 30 天
    expect(b.lastSetCookie.some((c) => c.startsWith('__Host-sid='))).toBe(true); // 瀏覽器端同步延長
  });

  it('過期的 session 視為訪客，並在下次登入時被清掉', async () => {
    const b = env.browser();
    await b.testLogin('member@example.com');
    await q(`UPDATE sessions SET expires_at = now() - interval '1 second'`);
    expect((await b.get('/api/me')).statusCode).toBe(401);
    await env.browser().testLogin('owner@example.com');
    expect(await sessionCount()).toBe(1);
  });

  it('createSession() 可直接產生 cookie（供其他整合測試使用）', async () => {
    const s = await createSession(env.db.pool, memberId, { ttlDays: 30 });
    const b = env.browser();
    b.jar.set('__Host-sid', { name: '__Host-sid', value: s.token, raw: '' });
    const me = (await b.get('/api/me')).json();
    expect(me.displayName).toBe('小明');
  });
});

describe('已登入者被停用（M4-4）', () => {
  it('下一個請求起 session 失效，視為訪客', async () => {
    const b = env.browser();
    await b.testLogin('member@example.com');
    expect((await b.get('/api/me')).statusCode).toBe(200);
    await q(`UPDATE users SET status='disabled' WHERE id=$1`, [memberId]);
    expect((await b.get('/api/me')).statusCode).toBe(401);
    const home = await b.get('/');
    expect(home.body).toContain('>登入<');
    expect(home.body).not.toContain('小明');
    // 恢復啟用後，原 session 又有效（session 本身沒被刪；真正的清除由後台停用流程負責，M6）
  });
});

describe('登出（M4-8）', () => {
  it('POST /auth/logout：刪除 session、清 cookie、轉回首頁；舊 cookie 再用視為訪客', async () => {
    const b = env.browser();
    const csrf = await b.testLogin('member@example.com');
    const old = b.cookie('__Host-sid')!;
    const res = await b.req({
      method: 'POST',
      url: '/auth/logout',
      headers: { 'x-csrf-token': csrf },
    });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/');
    expect(await sessionCount()).toBe(0);
    expect(b.lastSetCookie.some((c) => /^__Host-sid=;/.test(c))).toBe(true);
    // 拿舊的 cookie 值再請求
    const replay = env.browser();
    replay.jar.set('__Host-sid', { name: '__Host-sid', value: old, raw: '' });
    expect((await replay.get('/api/me')).statusCode).toBe(401);
    const log = await q(`SELECT action, actor_label FROM audit_log ORDER BY id`);
    expect(log.map((r) => r.action)).toEqual(['auth.login', 'auth.logout']);
    expect(log[1].actor_label).toBe('member@example.com');
  });

  it('頁首的登出表單（POST + _csrf）可登出', async () => {
    const b = env.browser();
    await b.testLogin('member@example.com');
    const home = await b.get('/');
    expect(home.body).toMatch(/<form class="inline" method="post" action="\/auth\/logout">/);
    const token = /name="_csrf" value="([^"]+)"/.exec(home.body)![1]!;
    const res = await b.req({
      method: 'POST',
      url: '/auth/logout',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: `_csrf=${encodeURIComponent(token)}`,
    });
    expect(res.statusCode).toBe(303);
    expect(await sessionCount()).toBe(0);
  });

  it('GET /auth/logout 不會登出（404 或 405）', async () => {
    const b = env.browser();
    await b.testLogin('member@example.com');
    const res = await b.get('/auth/logout');
    expect([404, 405]).toContain(res.statusCode);
    expect(await sessionCount()).toBe(1);
    expect((await b.get('/api/me')).statusCode).toBe(200);
  });

  it('訪客 POST /auth/logout：轉到登入頁（不報 500）', async () => {
    const res = await env.browser().req({ method: 'POST', url: '/auth/logout' });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/auth/login?next=%2F');
  });
});

describe('CSRF（M4-9）', () => {
  let b: ReturnType<AuthEnv['browser']>;
  let csrf: string;
  beforeEach(async () => {
    b = env.browser();
    csrf = await b.testLogin('member@example.com');
  });
  const logoutWith = (headers: Record<string, string>, payload?: string) =>
    b.req({ method: 'POST', url: '/auth/logout', headers, payload });
  const stillLoggedIn = async () => (await b.get('/api/me')).statusCode === 200;

  it('缺少權杖 → 403，session 不變', async () => {
    const res = await logoutWith({});
    expect(res.statusCode).toBe(403);
    expect(res.body).toContain('安全檢查失敗');
    expect(await stillLoggedIn()).toBe(true);
  });

  it('權杖錯誤（標頭或表單欄位）→ 403', async () => {
    expect((await logoutWith({ 'x-csrf-token': 'wrong' })).statusCode).toBe(403);
    expect(
      (await logoutWith({ 'content-type': 'application/x-www-form-urlencoded' }, '_csrf=wrong'))
        .statusCode,
    ).toBe(403);
    expect((await logoutWith({ 'x-csrf-token': csrf.slice(0, -1) })).statusCode).toBe(403);
    expect(await stillLoggedIn()).toBe(true);
  });

  it('別人的權杖（另一個 session 的）→ 403', async () => {
    const other = env.browser();
    const otherCsrf = await other.testLogin('owner@example.com');
    expect((await logoutWith({ 'x-csrf-token': otherCsrf })).statusCode).toBe(403);
    expect(await stillLoggedIn()).toBe(true);
  });

  it('Origin 不是本站 → 403，即使權杖正確', async () => {
    for (const origin of [
      'https://evil.example.com',
      'null',
      'http://study.example.ts.net.evil.com',
    ]) {
      const res = await logoutWith({ 'x-csrf-token': csrf, origin });
      expect(res.statusCode, origin).toBe(403);
    }
    expect(await stillLoggedIn()).toBe(true);
  });

  it('沒有 Origin 也沒有 Referer → 403；只有 Referer 時以 Referer 主機判斷', async () => {
    const noOrigin = await b.app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: {
        cookie: `__Host-sid=${b.cookie('__Host-sid')}`,
        'x-csrf-token': csrf,
      },
    });
    expect(noOrigin.statusCode).toBe(403);
    const badReferer = await b.app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: {
        cookie: `__Host-sid=${b.cookie('__Host-sid')}`,
        'x-csrf-token': csrf,
        referer: 'https://evil.example.com/page',
      },
    });
    expect(badReferer.statusCode).toBe(403);
    const goodReferer = await b.app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: {
        cookie: `__Host-sid=${b.cookie('__Host-sid')}`,
        'x-csrf-token': csrf,
        referer: `${AUTH_BASE_URL}/lamrim/`,
      },
    });
    expect(goodReferer.statusCode).toBe(303);
  });

  it('權杖正確且來源是本站 → 通過（標頭與表單兩種方式）', async () => {
    expect((await logoutWith({ 'x-csrf-token': csrf })).statusCode).toBe(303);
    const b2 = env.browser();
    const c2 = await b2.testLogin('member@example.com');
    const res = await b2.req({
      method: 'POST',
      url: '/auth/logout',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: `_csrf=${encodeURIComponent(c2)}`,
    });
    expect(res.statusCode).toBe(303);
  });

  it('API 路徑的 CSRF 失敗回 JSON', async () => {
    const e = await b.req({ method: 'POST', url: '/api/me' });
    expect(e.statusCode).toBe(403);
    expect(e.headers['content-type']).toMatch(/application\/json/);
  });

  it('GET 請求不檢查 CSRF（也絕不改資料）', async () => {
    expect((await b.get('/api/me')).statusCode).toBe(200);
  });
});

describe('測試用登入（M4-10）', () => {
  it('TEST_LOGIN_ENABLED 未設：路由不存在（404）', async () => {
    const e2 = await startAuthEnv({ env: { TEST_LOGIN_ENABLED: '0' } });
    try {
      await e2.addUser('a@example.com');
      const res = await e2.app.inject({
        method: 'POST',
        url: '/auth/test-login',
        payload: { email: 'a@example.com' },
      });
      expect([403, 404]).toContain(res.statusCode); // 路由不存在；CSRF 先擋也可
      expect(res.headers['set-cookie']).toBeUndefined();
    } finally {
      await e2.close();
    }
  });

  it('NODE_ENV=production 時即使設定物件被強制啟用，路由仍不註冊（雙重保險）', async () => {
    const db = await createTestDatabase();
    try {
      const base = loadConfig(testEnv(db.url, { BASE_URL: AUTH_BASE_URL }));
      const app = await buildApp({
        config: { ...base, NODE_ENV: 'production', TEST_LOGIN_ENABLED: true },
        pool: db.pool,
      });
      await db.pool.query(`INSERT INTO users (email, display_name) VALUES ('a@example.com','a')`);
      const res = await app.inject({
        method: 'POST',
        url: '/auth/test-login',
        payload: { email: 'a@example.com' },
      });
      expect([403, 404]).toContain(res.statusCode);
      await app.close();
    } finally {
      await db.drop();
    }
  });

  it('設定層也擋：production 啟用測試登入 → 設定錯誤', () => {
    expect(() =>
      loadConfig(
        testEnv('postgres://x/y', {
          NODE_ENV: 'production',
          BASE_URL: 'https://x.example.com',
          TEST_LOGIN_ENABLED: '1',
        }),
      ),
    ).toThrow(/TEST_LOGIN_ENABLED/);
  });

  it('名單內且 active：取得 session（email 不分大小寫）並回傳 CSRF 權杖', async () => {
    const b = env.browser();
    const res = await b.req({
      method: 'POST',
      url: '/auth/test-login',
      payload: { email: 'MEMBER@example.com' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true });
    expect(res.json().csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await b.get('/api/me')).json().email).toBe('member@example.com');
  });

  it('不在名單、停用、格式錯誤：403／400，沒有 session', async () => {
    await q(
      `INSERT INTO users (email, display_name, status) VALUES ('off@example.com','x','disabled')`,
    );
    const post = (payload: unknown) =>
      env.browser().req({ method: 'POST', url: '/auth/test-login', payload: payload as object });
    expect((await post({ email: 'nobody@example.com' })).statusCode).toBe(403);
    expect((await post({ email: 'off@example.com' })).statusCode).toBe(403);
    expect((await post({})).statusCode).toBe(400);
    expect((await post({ email: 42 })).statusCode).toBe(400);
    expect(await sessionCount()).toBe(0);
    const denied = await q(`SELECT detail FROM audit_log WHERE action='auth.denied'`);
    expect(denied).toHaveLength(2);
  });
});

describe('守衛與 /api/me（M4-12）', () => {
  it('GET /admin：訪客 → 302 到登入並帶 next=/admin', async () => {
    const res = await env.browser().get('/admin');
    expect(res.statusCode).toBe(302);
    const loc = new URL(res.headers.location as string, AUTH_BASE_URL);
    expect(loc.pathname).toBe('/auth/login');
    expect(loc.searchParams.get('next')).toBe('/admin');
  });

  it('GET /admin：一般成員 403；站主 200；未封存班級的班長 200；封存班級的班長 403', async () => {
    const m = env.browser();
    await m.testLogin('member@example.com');
    const forbidden = await m.get('/admin');
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.body).toContain('小明'); // 已登入的頁首

    const o = env.browser();
    await o.testLogin('owner@example.com');
    const ok = await o.get('/admin');
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain('後台');

    const leaderId = await env.addUser('leader@example.com', '班長甲');
    const active = await makeClass('週三班');
    await q(`INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$2,'leader')`, [
      active,
      leaderId,
    ]);
    const l = env.browser();
    await l.testLogin('leader@example.com');
    expect((await l.get('/admin')).statusCode).toBe(200);
    expect((await l.get('/admin/')).statusCode).toBe(200);

    await q(`UPDATE classes SET archived_at = now() WHERE id = $1`, [active]);
    expect((await l.get('/admin')).statusCode).toBe(403);
  });

  it('/admin 底下不存在的路徑：訪客 302、成員 403、站主 404（守衛涵蓋整個 /admin）', async () => {
    expect((await env.browser().get('/admin/not-a-page')).statusCode).toBe(302);
    const m = env.browser();
    await m.testLogin('member@example.com');
    expect((await m.get('/admin/not-a-page')).statusCode).toBe(403);
    const o = env.browser();
    await o.testLogin('owner@example.com');
    expect((await o.get('/admin/not-a-page')).statusCode).toBe(404);
  });

  it('GET /api/me：訪客 401；登入者 200，含角色與班級清單（不含已封存班級）', async () => {
    const guest = await env.browser().get('/api/me');
    expect(guest.statusCode).toBe(401);
    expect(guest.json()).toEqual({ error: '請先登入' });

    const c1 = await makeClass('週三班');
    const c2 = await makeClass('週五班');
    const c3 = await makeClass('舊班', true);
    await q(
      `INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$4,'member'),($2,$4,'leader'),($3,$4,'member')`,
      [c1, c2, c3, memberId],
    );
    const b = env.browser();
    await b.testLogin('member@example.com');
    const res = await b.get('/api/me');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toEqual({
      id: memberId,
      email: 'member@example.com',
      displayName: '小明',
      isOwner: false,
      isLeader: true,
      classes: [
        { id: c1, name: '週三班', role: 'member' },
        { id: c2, name: '週五班', role: 'leader' },
      ],
    });
    const o = env.browser();
    await o.testLogin('owner@example.com');
    expect((await o.get('/api/me')).json()).toMatchObject({
      isOwner: true,
      isLeader: false,
      classes: [],
    });
  });

  describe('權限矩陣骨架：路由 × 角色（M5、M6 逐列擴充）', () => {
    type Role = 'visitor' | 'member' | 'leader' | 'owner';
    const emails: Record<Exclude<Role, 'visitor'>, string> = {
      member: 'member@example.com',
      leader: 'leader@example.com',
      owner: 'owner@example.com',
    };
    // [方法, 路徑, 訪客, 成員, 班長, 站主]
    const matrix: [string, string, number, number, number, number][] = [
      ['GET', '/', 200, 200, 200, 200],
      ['GET', '/mini/', 200, 200, 200, 200],
      ['GET', '/mini/Z1/', 200, 200, 200, 200],
      ['GET', '/healthz', 200, 200, 200, 200],
      ['GET', '/api/me', 401, 200, 200, 200],
      ['GET', '/admin', 302, 403, 200, 200],
      ['POST', '/auth/logout', 302, 303, 303, 303],
    ];
    it.each(matrix)('%s %s', async (method, url, visitor, member, leader, owner) => {
      const leaderId = await env.addUser('leader@example.com', '班長');
      const cls = await makeClass('A班');
      await q(`INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$2,'leader')`, [
        cls,
        leaderId,
      ]);
      const expected: Record<Role, number> = { visitor, member, leader, owner };
      for (const role of ['visitor', 'member', 'leader', 'owner'] as Role[]) {
        const b = env.browser();
        const csrf = role === 'visitor' ? undefined : await b.testLogin(emails[role]);
        const res = await b.req({
          method: method as 'GET' | 'POST',
          url,
          headers: csrf ? { 'x-csrf-token': csrf } : {},
        });
        expect(res.statusCode, `${role} ${method} ${url}`).toBe(expected[role]);
      }
    });
  });
});

describe('頁首登入／登出元件', () => {
  it('訪客看到「登入」連結（帶 next），沒有登出；登入者看到名稱與登出，另有 csrf meta', async () => {
    const guest = await env.browser().get('/mini/Z1/');
    expect(guest.body).toContain('href="/auth/login?next=%2Fmini%2FZ1%2F"');
    expect(guest.body).toContain('登入以寫筆記');
    expect(guest.body).not.toContain('action="/auth/logout"');
    expect(guest.body).not.toContain('csrf-token');

    const b = env.browser();
    const csrf = await b.testLogin('member@example.com');
    const page = await b.get('/mini/Z1/');
    expect(page.body).toContain('小明');
    expect(page.body).toContain('action="/auth/logout"');
    expect(page.body).toContain(`<meta name="csrf-token" content="${csrf}"`);
    expect(page.body).not.toContain('>登入<');
    expect(page.body).not.toContain('href="/admin"'); // 一般成員沒有後台入口

    const o = env.browser();
    await o.testLogin('owner@example.com');
    expect((await o.get('/')).body).toContain('href="/admin"');
  });

  it('使用者名稱經過跳脫（不能藉顯示名稱注入 HTML）', async () => {
    const id = await env.addUser('x@example.com', '<script>alert(1)</script>');
    expect(id).toBeGreaterThan(0);
    const b = env.browser();
    await b.testLogin('x@example.com');
    const home = await b.get('/');
    expect(home.body).not.toContain('<script>alert(1)</script>');
    expect(home.body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('404 頁也顯示登入狀態', async () => {
    const b = env.browser();
    await b.testLogin('member@example.com');
    const res = await b.get('/mini/nope/');
    expect(res.statusCode).toBe(404);
    const missing = await b.get('/no-such-page/x/y/z');
    expect(missing.statusCode).toBe(404);
    expect(missing.body).toContain('小明');
  });
});

describe('速率限制（M4-13）', () => {
  it('/auth/* 同一來源超過門檻回 429；其他路徑不受影響', async () => {
    const e2 = await startAuthEnv({ deps: { authRateLimit: { max: 3, timeWindowMs: 60_000 } } });
    try {
      const b = e2.browser();
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) codes.push((await b.get('/auth/login')).statusCode);
      expect(codes).toEqual([302, 302, 302, 429, 429]);
      const limited = await b.get('/auth/login');
      expect(limited.body).toContain('操作太頻繁');
      expect(limited.headers['retry-after']).toBeDefined();
      // 回呼與登出也在同一個限制內
      expect((await b.get('/auth/callback?code=x&state=y')).statusCode).toBe(429);
      // 非 /auth/ 路徑不受限
      for (let i = 0; i < 10; i++) expect((await b.get('/healthz')).statusCode).toBe(200);
      // 另一個來源不受影響
      const other = await e2.app.inject({ url: '/auth/login', remoteAddress: '10.0.0.9' });
      expect(other.statusCode).toBe(302);
    } finally {
      await e2.close();
    }
  });

  it('X-Forwarded-For 不能用來繞過限制（TRUST_PROXY=1 只信任最後一層）', async () => {
    const e2 = await startAuthEnv({
      env: { TRUST_PROXY: '1' },
      deps: { authRateLimit: { max: 3, timeWindowMs: 60_000 } },
    });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 6; i++) {
        const r = await e2.app.inject({
          url: '/auth/login',
          headers: { 'x-forwarded-for': `9.9.9.${i}, 100.64.0.1` },
        });
        codes.push(r.statusCode);
      }
      // 最後一層（代理加的）固定，偽造的前面幾段不影響分桶
      expect(codes).toEqual([302, 302, 302, 429, 429, 429]);
    } finally {
      await e2.close();
    }
  });
});

describe('快取與日誌', () => {
  it('隨登入者而異的 HTML 帶 Cache-Control: private', async () => {
    const e2 = await startAuthEnv();
    try {
      const r = await e2.browser().get('/');
      expect(r.headers['content-type']).toContain('text/html');
      expect(String(r.headers['cache-control'])).toMatch(/private/);
    } finally {
      await e2.close();
    }
  });

  it('next 含中文：完整回呼成功、轉址為百分比編碼、已建立 session', async () => {
    const e2 = await startAuthEnv();
    try {
      await e2.addUser('alice@example.com', '小明');
      const b = e2.browser();
      const res = await b.loginWithGoogle(
        e2.google,
        { sub: 'g-alice', email: 'alice@example.com', name: '小明' },
        { next: '/中文' },
      );
      expect(res.statusCode).toBe(302);
      expect(res.headers.location).toBe('/%E4%B8%AD%E6%96%87');
      expect(b.lastSetCookie.join(';')).toContain('sid=');
    } finally {
      await e2.close();
    }
  });
});
