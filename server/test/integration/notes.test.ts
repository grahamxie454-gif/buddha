import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startAuthEnv, type AuthEnv, type Browser } from '../helpers/authEnv.js';
import { textOf } from '../helpers/reader.js';

/** 里程碑 5 驗收條件（docs/specs/milestones.md 里程碑 5）：個人筆記與閱讀進度。 */

let env: AuthEnv;
const q = async (sql: string, p: unknown[] = []) => (await env.db.pool.query(sql, p)).rows;

interface Member {
  id: number;
  b: Browser;
  csrf: string;
}

async function login(email: string, name?: string, opts: { owner?: boolean } = {}) {
  const id = await env.addUser(email, name);
  if (opts.owner) await q('UPDATE users SET is_owner = true WHERE id = $1', [id]);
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

const api = (
  m: Member,
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: unknown,
) => m.b.req({ method, url, payload: payload as object, headers: { 'x-csrf-token': m.csrf } });

const createNote = (m: Member, body: string, segment = '1.1', extra: object = {}) =>
  api(m, 'POST', '/api/notes', { scripture: 'mini', segment, body, ...extra });

const listNotes = (m: Member, segment = '1.1') =>
  m.b.get(`/api/notes?scripture=mini&segment=${encodeURIComponent(segment)}`);

let a: Member;
let bob: Member;
let owner: Member;
let leader: Member;

beforeAll(async () => {
  env = await startAuthEnv({ withBooks: true });
});
afterAll(async () => {
  await env.close();
});
beforeEach(async () => {
  await q('DELETE FROM notes');
  await q('DELETE FROM reading_progress');
  await q('DELETE FROM sessions');
  await q('DELETE FROM class_members');
  await q('DELETE FROM classes');
  await q('DELETE FROM users');
  owner = await login('owner@example.com', '站主', { owner: true });
  a = await login('a@example.com', '甲同學');
  bob = await login('b@example.com', '乙同學');
  leader = await login('leader@example.com', '班長');
  const cls = Number((await q(`INSERT INTO classes (name) VALUES ('週三班') RETURNING id`))[0].id);
  await q(
    `INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$2,'leader'),($1,$3,'member'),($1,$4,'member')`,
    [cls, leader.id, a.id, bob.id],
  );
});

describe('M5-1 訪客：不含任何筆記資料；API 401；/me/notes 302', () => {
  it('訪客的段落頁沒有筆記內容與「我的筆記」，只有「登入以寫筆記」', async () => {
    await createNote(a, '甲的秘密筆記 標記甲九');
    const g = env.browser();
    const res = await g.get('/mini/1.1/');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('登入以寫筆記');
    expect(res.body).toContain('/auth/login?next=%2Fmini%2F1.1%2F');
    expect(res.body).not.toContain('標記甲九');
    expect(res.body).not.toContain('我的筆記');
    expect(res.body).not.toContain('note-form');
    expect(res.body).not.toContain('csrf-token');
  });

  it('/api/notes* 與 /api/progress 對訪客一律 401 JSON（不含筆記資料）', async () => {
    const created = await createNote(a, '甲的筆記 標記甲七');
    const id = created.json().id;
    const g = env.browser();
    const csrfLess = { origin: 'https://study.example.ts.net' };
    for (const [method, url] of [
      ['GET', '/api/notes?scripture=mini&segment=1.1'],
      ['GET', `/api/notes/${id}`],
      ['POST', '/api/notes'],
      ['PATCH', `/api/notes/${id}`],
      ['DELETE', `/api/notes/${id}`],
      ['PUT', '/api/progress'],
    ] as const) {
      const res = await g.req({
        method,
        url,
        headers: csrfLess,
        ...(method === 'GET' || method === 'DELETE'
          ? {}
          : { payload: { scripture: 'mini', segment: '1.1', body: 'x' } }),
      });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
      expect(res.body).not.toContain('標記甲七');
      expect(res.json().error).toBe('請先登入');
    }
  });

  it('/me/notes 對訪客 302 到登入並記住位置', async () => {
    const res = await env.browser().get('/me/notes');
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/auth/login?next=%2Fme%2Fnotes');
  });
});

describe('M5-2 新增、編輯、刪除、跨裝置', () => {
  it('新增後，換裝置登入仍在；段落頁的「我的筆記」分頁以純文字列出；編輯、刪除即時持久化', async () => {
    const res = await createNote(a, '第一行\n第二行\n\n第四行');
    expect(res.statusCode).toBe(201);
    const note = res.json();
    expect(note).toMatchObject({
      scripture: 'mini',
      segment: '1.1',
      body: '第一行\n第二行\n\n第四行',
      visibility: 'private',
    });
    expect(typeof note.id).toBe('number');
    expect(res.headers['cache-control']).toBe('no-store');

    const dev2 = await anotherDevice('a@example.com');
    const list = await dev2.b.get('/api/notes?scripture=mini&segment=1.1');
    expect(list.statusCode).toBe(200);
    expect(list.json().notes.map((n: { id: number }) => n.id)).toEqual([note.id]);
    expect(list.headers['cache-control']).toBe('no-store');

    const page = await dev2.b.get('/mini/1.1/');
    expect(page.body).toMatch(/role="tab"[^>]*data-layer="notes"/);
    expect(page.body).toContain('我的筆記');
    expect(page.body).toContain('第一行\n第二行\n\n第四行');
    expect(page.body).toContain('note-form');
    expect(page.body).toContain('20000');

    const patched = await dev2.b.req({
      method: 'PATCH',
      url: `/api/notes/${note.id}`,
      payload: { body: '改過了' },
      headers: { 'x-csrf-token': dev2.csrf },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().body).toBe('改過了');
    expect((await listNotes(a)).json().notes[0].body).toBe('改過了');
    const rows = await q('SELECT body, updated_at > created_at AS edited FROM notes');
    expect(rows).toHaveLength(1);
    expect(rows[0].body).toBe('改過了');
    expect(rows[0].edited).toBe(true);

    const del = await api(a, 'DELETE', `/api/notes/${note.id}`);
    expect(del.statusCode).toBe(204);
    expect((await listNotes(a)).json().notes).toEqual([]);
    expect(await q('SELECT 1 FROM notes')).toHaveLength(0);
    expect((await api(a, 'DELETE', `/api/notes/${note.id}`)).statusCode).toBe(404);
  });

  it('同一段可有多則，最新的在前', async () => {
    const n1 = (await createNote(a, '先寫的')).json();
    const n2 = (await createNote(a, '後寫的')).json();
    const ids = (await listNotes(a)).json().notes.map((n: { id: number }) => n.id);
    expect(ids).toEqual([n2.id, n1.id]);
  });

  it('GET /api/notes 缺參數 400', async () => {
    expect((await a.b.get('/api/notes')).statusCode).toBe(400);
    expect((await a.b.get('/api/notes?scripture=mini')).statusCode).toBe(400);
  });
});

describe('M5-3 筆記屬於 (user, segment)', () => {
  it('A 在段 1.1 的筆記不出現在 1.2，也不出現在 B 的任何頁面', async () => {
    await createNote(a, '只在 1.1 的筆記 標記只在一之一');
    expect((await listNotes(a, '1.2')).json().notes).toEqual([]);
    expect((await a.b.get('/mini/1.2/')).body).not.toContain('標記只在一之一');
    expect((await a.b.get('/mini/1.1/')).body).toContain('標記只在一之一');

    expect((await listNotes(bob)).json().notes).toEqual([]);
    for (const url of ['/mini/1.1/', '/mini/1.2/', '/mini/Z1/', '/me/notes', '/mini/', '/']) {
      expect((await bob.b.get(url)).body, url).not.toContain('標記只在一之一');
    }
  });
});

describe('M5-4 權限：他人筆記一律 404（含站主、班長）；訪客 401', () => {
  it('B、站主、班長對 A 的筆記讀取／PATCH／DELETE 都是 404，資料不變', async () => {
    const note = (await createNote(a, '甲的私人筆記 標記私密一')).json();
    for (const who of [bob, owner, leader]) {
      const get = await who.b.get(`/api/notes/${note.id}`);
      expect(get.statusCode).toBe(404);
      expect(get.body).not.toContain('標記私密一');
      const patch = await api(who, 'PATCH', `/api/notes/${note.id}`, { body: '被改了' });
      expect(patch.statusCode).toBe(404);
      const del = await api(who, 'DELETE', `/api/notes/${note.id}`);
      expect(del.statusCode).toBe(404);
      expect((await listNotes(who)).json().notes).toEqual([]);
      expect((await who.b.get('/me/notes')).body).not.toContain('標記私密一');
    }
    const rows = await q('SELECT body FROM notes');
    expect(rows).toEqual([{ body: '甲的私人筆記 標記私密一' }]);
    // 不存在的 id 與他人的 id 無法區分
    const missing = await api(bob, 'PATCH', '/api/notes/999999', { body: 'x' });
    const theirs = await api(bob, 'PATCH', `/api/notes/${note.id}`, { body: 'x' });
    expect(missing.statusCode).toBe(theirs.statusCode);
    expect(missing.body).toBe(theirs.body);
    // 本人可讀、可改
    expect((await a.b.get(`/api/notes/${note.id}`)).json().body).toBe('甲的私人筆記 標記私密一');
  });

  it('不是數字的 id 回 404', async () => {
    expect((await api(a, 'PATCH', '/api/notes/abc', { body: 'x' })).statusCode).toBe(404);
    expect((await api(a, 'DELETE', '/api/notes/1e3')).statusCode).toBe(404);
  });
});

describe('M5-5 visibility 與 CSRF', () => {
  it('visibility 為 class／public／其他值回 400；private 或省略可以', async () => {
    for (const v of ['class', 'public', 'friends', 1, null]) {
      const res = await createNote(a, '內容', '1.1', { visibility: v });
      expect(res.statusCode, String(v)).toBe(400);
      expect(res.json().error).toMatch(/私人/);
    }
    expect(await q('SELECT 1 FROM notes')).toHaveLength(0);
    expect((await createNote(a, '內容', '1.1', { visibility: 'private' })).statusCode).toBe(201);
    expect((await createNote(a, '內容二')).statusCode).toBe(201);
    const note = (await createNote(a, '要被改')).json();
    expect(
      (await api(a, 'PATCH', `/api/notes/${note.id}`, { visibility: 'public' })).statusCode,
    ).toBe(400);
    expect(
      (await api(a, 'PATCH', `/api/notes/${note.id}`, { body: '新內容', visibility: 'class' }))
        .statusCode,
    ).toBe(400);
    expect((await q('SELECT visibility FROM notes WHERE id = $1', [note.id]))[0].visibility).toBe(
      'private',
    );
  });

  it('缺少或錯誤的 CSRF 權杖回 403，且不寫入', async () => {
    const note = (await createNote(a, '原內容')).json();
    const noTok = { origin: 'https://study.example.ts.net' };
    const bad = { ...noTok, 'x-csrf-token': 'wrong' };
    for (const headers of [noTok, bad]) {
      const post = await a.b.req({
        method: 'POST',
        url: '/api/notes',
        headers,
        payload: { scripture: 'mini', segment: '1.1', body: '新' },
      });
      expect(post.statusCode).toBe(403);
      expect(
        (
          await a.b.req({
            method: 'PATCH',
            url: `/api/notes/${note.id}`,
            headers,
            payload: { body: '被改' },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (await a.b.req({ method: 'DELETE', url: `/api/notes/${note.id}`, headers })).statusCode,
      ).toBe(403);
      expect(
        (
          await a.b.req({
            method: 'PUT',
            url: '/api/progress',
            headers,
            payload: { scripture: 'mini', segment: '1.1' },
          })
        ).statusCode,
      ).toBe(403);
    }
    expect(await q('SELECT body FROM notes')).toEqual([{ body: '原內容' }]);
    expect(await q('SELECT 1 FROM reading_progress')).toHaveLength(0);
  });

  it('頁面上的 CSRF 權杖可用於寫入', async () => {
    const tok = await a.b.csrfFromPage('/mini/1.1/');
    const res = await a.b.req({
      method: 'POST',
      url: '/api/notes',
      headers: { 'x-csrf-token': tok },
      payload: { scripture: 'mini', segment: '1.1', body: '用頁面權杖' },
    });
    expect(res.statusCode).toBe(201);
  });
});

describe('M5-6 驗證', () => {
  it('body 空白、缺少、非字串回 400 並有中文訊息', async () => {
    for (const body of ['', '   \n\t ', undefined, null, 12, ['x']]) {
      const res = await api(a, 'POST', '/api/notes', { scripture: 'mini', segment: '1.1', body });
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().error).toMatch(/[一-鿿]/);
      expect(res.json().error).toContain('筆記內容');
    }
    expect(await q('SELECT 1 FROM notes')).toHaveLength(0);
  });

  it('剛好 20,000 字可以；20,001 字回 400（以字元計，不是位元組）', async () => {
    const ok = await createNote(a, '字'.repeat(20000));
    expect(ok.statusCode).toBe(201);
    const tooLong = await createNote(a, '字'.repeat(20001));
    expect(tooLong.statusCode).toBe(400);
    expect(tooLong.json().error).toContain('20,000');
    // 代理對（emoji）算一個字
    expect((await createNote(a, '😀'.repeat(20000))).statusCode).toBe(201);
    expect((await createNote(a, '😀'.repeat(20001))).statusCode).toBe(400);
    expect(await q('SELECT 1 FROM notes')).toHaveLength(2);
  });

  it('編輯時同樣驗證', async () => {
    const note = (await createNote(a, '原內容')).json();
    expect((await api(a, 'PATCH', `/api/notes/${note.id}`, { body: '  ' })).statusCode).toBe(400);
    expect(
      (await api(a, 'PATCH', `/api/notes/${note.id}`, { body: '字'.repeat(20001) })).statusCode,
    ).toBe(400);
    expect((await api(a, 'PATCH', `/api/notes/${note.id}`, {})).statusCode).toBe(400);
    expect((await q('SELECT body FROM notes'))[0].body).toBe('原內容');
  });

  it('scripture 或 segment 不存在回 404（POST、GET、PUT progress）', async () => {
    const bad = [
      { scripture: 'nope', segment: '1.1' },
      { scripture: 'mini', segment: '9.9' },
      { scripture: 'mini', segment: 'Z2' }, // 科判節點存在但非段（未出版）
      { scripture: 'mini', segment: '1' }, // 非段的科判節點
    ];
    for (const p of bad) {
      expect((await api(a, 'POST', '/api/notes', { ...p, body: '內容' })).statusCode).toBe(404);
      expect(
        (await a.b.get(`/api/notes?scripture=${p.scripture}&segment=${p.segment}`)).statusCode,
      ).toBe(404);
      expect((await api(a, 'PUT', '/api/progress', p)).statusCode).toBe(404);
    }
    // 缺欄位或型別錯誤是 400
    expect((await api(a, 'POST', '/api/notes', { body: '內容' })).statusCode).toBe(400);
    expect((await api(a, 'PUT', '/api/progress', { scripture: 'mini' })).statusCode).toBe(400);
  });

  it('非公開經典：一般成員 404', async () => {
    await q(`UPDATE scriptures SET is_public = false WHERE code = 'mini'`);
    try {
      expect((await createNote(a, '內容')).statusCode).toBe(404);
      expect((await listNotes(a)).statusCode).toBe(404);
    } finally {
      await q(`UPDATE scriptures SET is_public = true WHERE code = 'mini'`);
    }
  });
});

describe('M5-7 輸出跳脫', () => {
  const evil = '<script>alert(1)</script>\n<img src=x onerror=alert(2)> & "引號" \'單\'';
  it('段落頁與 /me/notes 以純文字輸出，沒有可執行的標記', async () => {
    const note = (await createNote(a, evil)).json();
    expect(note.body).toBe(evil); // API 原樣回傳（JSON）
    for (const url of ['/mini/1.1/', '/me/notes']) {
      const res = await a.b.get(url);
      expect(res.body, url).not.toContain('<script>alert(1)');
      expect(res.body, url).not.toContain('<img src=x');
      expect(res.body, url).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    }
    expect(textOf((await a.b.get('/mini/1.1/')).body)).toContain('<script>alert(1)</script>');
  });
});

describe('M5-9 /me/notes', () => {
  it('空狀態', async () => {
    const res = await a.b.get('/me/notes');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('還沒有筆記');
    expect(res.headers['cache-control']).toMatch(/private/);
  });

  it('只列自己的，依經典與科判順序，每則有連結與前 80 字摘要', async () => {
    const long = '甲'.repeat(100);
    await createNote(a, '在乙一', 'Z1');
    await createNote(a, long, '1.2');
    await createNote(a, '在一之一第一則\n換行也要壓成空白', '1.1');
    await createNote(a, '在一之一第二則', '1.1');
    await createNote(bob, '乙同學的 標記只有乙', '1.1');
    const res = await a.b.get('/me/notes');
    expect(res.statusCode).toBe(200);
    const body = res.body;
    expect(body).not.toContain('標記只有乙');
    expect(body).not.toContain('還沒有筆記');
    // 段的順序：1.1 → 1.2 → Z1
    const hrefs = [...body.matchAll(/href="(\/mini\/[^"#]+\/)(?:#[^"]*)?"/g)].map((m) => m[1]);
    const uniq = [...new Set(hrefs)];
    expect(uniq.indexOf('/mini/1.1/')).toBeGreaterThan(-1);
    expect(uniq.indexOf('/mini/1.1/')).toBeLessThan(uniq.indexOf('/mini/1.2/'));
    expect(uniq.indexOf('/mini/1.2/')).toBeLessThan(uniq.indexOf('/mini/Z1/'));
    // 摘要：80 字加省略號；換行壓成空白
    expect(body).toContain('甲'.repeat(80) + '…');
    expect(body).not.toContain('甲'.repeat(81));
    expect(body).toContain('在一之一第一則 換行也要壓成空白');
    expect(body).toContain('第一之一');
    expect(body).toContain('迷你經典');
    // 每則連回段落頁的筆記分頁
    expect(body).toMatch(/href="\/mini\/1\.1\/#layer=notes"/);
  });

  it('頁首登入者有「我的筆記」連結', async () => {
    const res = await a.b.get('/');
    expect(res.body).toMatch(/<a[^>]*href="\/me\/notes"[^>]*>\s*我的筆記/);
    expect((await env.browser().get('/')).body).not.toContain('/me/notes');
  });
});

describe('M5-10 繼續閱讀存伺服器', () => {
  it('A 閱讀後，同帳號另一個瀏覽器的經典首頁橫幅指向該段', async () => {
    const put = await api(a, 'PUT', '/api/progress', { scripture: 'mini', segment: '1.2' });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ scripture: 'mini', segment: '1.2' });
    const dev2 = await anotherDevice('a@example.com');
    const home = await dev2.b.get('/mini/');
    expect(home.body).toMatch(/id="resume"(?![^>]*\bhidden)[^>]*>/);
    expect(home.body).toMatch(
      /id="resume-link"[^>]*href="\/mini\/1\.2\/"|href="\/mini\/1\.2\/"[^>]*id="resume-link"/,
    );
    expect(home.body).toContain('第一之二');
    // 再讀另一段：覆蓋，每經典一列
    await api(a, 'PUT', '/api/progress', { scripture: 'mini', segment: 'Z1' });
    expect(await q('SELECT 1 FROM reading_progress')).toHaveLength(1);
    expect((await dev2.b.get('/mini/')).body).toContain('href="/mini/Z1/"');
    // 入口頁卡片也用伺服器值
    expect((await dev2.b.get('/')).body).toMatch(
      /data-resume-for="mini"[^>]*>[\s\S]*?\/mini\/Z1\//,
    );
  });

  it('只能寫自己的紀錄：忽略 body 裡的 user_id；B 看不到 A 的進度；訪客沒有橫幅資料', async () => {
    await api(a, 'PUT', '/api/progress', {
      scripture: 'mini',
      segment: '1.2',
      user_id: bob.id,
      userId: bob.id,
    });
    const rows = await q('SELECT user_id FROM reading_progress');
    expect(rows).toEqual([{ user_id: String(a.id) }]);
    expect((await bob.b.get('/mini/')).body).not.toContain('href="/mini/1.2/" id="resume-link"');
    expect((await bob.b.get('/mini/')).body).toMatch(/id="resume"[^>]*\bhidden/);
    expect((await env.browser().get('/mini/')).body).toMatch(/id="resume"[^>]*\bhidden/);
  });

  it('GET 段落頁不會改動進度（GET 不改資料）', async () => {
    await a.b.get('/mini/1.2/');
    expect(await q('SELECT 1 FROM reading_progress')).toHaveLength(0);
  });
});

describe('M5-11 停用與外鍵', () => {
  it('停用後無法存取但筆記保留；恢復後仍在', async () => {
    const note = (await createNote(a, '停用前的筆記')).json();
    await q(`UPDATE users SET status = 'disabled' WHERE id = $1`, [a.id]);
    for (const res of [
      await listNotes(a),
      await a.b.get(`/api/notes/${note.id}`),
      await api(a, 'POST', '/api/notes', { scripture: 'mini', segment: '1.1', body: 'x' }),
      await api(a, 'PATCH', `/api/notes/${note.id}`, { body: 'x' }),
      await api(a, 'DELETE', `/api/notes/${note.id}`),
      await api(a, 'PUT', '/api/progress', { scripture: 'mini', segment: '1.1' }),
    ]) {
      expect(res.statusCode).toBe(401);
    }
    expect((await a.b.get('/me/notes')).statusCode).toBe(302);
    expect(await q('SELECT body FROM notes')).toEqual([{ body: '停用前的筆記' }]);
    await q(`UPDATE users SET status = 'active' WHERE id = $1`, [a.id]);
    const again = await anotherDevice('a@example.com');
    expect((await again.b.get('/api/notes?scripture=mini&segment=1.1')).json().notes).toHaveLength(
      1,
    );
  });

  it('notes 對 segments、scriptures 的外鍵是 RESTRICT：有筆記的段與經典刪不掉', async () => {
    await createNote(a, '被引用');
    const seg = Number((await q(`SELECT id FROM segments WHERE seg_id = '1.1'`))[0].id);
    await expect(q('DELETE FROM segments WHERE id = $1', [seg])).rejects.toMatchObject({
      code: '23503',
    });
    await expect(q(`DELETE FROM scriptures WHERE code = 'mini'`)).rejects.toMatchObject({
      code: '23503',
    });
    const fks = await q(
      `SELECT confrelid::regclass::text AS ref, confdeltype FROM pg_constraint
        WHERE conrelid = 'notes'::regclass AND contype = 'f'`,
    );
    const restrict = Object.fromEntries(fks.map((r) => [r.ref, r.confdeltype]));
    expect(restrict.segments).toBe('r');
    expect(restrict.scriptures).toBe('r');
  });
});

describe('寫入速率限制', () => {
  it('超過上限回 429（讀取不受限）', async () => {
    const e2 = await startAuthEnv({
      withBooks: true,
      deps: { notesRateLimit: { max: 3, timeWindowMs: 60_000 } },
    });
    try {
      await e2.addUser('r@example.com', '速率');
      const b = e2.browser();
      const csrf = await b.testLogin('r@example.com');
      const post = () =>
        b.req({
          method: 'POST',
          url: '/api/notes',
          headers: { 'x-csrf-token': csrf },
          payload: { scripture: 'mini', segment: '1.1', body: '內容' },
        });
      expect([await post(), await post(), await post()].map((r) => r.statusCode)).toEqual([
        201, 201, 201,
      ]);
      const limited = await post();
      expect(limited.statusCode).toBe(429);
      expect(limited.json().error).toContain('太頻繁');
      expect((await b.get('/api/notes?scripture=mini&segment=1.1')).statusCode).toBe(200);
    } finally {
      await e2.close();
    }
  });

  it('以登入者分桶：同一個 IP 的另一位使用者不受影響', async () => {
    const e2 = await startAuthEnv({
      withBooks: true,
      deps: { notesRateLimit: { max: 2, timeWindowMs: 60_000 } },
    });
    try {
      await e2.addUser('a@example.com', 'A');
      await e2.addUser('b@example.com', 'B');
      const send = async (b: ReturnType<typeof e2.browser>, csrf: string) =>
        (
          await b.req({
            method: 'POST',
            url: '/api/notes',
            headers: { 'x-csrf-token': csrf },
            payload: { scripture: 'mini', segment: '1.1', body: '內容' },
          })
        ).statusCode;
      const a = e2.browser();
      const bb = e2.browser();
      const ca = await a.testLogin('a@example.com');
      const cb = await bb.testLogin('b@example.com');
      expect([await send(a, ca), await send(a, ca), await send(a, ca)]).toEqual([201, 201, 429]);
      expect(await send(bb, cb)).toBe(201);
    } finally {
      await e2.close();
    }
  });
});
