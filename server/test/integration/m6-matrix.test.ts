import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMAILS, startAdminEnv, type AdminEnv, type Session } from '../helpers/adminEnv.js';

/**
 * M6-1／2／3／4／15／16：架構 §6.4 的每個路由 × 每種角色逐項斷言，
 * 並遍歷 app 實際註冊的路由表：每個 /admin 路由都必須在下表有一列；每個非 GET 路由都必須有 CSRF 檢查。
 */
let t: AdminEnv;
let visitor: Session['b'];
let member: Session;
let loner: Session;
let leaderA: Session;
let owner: Session;

beforeAll(async () => {
  t = await startAdminEnv();
  owner = await t.login(EMAILS.owner);
  leaderA = await t.login(EMAILS.leaderA);
  member = await t.login(EMAILS.memberA);
  loner = await t.login(EMAILS.loner);
  visitor = t.env.browser();
});
afterAll(async () => {
  await t.close();
});

interface Row {
  method: 'GET' | 'POST';
  /** Fastify 路由樣式 */
  pattern: string;
  /** 各角色預期；undefined＝不在矩陣內（會改資料、由操作測試涵蓋） */
  visitor: number;
  member: number;
  /** 班長對「自己班」 */
  leaderOwn?: number;
  /** 班長對「他班」（班級路由） */
  leaderOther?: number;
  owner?: number;
}

const ROWS: Row[] = [
  { method: 'GET', pattern: '/admin', visitor: 302, member: 403, leaderOwn: 200, owner: 200 },
  { method: 'GET', pattern: '/admin/users', visitor: 302, member: 403, leaderOwn: 403, owner: 200 },
  { method: 'POST', pattern: '/admin/users', visitor: 302, member: 403, leaderOwn: 403 },
  { method: 'POST', pattern: '/admin/users/:id', visitor: 302, member: 403, leaderOwn: 403 },
  {
    method: 'POST',
    pattern: '/admin/users/:id/status',
    visitor: 302,
    member: 403,
    leaderOwn: 403,
  },
  {
    method: 'GET',
    pattern: '/admin/classes',
    visitor: 302,
    member: 403,
    leaderOwn: 200,
    owner: 200,
  },
  { method: 'POST', pattern: '/admin/classes', visitor: 302, member: 403, leaderOwn: 403 },
  {
    method: 'POST',
    pattern: '/admin/classes/:id',
    visitor: 302,
    member: 403,
    leaderOwn: 403,
    leaderOther: 404,
  },
  {
    method: 'POST',
    pattern: '/admin/classes/:id/archive',
    visitor: 302,
    member: 403,
    leaderOwn: 403,
    leaderOther: 404,
  },
  {
    method: 'POST',
    pattern: '/admin/classes/:id/unarchive',
    visitor: 302,
    member: 403,
    leaderOwn: 403,
    leaderOther: 404,
  },
  {
    method: 'GET',
    pattern: '/admin/classes/:id',
    visitor: 302,
    member: 403,
    leaderOwn: 200,
    leaderOther: 404,
    owner: 200,
  },
  {
    method: 'POST',
    pattern: '/admin/classes/:id/members',
    visitor: 302,
    member: 403,
    leaderOther: 404,
  },
  {
    method: 'POST',
    pattern: '/admin/classes/:id/members/:userId/remove',
    visitor: 302,
    member: 403,
    leaderOther: 404,
  },
  {
    method: 'POST',
    pattern: '/admin/classes/:id/members/:userId/role',
    visitor: 302,
    member: 403,
    leaderOwn: 403,
    leaderOther: 404,
  },
  {
    method: 'POST',
    pattern: '/admin/classes/:id/books',
    visitor: 302,
    member: 403,
    leaderOwn: 403,
    leaderOther: 404,
  },
  {
    method: 'POST',
    pattern: '/admin/classes/:id/weekly',
    visitor: 302,
    member: 403,
    leaderOther: 404,
  },
  {
    method: 'POST',
    pattern: '/admin/classes/:id/weekly/range',
    visitor: 302,
    member: 403,
    leaderOther: 404,
  },
  {
    method: 'POST',
    pattern: '/admin/classes/:id/weekly/clear',
    visitor: 302,
    member: 403,
    leaderOther: 404,
  },
  {
    method: 'POST',
    pattern: '/admin/classes/:id/invites',
    visitor: 302,
    member: 403,
    leaderOther: 404,
  },
  {
    method: 'POST',
    pattern: '/admin/classes/:id/invites/:inviteId/revoke',
    visitor: 302,
    member: 403,
    leaderOther: 404,
  },
  { method: 'GET', pattern: '/admin/books', visitor: 302, member: 403, leaderOwn: 403, owner: 200 },
  { method: 'POST', pattern: '/admin/books/:code', visitor: 302, member: 403, leaderOwn: 403 },
  {
    method: 'POST',
    pattern: '/admin/books/:code/layers/:layerId',
    visitor: 302,
    member: 403,
    leaderOwn: 403,
  },
  {
    method: 'GET',
    pattern: '/admin/placement',
    visitor: 302,
    member: 403,
    leaderOwn: 403,
  },
  { method: 'POST', pattern: '/admin/placement/edit', visitor: 302, member: 403, leaderOwn: 403 },
  { method: 'POST', pattern: '/admin/placement/apply', visitor: 302, member: 403, leaderOwn: 403 },
  {
    method: 'GET',
    pattern: '/admin/comments',
    visitor: 302,
    member: 403,
    leaderOwn: 200,
    owner: 200,
  },
  {
    method: 'POST',
    pattern: '/admin/comments/:id/hide',
    visitor: 302,
    member: 403,
    leaderOwn: 404,
    owner: 404,
  },
  {
    method: 'POST',
    pattern: '/admin/comments/:id/unhide',
    visitor: 302,
    member: 403,
    leaderOwn: 404,
    owner: 404,
  },
  // 講記回報（ADR 0047）：班長看自己班的、站主看全部；:id 在矩陣裡填不成真的 id，所以處理一律 404（越權另有專門測試）
  {
    method: 'GET',
    pattern: '/admin/lecture-reports',
    visitor: 302,
    member: 403,
    leaderOwn: 200,
    owner: 200,
  },
  {
    method: 'POST',
    pattern: '/admin/lecture-reports/:id/done',
    visitor: 302,
    member: 403,
    leaderOwn: 404,
    owner: 404,
  },
  { method: 'GET', pattern: '/admin/audit', visitor: 302, member: 403, leaderOwn: 403, owner: 200 },
];

