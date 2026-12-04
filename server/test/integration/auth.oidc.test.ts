import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AUTH_BASE_URL,
  DENIED_TEXT,
  startAuthEnv,
  type AuthEnv,
  type Browser,
} from '../helpers/authEnv.js';
import type { TokenTamper } from '../helpers/fakeGoogle.js';

/**
 * Google 登入（M4-1…M4-6）。Google 以本機假提供者取代（真的 HTTP 伺服器、JWKS、token 端點），
 * 因此 /auth/callback 的驗證碼（openid-client：簽章、iss、aud、exp、nonce、state、PKCE）走真實路徑。
 */
let env: AuthEnv;
const count = async (sql: string, p: unknown[] = []) =>
  Number((await env.db.pool.query(sql, p)).rows[0].n);
const sessions = () => count('SELECT count(*)::int AS n FROM sessions');
const users = () => count('SELECT count(*)::int AS n FROM users');
const auditActions = async () =>
  (await env.db.pool.query('SELECT action, actor_label, detail FROM audit_log ORDER BY id')).rows;

const ALICE = { sub: 'g-alice', email: 'alice@example.com', name: 'Alice Google' };

beforeAll(async () => {
  env = await startAuthEnv({ withBooks: true });
});
afterAll(async () => {
  await env.close();
});
beforeEach(async () => {
  await env.db.pool.query('DELETE FROM sessions');
  await env.db.pool.query('DELETE FROM audit_log');
  await env.db.pool.query('DELETE FROM users');
  await env.addUser('alice@example.com', 'alice');
  await env.addUser('bob@example.com', '小華');
});

