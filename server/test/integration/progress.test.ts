import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startAuthEnv, type AuthEnv, type Browser } from '../helpers/authEnv.js';

/** 繼續閱讀（閱讀進度）；個人筆記已併入留言（ADR 0054），舊的 /api/notes 與 /me/notes 已移除。 */

let env: AuthEnv;
const q = async (sql: string, p: unknown[] = []) => (await env.db.pool.query(sql, p)).rows;

interface Member {
  id: number;
  b: Browser;
  csrf: string;
}

async function login(email: string, name?: string) {
  const id = await env.addUser(email, name);
  const b = env.browser();
  const csrf = await b.testLogin(email);
  return { id, b, csrf } satisfies Member;
}

/** 以同一個人開第二個瀏覽器（換裝置） */
async function anotherDevice(email: string) {
  const b = env.browser();
  const csrf = await b.testLogin(email);
  return { b, csrf };
}

const put = (m: Member, payload: object) =>
  m.b.req({ method: 'PUT', url: '/api/progress', payload, headers: { 'x-csrf-token': m.csrf } });

let a: Member;
let bob: Member;

beforeAll(async () => {
  env = await startAuthEnv({ withBooks: true });
});
afterAll(async () => {
  await env.close();
});
beforeEach(async () => {
  await q('DELETE FROM reading_progress');
  await q('DELETE FROM sessions');
  await q('DELETE FROM users');
  a = await login('a@example.com', '甲同學');
  bob = await login('b@example.com', '乙同學');
});

describe('訪客與舊網址', () => {
  it('/api/progress 對訪客 401 JSON', async () => {
    const res = await env.browser().req({
      method: 'PUT',
      url: '/api/progress',
      headers: { origin: 'https://study.example.ts.net' },
      payload: { scripture: 'mini', segment: '1.1' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('請先登入');
  });

  it('段落頁沒有「我的筆記」，訪客看到「登入以留言」', async () => {
    const res = await env.browser().get('/mini/1.1/');
    expect(res.body).toContain('登入以留言');
    expect(res.body).not.toContain('我的筆記');
    const mine = await a.b.get('/mini/1.1/');
    expect(mine.body).not.toContain('我的筆記');
    expect(mine.body).toContain('id="comments-root"');
  });

  it('舊的 /api/notes 不存在（404）', async () => {
    const res = await a.b.get('/api/notes?scripture=mini&segment=1.1');
    expect(res.statusCode).toBe(404);
  });

  it('/me/notes：訪客 302 到登入；登入者 301 到 /me/comments；頁首連結是「我的留言」', async () => {
    const g = await env.browser().get('/me/notes');
    expect(g.statusCode).toBe(302);
    expect(g.headers.location).toBe('/auth/login?next=%2Fme%2Fnotes');
    const r = await a.b.get('/me/notes');
    expect(r.statusCode).toBe(301);
    expect(r.headers.location).toBe('/me/comments');
    const home = await a.b.get('/');
    expect(home.body).toMatch(/<a[^>]*href="\/me\/comments"[^>]*>\s*我的留言/);
    expect(home.body).not.toContain('/me/notes');
  });
});

describe('繼續閱讀存伺服器', () => {
  it('A 閱讀後，同帳號另一個瀏覽器的經典首頁橫幅指向該段', async () => {
    const res = await put(a, { scripture: 'mini', segment: '1.2' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ scripture: 'mini', segment: '1.2' });
    const dev2 = await anotherDevice('a@example.com');
    const home = await dev2.b.get('/mini/');
    expect(home.body).toContain('id="resume"');
    expect(home.body).toMatch(
      /id="resume-link"[^>]*href="\/mini\/1\.2\/"|href="\/mini\/1\.2\/"[^>]*id="resume-link"/,
    );
    expect(home.body).toContain('第一之二');
    // 再讀另一段：覆蓋，每經典一列
    await put(a, { scripture: 'mini', segment: 'Z1' });
    expect(await q('SELECT 1 FROM reading_progress')).toHaveLength(1);
    expect((await dev2.b.get('/mini/')).body).toContain('href="/mini/Z1/"');
    // 入口頁卡片也用伺服器值
    expect((await dev2.b.get('/')).body).toMatch(
      /data-resume-for="mini"[^>]*>[\s\S]*?\/mini\/Z1\//,
    );
  });

  it('只能寫自己的紀錄：忽略 body 裡的 user_id；B 看不到 A 的進度；訪客沒有橫幅與卡片閱讀點', async () => {
    await put(a, { scripture: 'mini', segment: '1.2', user_id: bob.id, userId: bob.id });
    expect(await q('SELECT user_id FROM reading_progress')).toEqual([{ user_id: String(a.id) }]);
    expect((await bob.b.get('/mini/')).body).not.toContain('href="/mini/1.2/" id="resume-link"');
    // 沒有自己紀錄的登入者與訪客：根本不輸出橫幅與卡片上的閱讀點（ADR 0069）
    expect((await bob.b.get('/mini/')).body).not.toContain('id="resume"');
    expect((await env.browser().get('/mini/')).body).not.toContain('id="resume"');
    expect((await bob.b.get('/')).body).not.toContain('data-resume-for');
    expect((await env.browser().get('/')).body).not.toContain('data-resume-for');
  });

  it('GET 段落頁不會改動進度（GET 不改資料）', async () => {
    await a.b.get('/mini/1.2/');
    expect(await q('SELECT 1 FROM reading_progress')).toHaveLength(0);
  });

  it('缺參數 400、段不存在 404、缺 CSRF 403；停用後 401', async () => {
    expect((await put(a, { scripture: 'mini' })).statusCode).toBe(400);
    expect((await put(a, { scripture: 'mini', segment: 'nope' })).statusCode).toBe(404);
    expect((await put(a, { scripture: 'nope', segment: '1.1' })).statusCode).toBe(404);
    const noCsrf = await a.b.req({
      method: 'PUT',
      url: '/api/progress',
      payload: { scripture: 'mini', segment: '1.1' },
    });
    expect(noCsrf.statusCode).toBe(403);
    await q(`UPDATE users SET status = 'disabled' WHERE id = $1`, [a.id]);
    expect((await put(a, { scripture: 'mini', segment: '1.1' })).statusCode).toBe(401);
  });
});

describe('寫入速率限制', () => {
  it('超過上限回 429；以登入者分桶，另一位使用者不受影響', async () => {
    const e2 = await startAuthEnv({
      withBooks: true,
      deps: { progressRateLimit: { max: 2, timeWindowMs: 60_000 } },
    });
    try {
      await e2.addUser('a@example.com', 'A');
      await e2.addUser('b@example.com', 'B');
      const send = async (b: ReturnType<typeof e2.browser>, csrf: string) =>
        (
          await b.req({
            method: 'PUT',
            url: '/api/progress',
            headers: { 'x-csrf-token': csrf },
            payload: { scripture: 'mini', segment: '1.1' },
          })
        ).statusCode;
      const x = e2.browser();
      const y = e2.browser();
      const cx = await x.testLogin('a@example.com');
      const cy = await y.testLogin('b@example.com');
      expect([await send(x, cx), await send(x, cx), await send(x, cx)]).toEqual([200, 200, 429]);
      expect(await send(y, cy)).toBe(200);
    } finally {
      await e2.close();
    }
  });
});