const norm = (u: string) => u.replace(/\/+$/, '').replace(/:[A-Za-z]+/g, ':p') || '/';

const fill = (pattern: string, classId: number) =>
  pattern
    .replace('/classes/:id', `/classes/${classId}`)
    .replace('/users/:id', `/users/${t.ids.memberA}`)
    .replace(':userId', String(t.ids.memberB))
    .replace(':inviteId', '999999')
    .replace(':layerId', '999999')
    .replace(':code', 'mini');

/** 會被拒絕的請求不得改變任何資料：與管理有關的表全部快照。 */
async function snapshot(): Promise<string> {
  const out: unknown[] = [];
  for (const [table, order] of [
    ['users', 'id'],
    ['classes', 'id'],
    ['class_members', 'class_id, user_id'],
    ['class_scriptures', 'class_id, scripture_id'],
    ['class_layers', 'class_id, layer_id'],
    ['weekly_study', 'class_id, scripture_id'],
  ] as const) {
    out.push(await t.q(`SELECT * FROM ${table} ORDER BY ${order}`));
  }
  out.push(await t.q(`SELECT count(*) FROM audit_log WHERE action NOT LIKE 'auth.%'`));
  return JSON.stringify(out);
}

const FORMS: Record<string, Record<string, string | string[]>> = {
  '/admin/users': { email: 'new@example.com', displayName: '新人' },
  '/admin/users/:p': { displayName: '改名' },
  '/admin/users/:p/status': { status: 'disabled' },
  '/admin/classes': { name: '丙班' },
  '/admin/classes/:p': { name: '改名班' },
  '/admin/classes/:p/members': { email: EMAILS.loner },
  '/admin/classes/:p/members/:p/role': { role: 'leader' },
  '/admin/classes/:p/books': { scripture: 'mini' },
  '/admin/classes/:p/weekly': { scripture: 'mini', segment: '1.1' },
  '/admin/classes/:p/weekly/range': { scripture: 'mini', start: '1-1' },
};

async function call(who: Session | Session['b'], row: Row, classId: number) {
  const url = fill(row.pattern, classId);
  if ('post' in who) {
    return row.method === 'GET' ? who.get(url) : who.post(url, FORMS[norm(row.pattern)] ?? {});
  }
  // 訪客：沒有 session；寫入請求仍帶正確的 Origin
  return row.method === 'GET'
    ? who.get(url)
    : who.req({
        method: 'POST',
        url,
        payload: 'x=1',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      });
}