describe('GET /auth/login（M4-1）', () => {
  it('轉到 Google 授權端點，redirect_uri = BASE_URL + /auth/callback，帶 state、nonce、PKCE（S256）', async () => {
    const b = env.browser();
    const res = await b.get('/auth/login');
    expect(res.statusCode).toBe(302);
    const loc = new URL(res.headers.location as string);
    expect(loc.origin).toBe(env.google.issuer);
    const p = loc.searchParams;
    expect(p.get('redirect_uri')).toBe(`${AUTH_BASE_URL}/auth/callback`);
    expect(p.get('client_id')).toBe(env.google.clientId);
    expect(p.get('response_type')).toBe('code');
    expect(p.get('scope')).toBe('openid email profile');
    expect(p.get('code_challenge_method')).toBe('S256');
    expect(p.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(p.get('state')!.length).toBeGreaterThanOrEqual(32);
    expect(p.get('nonce')!.length).toBeGreaterThanOrEqual(32);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('每次登入的 state、nonce、challenge 都不同', async () => {
    const a = new URL((await env.browser().get('/auth/login')).headers.location as string);
    const b = new URL((await env.browser().get('/auth/login')).headers.location as string);
    for (const k of ['state', 'nonce', 'code_challenge']) {
      expect(a.searchParams.get(k)).not.toBe(b.searchParams.get(k));
    }
  });

  it('暫存 cookie oauth_tx：HttpOnly、SameSite=Lax、Secure、__Host- 前綴、10 分鐘、已簽章', async () => {
    const b = env.browser();
    await b.get('/auth/login');
    const raw = b.lastSetCookie.find((c) => c.startsWith('__Host-oauth_tx='))!;
    expect(raw).toBeDefined();
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=Lax/i);
    expect(raw).toMatch(/;\s*Secure/i);
    expect(raw).toMatch(/Path=\//i);
    expect(raw).not.toMatch(/Domain=/i);
    expect(raw).toMatch(/Max-Age=600/i);
    // 簽章格式 value.signature；內容竄改後回呼會被拒（見下）
    expect(decodeURIComponent(raw.split(';')[0]!.split('=').slice(1).join('='))).toMatch(
      /\.[A-Za-z0-9+/_-]+$/,
    );
  });

  it('尚未設定 Google 憑證時顯示說明頁（503），不當機', async () => {
    const e2 = await startAuthEnv({ env: { GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' } });
    try {
      const res = await e2.browser().get('/auth/login');
      expect(res.statusCode).toBe(503);
      expect(res.body).toContain('登入尚未開放');
    } finally {
      await e2.close();
    }
  });
});

describe('登入成功（M4-2、M4-5）', () => {
  it('名單內帳號登入：回到首頁、頁首顯示名稱與登出；寫入 google_sub 與 last_login_at；留下紀錄', async () => {
    const b = env.browser();
    const res = await b.loginWithGoogle(env.google, ALICE);
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/');
    const home = await b.get('/');
    // 名單的顯示名稱仍是預設（@ 前面），首次登入改用 Google 名稱
    expect(home.body).toContain('Alice Google');
    expect(home.body).toContain('登出');
    expect(home.body).not.toContain('>登入<');
    const u = (
      await env.db.pool.query(
        `SELECT google_sub, last_login_at, display_name FROM users WHERE email='alice@example.com'`,
      )
    ).rows[0];
    expect(u.google_sub).toBe('g-alice');
    expect(u.last_login_at).toBeInstanceOf(Date);
    expect(u.display_name).toBe('Alice Google');
    const log = await auditActions();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ action: 'auth.login', actor_label: 'alice@example.com' });
    expect(log[0].detail).toMatchObject({ via: 'google', firstLogin: true });
  });

  it('名單上已由站主指定的顯示名稱不被 Google 名稱覆蓋', async () => {
    const b = env.browser();
    await b.loginWithGoogle(env.google, { sub: 'g-bob', email: 'bob@example.com', name: 'Robert' });
    const home = await b.get('/');
    expect(home.body).toContain('小華');
    expect(home.body).not.toContain('Robert');
  });

  it('email 不分大小寫比對名單', async () => {
    const b = env.browser();
    const res = await b.loginWithGoogle(env.google, { ...ALICE, email: 'ALICE@Example.COM' });
    expect(res.statusCode).toBe(302);
    expect(await sessions()).toBe(1);
  });

  it('之後以 google_sub 識別：Google 端 email 改變（且不在名單內）仍可登入同一個人', async () => {
    await env.browser().loginWithGoogle(env.google, ALICE);
    const b = env.browser();
    const res = await b.loginWithGoogle(env.google, { ...ALICE, email: 'alice.new@gmail.com' });
    expect(res.statusCode).toBe(302);
    const me = (await b.get('/api/me')).json();
    expect(me.email).toBe('alice@example.com');
    expect(await users()).toBe(2); // 沒有建立新使用者
  });

  it('登入後回到 next 指定的站內頁面', async () => {
    const b = env.browser();
    const res = await b.loginWithGoogle(env.google, ALICE, { next: '/mini/Z1/?x=1#layer=hezhu' });
    expect(res.headers.location).toBe('/mini/Z1/?x=1#layer=hezhu');
    const page = await b.get('/mini/Z1/');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Alice Google');
    expect(page.body).not.toContain('登入以寫筆記');
  });

  it('已登入者再開 /auth/login：直接回 next，不再去 Google', async () => {
    const b = env.browser();
    await b.loginWithGoogle(env.google, ALICE);
    const res = await b.get('/auth/login?next=/mini/Z1/');
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/mini/Z1/');
  });

  it('登入成功會換新 session，並刪除請求帶來的舊 session（防 session fixation）', async () => {
    const b = env.browser();
    await b.testLogin('bob@example.com');
    const old = b.cookie('__Host-sid')!;
    // 在別的分頁先開始登入流程，取得 oauth_tx，再帶著舊 session 完成回呼
    const other = env.browser();
    const start = await other.get('/auth/login');
    b.jar.set('__Host-oauth_tx', other.jar.get('__Host-oauth_tx')!);
    const { path } = env.google.authorize(start.headers.location as string, ALICE);
    const res = await b.get(path);
    expect(res.statusCode).toBe(302);
    expect(b.cookie('__Host-sid')).not.toBe(old);
    expect((await b.get('/api/me')).json().email).toBe('alice@example.com');
    expect(await sessions()).toBe(1); // 舊的已刪除
  });
});

describe('拒絕登入（M4-3、M4-4、M4-5）', () => {
  it('不在名單：403、友善訊息、沒有 session、沒有新使用者；不洩漏名單內的其他人', async () => {
    const b = env.browser();
    const res = await b.loginWithGoogle(env.google, {
      sub: 'g-eve',
      email: 'eve@example.com',
      name: 'Eve',
    });
    expect(res.statusCode).toBe(403);
    expect(res.body).toContain(DENIED_TEXT);
    expect(res.body).not.toContain('alice@example.com');
    expect(res.body).not.toContain('bob@example.com');
    expect(res.body).not.toContain('小華');
    expect(b.cookie('__Host-sid')).toBeUndefined();
    expect(await sessions()).toBe(0);
    expect(await users()).toBe(2);
    expect((await b.get('/api/me')).statusCode).toBe(401);
    const log = await auditActions();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ action: 'auth.denied', actor_label: 'eve@example.com' });
    expect(log[0].detail).toEqual({ reason: 'not_listed' });
  });

  it('停用的帳號：同樣的拒絕畫面（不透露原因），不建立 session', async () => {
    await env.db.pool.query(`UPDATE users SET status='disabled' WHERE email='alice@example.com'`);
    const b = env.browser();
    const res = await b.loginWithGoogle(env.google, ALICE);
    expect(res.statusCode).toBe(403);
    expect(res.body).toContain(DENIED_TEXT);
    expect(await sessions()).toBe(0);
    expect((await auditActions())[0].detail).toEqual({ reason: 'disabled' });
  });

  it('已綁定 google_sub 的帳號被停用後，用同一個 Google 帳號也不能登入', async () => {
    await env.browser().loginWithGoogle(env.google, ALICE);
    await env.db.pool.query(`UPDATE users SET status='disabled' WHERE email='alice@example.com'`);
    const res = await env.browser().loginWithGoogle(env.google, ALICE);
    expect(res.statusCode).toBe(403);
  });

  it('email_verified=false：拒絕（403），沒有 session，也不綁定 google_sub', async () => {
    const b = env.browser();
    const res = await b.loginWithGoogle(env.google, { ...ALICE, email_verified: false });
    expect(res.statusCode).toBe(403);
    expect(res.body).toContain('尚未通過 Google 驗證');
    expect(await sessions()).toBe(0);
    const u = (
      await env.db.pool.query(`SELECT google_sub FROM users WHERE email='alice@example.com'`)
    ).rows[0];
    expect(u.google_sub).toBeNull();
    expect((await auditActions())[0].detail).toEqual({ reason: 'email_unverified' });
  });

  it('名單列已綁定另一個 Google 帳號：拒絕且不覆蓋', async () => {
    await env.db.pool.query(
      `UPDATE users SET google_sub='g-original' WHERE email='alice@example.com'`,
    );
    const b = env.browser();
    const res = await b.loginWithGoogle(env.google, { ...ALICE, sub: 'g-someone-else' });
    expect(res.statusCode).toBe(403);
    expect(res.body).toContain(DENIED_TEXT);
    const u = (
      await env.db.pool.query(`SELECT google_sub FROM users WHERE email='alice@example.com'`)
    ).rows[0];
    expect(u.google_sub).toBe('g-original');
    expect((await auditActions())[0].detail).toEqual({ reason: 'sub_mismatch' });
  });
});

describe('回呼驗證失敗：400 且不建立 session（M4-6）', () => {
  async function expectRejected(res: { statusCode: number; body: string }, b: Browser) {
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('登入');
    expect(await sessions()).toBe(0);
    expect(b.cookie('__Host-sid')).toBeUndefined();
    expect((await b.get('/api/me')).statusCode).toBe(401);
    // 錯誤畫面不含技術細節
    expect(res.body).not.toMatch(/nonce|signature|JWT|jose|openid/i);
  }

  it('state 不符', async () => {
    const b = env.browser();
    const start = await b.get('/auth/login');
    const { path } = env.google.authorize(start.headers.location as string, ALICE);
    const forged = path.replace(/state=[^&]+/, 'state=forged-state');
    await expectRejected(await b.get(forged), b);
  });

  it('沒有 state 參數', async () => {
    const b = env.browser();
    const start = await b.get('/auth/login');
    const { path } = env.google.authorize(start.headers.location as string, ALICE);
    await expectRejected(await b.get(path.replace(/&state=[^&]+/, '')), b);
  });

  it('state 重複出現（陣列）', async () => {
    const b = env.browser();
    const start = await b.get('/auth/login');
    const { path, state } = env.google.authorize(start.headers.location as string, ALICE);
    await expectRejected(await b.get(`${path}&state=${state}`), b);
  });

  it('沒有 oauth_tx cookie（例如直接開回呼網址、或別的瀏覽器）', async () => {
    const b = env.browser();
    const start = await env.browser().get('/auth/login');
    const { path } = env.google.authorize(start.headers.location as string, ALICE);
    await expectRejected(await b.get(path), b);
  });

  it('oauth_tx cookie 被竄改（簽章不符）', async () => {
    const b = env.browser();
    const start = await b.get('/auth/login');
    const { path } = env.google.authorize(start.headers.location as string, ALICE);
    const name = '__Host-oauth_tx';
    const v = decodeURIComponent(b.cookie(name)!);
    const [payload, sig] = [v.slice(0, v.lastIndexOf('.')), v.slice(v.lastIndexOf('.') + 1)];
    const tx = JSON.parse(Buffer.from(payload, 'base64url').toString());
    tx.x = '/admin'; // 想改掉登入後的去處
    const forged = `${Buffer.from(JSON.stringify(tx)).toString('base64url')}.${sig}`;
    b.jar.set(name, { name, value: encodeURIComponent(forged), raw: '' });
    await expectRejected(await b.get(path), b);
  });

  it('oauth_tx 超過 10 分鐘', async () => {
    const b = env.browser();
    const start = await b.get('/auth/login');
    const { path } = env.google.authorize(start.headers.location as string, ALICE);
    const real = Date.now;
    Date.now = () => real() + 11 * 60 * 1000;
    try {
      await expectRejected(await b.get(path), b);
    } finally {
      Date.now = real;
    }
  });

  it('PKCE 不符（授權請求的 code_challenge 與我們持有的 verifier 對不上）', async () => {
    const b = env.browser();
    const start = await b.get('/auth/login');
    const auth = new URL(start.headers.location as string);
    auth.searchParams.set('code_challenge', 'x'.repeat(43));
    const { path } = env.google.authorize(auth, ALICE);
    await expectRejected(await b.get(path), b);
  });

  it.each<[string, TokenTamper]>([
    ['nonce 不符', { nonce: 'attacker-nonce' }],
    ['ID 權杖沒有 nonce', { nonce: null }],
    ['aud 不是我們的 client_id', { aud: 'someone-elses-client-id' }],
    ['iss 不是 Google 的發行者', { iss: 'https://evil.example.com' }],
    ['ID 權杖已過期', { expiresIn: -3600 }],
    ['用別把金鑰簽（簽章驗不過）', { wrongKey: true }],
    ['簽好之後竄改內容（改成別人的 email）', { tamperPayload: { email: 'bob@example.com' } }],
    ['回應沒有 ID 權杖', { noIdToken: true }],
  ])('ID 權杖：%s', async (_name, tamper) => {
    const b = env.browser();
    const res = await b.loginWithGoogle(env.google, ALICE, { tamper });
    await expectRejected(res, b);
  });

  it('Google 回報錯誤（使用者按取消）：友善訊息、不當機', async () => {
    const b = env.browser();
    const start = await b.get('/auth/login');
    const state = new URL(start.headers.location as string).searchParams.get('state')!;
    const res = await b.get(`/auth/callback?error=access_denied&state=${state}`);
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('沒有完成 Google 登入');
    expect(await sessions()).toBe(0);
  });

  it('重放同一個回呼：第二次被拒，不會多一個 session', async () => {
    const b = env.browser();
    const start = await b.get('/auth/login');
    const { path } = env.google.authorize(start.headers.location as string, ALICE);
    const txCookie = b.jar.get('__Host-oauth_tx')!;
    const first = await b.get(path);
    expect(first.statusCode).toBe(302);
    expect(await sessions()).toBe(1);
    expect(b.cookie('__Host-oauth_tx')).toBeUndefined(); // 已清除
    const tokenCalls = env.google.tokenRequests;

    // 攻擊者握有舊的回呼網址與（假設還留著的）oauth_tx cookie
    const replay = env.browser();
    replay.jar.set(txCookie.name, txCookie);
    const second = await replay.get(path);
    expect(second.statusCode).toBe(400);
    expect(await sessions()).toBe(1);
    expect(env.google.tokenRequests).toBe(tokenCalls); // 根本沒再去問 Google
    // 沒有 cookie 的重放同樣被拒
    expect((await env.browser().get(path)).statusCode).toBe(400);
  });
});

describe('next 參數：不當開放轉址（M4-6）', () => {
  it.each([
    'https://evil.com',
    'http://evil.com/x',
    '//evil.com',
    '//evil.com/path',
    '/\\evil.com',
    'javascript:alert(1)',
    '/auth/logout',
  ])('next=%s 被忽略，登入後轉到 /', async (next) => {
    const b = env.browser();
    const res = await b.loginWithGoogle(env.google, ALICE, { next });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/');
  });

  it('已登入者帶外部 next 開 /auth/login 也只轉到 /', async () => {
    const b = env.browser();
    await b.testLogin('alice@example.com');
    const res = await b.get('/auth/login?next=https://evil.com');
    expect(res.headers.location).toBe('/');
  });
});