describe('後台權限矩陣（架構 §6.4）', () => {
  for (const row of ROWS) {
    describe(`${row.method} ${row.pattern}`, () => {
      it('訪客 → 302 到登入（帶 next）', async () => {
        const before = await snapshot();
        const res = await call(visitor, row, t.classes.a);
        expect(res.statusCode).toBe(row.visitor);
        expect(res.headers.location).toMatch(/^\/auth\/login/);
        expect(await snapshot()).toBe(before);
      });
      it('一般成員（班級成員與無班級者）→ 403，資料不變', async () => {
        const before = await snapshot();
        expect((await call(member, row, t.classes.a)).statusCode).toBe(row.member);
        expect((await call(loner, row, t.classes.a)).statusCode).toBe(row.member);
        expect(await snapshot()).toBe(before);
      });
      if (row.leaderOwn !== undefined) {
        it(`班長對自己班 → ${row.leaderOwn}`, async () => {
          const before = await snapshot();
          const res = await call(leaderA, row, t.classes.a);
          expect(res.statusCode).toBe(row.leaderOwn);
          if (row.method === 'POST') expect(await snapshot()).toBe(before);
        });
      }
      if (row.leaderOther !== undefined) {
        it(`班長對他班 → ${row.leaderOther}（與不存在的班無法區分），資料不變`, async () => {
          const before = await snapshot();
          const res = await call(leaderA, row, t.classes.b);
          expect(res.statusCode).toBe(row.leaderOther);
          expect(await snapshot()).toBe(before);
          // 與「根本不存在的班級 id」完全一致（M6-16）
          const ghost = await call(leaderA, row, 987654321);
          expect(ghost.statusCode).toBe(res.statusCode);
          expect(ghost.body).toBe(res.body);
        });
      }
      if (row.owner !== undefined) {
        it(`站主 → ${row.owner}`, async () => {
          expect((await call(owner, row, t.classes.a)).statusCode).toBe(row.owner);
        });
      }
    });
  }

  it('站主對不存在的班級 → 404', async () => {
    expect((await owner.get('/admin/classes/987654321')).statusCode).toBe(404);
    expect((await owner.post('/admin/classes/987654321', { name: 'x' })).statusCode).toBe(404);
  });

  it('班長只列出自己的班；站主列出全部', async () => {
    const mine = (await leaderA.get('/admin/classes')).body;
    expect(mine).toContain('甲班');
    expect(mine).not.toContain('乙班');
    const all = (await owner.get('/admin/classes')).body;
    expect(all).toContain('甲班');
    expect(all).toContain('乙班');
  });

  it('班長的首頁與導覽不顯示站主專屬入口', async () => {
    const body = (await leaderA.get('/admin')).body;
    expect(body).not.toContain('href="/admin/users"');
    expect(body).not.toContain('href="/admin/audit"');
    const ownerBody = (await owner.get('/admin')).body;
    expect(ownerBody).toContain('href="/admin/users"');
    expect(ownerBody).toContain('href="/admin/audit"');
  });

  it('表中沒有的 /admin 路徑（含 /admin/*）：訪客 302、成員 403、站主 404', async () => {
    expect((await visitor.get('/admin/nope')).statusCode).toBe(302);
    expect((await member.get('/admin/nope')).statusCode).toBe(403);
    expect((await owner.get('/admin/nope')).statusCode).toBe(404);
  });
});

describe('路由表遍歷（M6-1、M6-15）', () => {
  const known = new Set(ROWS.map((r) => `${r.method} ${norm(r.pattern)}`));

  it('實際註冊的每個 /admin 路由都在上面的矩陣裡（新增路由必須補矩陣）', () => {
    const adminRoutes = t.env.app.routeTable.filter(
      (r) => (r.url === '/admin' || r.url.startsWith('/admin/')) && r.method !== 'HEAD',
    );
    expect(adminRoutes.length).toBeGreaterThan(15);
    const missing = adminRoutes
      .filter((r) => r.url !== '/admin/*')
      .filter((r) => !known.has(`${r.method} ${norm(r.url)}`) && norm(r.url) !== '/admin');
    expect(missing).toEqual([]);
    // 矩陣中的每一列也都真的存在
    const registered = new Set(adminRoutes.map((r) => `${r.method} ${norm(r.url)}`));
    for (const k of known) if (k !== 'GET /admin') expect(registered.has(k), k).toBe(true);
  });

  it('每個非 GET/HEAD 路由：登入者缺少或帶錯 CSRF 權杖 → 403；Origin 不符 → 403（資料不變）', async () => {
    const writes = t.env.app.routeTable.filter(
      (r) => !['GET', 'HEAD', 'OPTIONS'].includes(r.method) && r.url !== '/auth/test-login',
    );
    expect(writes.length).toBeGreaterThan(15);
    const before = await snapshot();
    for (const r of writes) {
      const url = r.url
        .replace(/\*/g, 'x')
        .replace(/:userId/g, String(t.ids.memberB))
        .replace(/:[A-Za-z]+/g, String(t.classes.a));
      for (const s of [owner, leaderA]) {
        const noToken = await s.post(url, { name: 'x' }, { csrf: null });
        expect(noToken.statusCode, `${r.method} ${r.url} 缺權杖`).toBe(403);
        const wrong = await s.post(url, { name: 'x' }, { csrf: 'wrong-token' });
        expect(wrong.statusCode, `${r.method} ${r.url} 錯權杖`).toBe(403);
        const origin = await s.post(url, { name: 'x' }, { origin: 'https://evil.example' });
        expect(origin.statusCode, `${r.method} ${r.url} 外站來源`).toBe(403);
      }
    }
    expect(await snapshot()).toBe(before);
  });

  it('API 路由（PATCH/DELETE/PUT）同樣受 CSRF 檢查', async () => {
    const methods = new Set(
      t.env.app.routeTable.filter((r) => r.url.startsWith('/api/')).map((r) => r.method),
    );
    expect([...methods]).toEqual(expect.arrayContaining(['POST', 'PATCH', 'DELETE', 'PUT']));
  });
});
