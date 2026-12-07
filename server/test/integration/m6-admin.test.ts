import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMAILS, startAdminEnv, type AdminEnv, type Session } from '../helpers/adminEnv.js';

/** M6-3…M6-9、M6-14：後台各項操作（使用者、班級、成員、班長、書本、本週研討段）與 audit_log。 */
let t: AdminEnv;
let owner: Session;
let leaderA: Session;
let leaderB: Session;
const logs: string[] = [];

beforeAll(async () => {
  t = await startAdminEnv({ logStream: { write: (m: string) => void logs.push(m) } });
  owner = await t.login(EMAILS.owner);
  leaderA = await t.login(EMAILS.leaderA);
  leaderB = await t.login(EMAILS.leaderB);
});
afterAll(async () => {
  await t.close();
});

const audit = async (action: string) =>
  t.q(`SELECT * FROM audit_log WHERE action = $1 ORDER BY id`, [action]);
const auditTotal = async () =>
  Number(
    (await t.q(`SELECT count(*)::int AS n FROM audit_log WHERE action NOT LIKE 'auth.%'`))[0]!.n,
  );
const userRow = async (email: string) =>
  (await t.q(`SELECT * FROM users WHERE email = $1`, [email]))[0];
const memberRow = async (cls: number, user: number) =>
  (await t.q(`SELECT * FROM class_members WHERE class_id=$1 AND user_id=$2`, [cls, user]))[0];

/** 跟著 PRG 轉址讀下一頁，並回傳該頁 HTML */
async function follow(s: Session, res: { statusCode: number; headers: Record<string, unknown> }) {
  expect([302, 303]).toContain(res.statusCode);
  return s.get(String(res.headers.location));
}

describe('使用者名單（M6-7）', () => {
  it('站主新增名單：成功轉址（PRG）、顯示成功訊息一次、寫入 audit_log（含前後值與操作者）', async () => {
    const res = await owner.post('/admin/users', {
      email: 'Newbie@Example.com',
      displayName: '新同學',
    });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/admin/users');
    const row = await userRow('newbie@example.com');
    expect(row).toMatchObject({ display_name: '新同學', status: 'active', is_owner: false });
    const page = await follow(owner, res);
    expect(page.body).toContain('class="flash flash-ok"');
    expect(page.body).toContain('新同學');
    expect(page.body).toContain('Newbie@Example.com');
    // 訊息只顯示一次
    expect((await owner.get('/admin/users')).body).not.toContain('class="flash');
    const [log] = await audit('user.add');
    expect(log).toMatchObject({ actor_id: String(t.ids.owner), target_type: 'user' });
    expect(log!.target_id).toBe(String(row!.id));
    expect(log!.detail.after).toMatchObject({ email: 'Newbie@Example.com', displayName: '新同學' });
  });

  it('email 重複被拒（不分大小寫）：409，沒有新增，顯示錯誤', async () => {
    const before = Number((await t.q('SELECT count(*)::int AS n FROM users'))[0]!.n);
    const res = await owner.post('/admin/users', {
      email: 'MEMBER-A@example.COM',
      displayName: '重複',
    });
    expect(res.statusCode).toBe(409);
    expect(res.body).toContain('class="flash flash-error"');
    expect(res.body).toContain('已在名單');
    expect(Number((await t.q('SELECT count(*)::int AS n FROM users'))[0]!.n)).toBe(before);
  });

  it('email 格式錯誤 → 400；沒有顯示名稱時用 @ 前的部分', async () => {
    expect(
      (await owner.post('/admin/users', { email: 'not-an-email', displayName: 'x' })).statusCode,
    ).toBe(400);
    const ok = await owner.post('/admin/users', { email: 'noname@example.com', displayName: '' });
    expect(ok.statusCode).toBe(303);
    expect((await userRow('noname@example.com'))!.display_name).toBe('noname');
  });

  it('改名：寫入前後值；空白名稱 400；不存在的使用者 404', async () => {
    const id = t.ids.memberA;
    const res = await owner.post(`/admin/users/${id}`, { displayName: '  甲同學（改）  ' });
    expect(res.statusCode).toBe(303);
    expect((await userRow(EMAILS.memberA))!.display_name).toBe('甲同學（改）');
    const [log] = await audit('user.rename');
    expect(log!.detail).toMatchObject({
      before: { displayName: '甲同學' },
      after: { displayName: '甲同學（改）' },
    });
    expect((await owner.post(`/admin/users/${id}`, { displayName: '   ' })).statusCode).toBe(400);
    expect((await owner.post('/admin/users/987654321', { displayName: 'x' })).statusCode).toBe(404);
    expect((await owner.post('/admin/users/abc', { displayName: 'x' })).statusCode).toBe(404);
    await owner.post(`/admin/users/${id}`, { displayName: '甲同學' });
  });

  it('顯示名稱含 HTML：頁面一律跳脫', async () => {
    await owner.post('/admin/users', {
      email: 'xss@example.com',
      displayName: '<script>alert(1)</script>',
    });
    const body = (await owner.get('/admin/users')).body;
    expect(body).not.toContain('<script>alert(1)</script>');
    expect(body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('停用：同一交易清除該使用者所有 session，其下一個請求起視為訪客；恢復後可再登入', async () => {
    const victim = await t.login(EMAILS.memberB);
    const second = await t.login(EMAILS.memberB);
    expect(
      Number(
        (await t.q(`SELECT count(*)::int AS n FROM sessions WHERE user_id=$1`, [t.ids.memberB]))[0]!
          .n,
      ),
    ).toBe(2);
    const res = await owner.post(`/admin/users/${t.ids.memberB}/status`, { status: 'disabled' });
    expect(res.statusCode).toBe(303);
    expect((await userRow(EMAILS.memberB))!.status).toBe('disabled');
    expect(
      Number(
        (await t.q(`SELECT count(*)::int AS n FROM sessions WHERE user_id=$1`, [t.ids.memberB]))[0]!
          .n,
      ),
    ).toBe(0);
    expect((await victim.get('/api/me')).statusCode).toBe(401);
    expect((await second.get('/api/me')).statusCode).toBe(401);
    const [log] = await audit('user.disable');
    expect(log!.detail).toMatchObject({
      before: { status: 'active' },
      after: { status: 'disabled' },
    });
    // 恢復
    const back = await owner.post(`/admin/users/${t.ids.memberB}/status`, { status: 'active' });
    expect(back.statusCode).toBe(303);
    expect((await userRow(EMAILS.memberB))!.status).toBe('active');
    expect((await audit('user.enable')).length).toBe(1);
    expect(await t.env.browser().testLogin(EMAILS.memberB)).toBeTruthy();
  });

  it('不可停用站主自己：400，狀態與 session 不變', async () => {
    const res = await owner.post(`/admin/users/${t.ids.owner}/status`, { status: 'disabled' });
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('不可停用站主');
    expect((await userRow(EMAILS.owner))!.status).toBe('active');
    expect((await owner.get('/api/me')).statusCode).toBe(200);
  });

  it('status 值不合法 → 400', async () => {
    expect(
      (await owner.post(`/admin/users/${t.ids.memberA}/status`, { status: 'banana' })).statusCode,
    ).toBe(400);
  });

  it('寫入與 audit_log 在同一交易：audit 寫入失敗時，主要變更一併回滾', async () => {
    await t.q(
      `ALTER TABLE audit_log ADD CONSTRAINT zz_block CHECK (action <> 'user.rename') NOT VALID`,
    );
    try {
      const res = await owner.post(`/admin/users/${t.ids.memberA}`, { displayName: '不該存在' });
      expect(res.statusCode).toBe(500);
      expect((await userRow(EMAILS.memberA))!.display_name).toBe('甲同學');
    } finally {
      await t.q(`ALTER TABLE audit_log DROP CONSTRAINT zz_block`);
    }
  });
});

describe('班級（M6-8）', () => {
  let classId: number;

  it('站主建立班級：名稱去頭尾空白、audit 含 class_id；名稱重複 409；空白 400', async () => {
    const res = await owner.post('/admin/classes', { name: '  丙班  ' });
    expect(res.statusCode).toBe(303);
    const row = (await t.q(`SELECT * FROM classes WHERE name = '丙班'`))[0]!;
    classId = Number(row.id);
    const [log] = await audit('class.create');
    expect(log).toMatchObject({ class_id: String(classId), actor_id: String(t.ids.owner) });
    expect(log!.detail.after).toMatchObject({ name: '丙班' });
    expect((await owner.post('/admin/classes', { name: '丙班' })).statusCode).toBe(409);
    expect((await owner.post('/admin/classes', { name: '   ' })).statusCode).toBe(400);
    expect(Number((await t.q(`SELECT count(*)::int AS n FROM classes`))[0]!.n)).toBe(3);
  });

  it('改名：寫前後值；與他班同名 409', async () => {
    expect((await owner.post(`/admin/classes/${classId}`, { name: '甲班' })).statusCode).toBe(409);
    const res = await owner.post(`/admin/classes/${classId}`, { name: '丙班（新）' });
    expect(res.statusCode).toBe(303);
    expect((await t.q(`SELECT name FROM classes WHERE id=$1`, [classId]))[0]!.name).toBe(
      '丙班（新）',
    );
    const [log] = await audit('class.rename');
    expect(log!.detail).toMatchObject({ before: { name: '丙班' }, after: { name: '丙班（新）' } });
  });

  it('封存：不可再加成員；其班長在該班失去權限（404）；成員仍可登入但入口頁不顯示該班', async () => {
    const cls = classId;
    await t.q(`INSERT INTO users (email, display_name) VALUES ('arch@example.com','封存班成員')`);
    const archId = Number((await userRow('arch@example.com'))!.id);
    await t.q(
      `INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$2,'leader'),($1,$3,'member')`,
      [cls, t.ids.loner, archId],
    );
    const lead = await t.login(EMAILS.loner);
    const mem = await t.login('arch@example.com');
    expect((await lead.get(`/admin/classes/${cls}`)).statusCode).toBe(200);
    expect((await mem.get('/')).body).toContain('丙班（新）');

    const res = await owner.post(`/admin/classes/${cls}/archive`);
    expect(res.statusCode).toBe(303);
    expect(
      (await t.q(`SELECT archived_at FROM classes WHERE id=$1`, [cls]))[0]!.archived_at,
    ).not.toBeNull();
    expect((await audit('class.archive')).length).toBe(1);

    // 班長：入口守衛（唯一的班已封存）→ 403；他班長仍可進入但對該班 404
    expect((await lead.get(`/admin/classes/${cls}`)).statusCode).toBe(403);
    expect((await leaderA.get(`/admin/classes/${cls}`)).statusCode).toBe(404);
    expect((await mem.get('/')).statusCode).toBe(200);
    expect((await mem.get('/')).body).not.toContain('丙班（新）');
    expect((await mem.get('/api/me')).statusCode).toBe(200);

    // 站主仍可看，但不能再加成員
    expect((await owner.get(`/admin/classes/${cls}`)).statusCode).toBe(200);
    const add = await owner.post(`/admin/classes/${cls}/members`, { email: EMAILS.memberA });
    expect(add.statusCode).toBe(400);
    expect(add.body).toContain('已封存');
    expect(await memberRow(cls, t.ids.memberA)).toBeUndefined();

    // 取消封存
    expect((await owner.post(`/admin/classes/${cls}/unarchive`)).statusCode).toBe(303);
    expect(
      (await t.q(`SELECT archived_at FROM classes WHERE id=$1`, [cls]))[0]!.archived_at,
    ).toBeNull();
    expect((await audit('class.unarchive')).length).toBe(1);
    expect((await lead.get(`/admin/classes/${cls}`)).statusCode).toBe(200);
  });
});

describe('成員與班長（M6-5、M6-6）', () => {
  const A = () => t.classes.a;

  it('班長加入已在名單且 active 的 email → 成功（不分大小寫），audit 含班級與 added_by', async () => {
    const res = await leaderA.post(`/admin/classes/${A()}/members`, {
      email: EMAILS.loner.toUpperCase(),
    });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe(`/admin/classes/${A()}`);
    expect(await memberRow(A(), t.ids.loner)).toMatchObject({
      role: 'member',
      added_by: String(t.ids.leaderA),
    });
    const page = await follow(leaderA, res);
    expect(page.body).toContain('class="flash flash-ok"');
    expect(page.body).toContain('無班級');
    const [log] = await audit('member.add');
    expect(log).toMatchObject({ class_id: String(A()), actor_id: String(t.ids.leaderA) });
    expect(log!.detail.after).toMatchObject({ userId: t.ids.loner, role: 'member' });
  });

  it('不在名單的 email → 400 與指定訊息，不建立使用者', async () => {
    const before = Number((await t.q('SELECT count(*)::int AS n FROM users'))[0]!.n);
    const res = await leaderA.post(`/admin/classes/${A()}/members`, {
      email: 'stranger@example.com',
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('此 email 不在登入名單，請站主先新增');
    expect(Number((await t.q('SELECT count(*)::int AS n FROM users'))[0]!.n)).toBe(before);
    expect(await userRow('stranger@example.com')).toBeUndefined();
  });

  it('已停用的使用者不能加入；格式錯誤 400', async () => {
    const res = await leaderA.post(`/admin/classes/${A()}/members`, { email: EMAILS.disabled });
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('已停用');
    expect((await leaderA.post(`/admin/classes/${A()}/members`, { email: 'zzz' })).statusCode).toBe(
      400,
    );
  });

  it('已是成員 → 提示不重複加入，不新增也不寫紀錄', async () => {
    const n = await auditTotal();
    const res = await leaderA.post(`/admin/classes/${A()}/members`, { email: EMAILS.memberA });
    expect(res.statusCode).toBe(303);
    expect((await follow(leaderA, res)).body).toContain('已經是本班成員');
    expect(await auditTotal()).toBe(n);
    expect(
      Number(
        (
          await t.q(
            `SELECT count(*)::int AS n FROM class_members WHERE class_id=$1 AND user_id=$2`,
            [A(), t.ids.memberA],
          )
        )[0]!.n,
      ),
    ).toBe(1);
  });

  it('班長移出成員成功；寫入 member.remove（含移出前的角色）', async () => {
    const res = await leaderA.post(`/admin/classes/${A()}/members/${t.ids.loner}/remove`);
    expect(res.statusCode).toBe(303);
    expect(await memberRow(A(), t.ids.loner)).toBeUndefined();
    const [log] = await audit('member.remove');
    expect(log!.detail.before).toMatchObject({ userId: t.ids.loner, role: 'member' });
    // 已不是成員 → 404
    expect(
      (await leaderA.post(`/admin/classes/${A()}/members/${t.ids.loner}/remove`)).statusCode,
    ).toBe(404);
  });

  it('班長不能移出同班另一位班長（403）；也不能移出自己', async () => {
    await t.q(`INSERT INTO users (email, display_name) VALUES ('co@example.com','共同班長')`);
    const co = Number((await userRow('co@example.com'))!.id);
    await t.q(`INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$2,'leader')`, [
      A(),
      co,
    ]);
    const res = await leaderA.post(`/admin/classes/${A()}/members/${co}/remove`);
    expect(res.statusCode).toBe(403);
    expect(await memberRow(A(), co)).toBeDefined();
    expect(
      (await leaderA.post(`/admin/classes/${A()}/members/${t.ids.leaderA}/remove`)).statusCode,
    ).toBe(403);
    expect(await memberRow(A(), t.ids.leaderA)).toBeDefined();

    // 站主可降為成員、再移出
    const demote = await owner.post(`/admin/classes/${A()}/members/${co}/role`, { role: 'member' });
    expect(demote.statusCode).toBe(303);
    expect((await memberRow(A(), co))!.role).toBe('member');
    const [log] = await audit('member.role');
    expect(log!.detail).toMatchObject({ before: { role: 'leader' }, after: { role: 'member' } });
    expect(
      (await owner.post(`/admin/classes/${A()}/members/${co}/role`, { role: 'leader' })).statusCode,
    ).toBe(303);
    expect((await owner.post(`/admin/classes/${A()}/members/${co}/remove`)).statusCode).toBe(303);
    expect(await memberRow(A(), co)).toBeUndefined();
  });

  it('站主指定班長：該使用者才能進入後台；role 值不合法 400；非成員 404', async () => {
    const mem = await t.login(EMAILS.memberA);
    expect((await mem.get('/admin')).statusCode).toBe(403);
    expect(
      (await owner.post(`/admin/classes/${A()}/members/${t.ids.memberA}/role`, { role: 'king' }))
        .statusCode,
    ).toBe(400);
    expect(
      (await owner.post(`/admin/classes/${A()}/members/${t.ids.loner}/role`, { role: 'leader' }))
        .statusCode,
    ).toBe(404);
    expect(
      (await owner.post(`/admin/classes/${A()}/members/${t.ids.memberA}/role`, { role: 'leader' }))
        .statusCode,
    ).toBe(303);
    expect((await mem.get('/admin')).statusCode).toBe(200);
    expect((await mem.get(`/admin/classes/${A()}`)).statusCode).toBe(200);
    await owner.post(`/admin/classes/${A()}/members/${t.ids.memberA}/role`, { role: 'member' });
    expect((await mem.get('/admin')).statusCode).toBe(403);
  });

  it('班長加入成員時送出 role=leader 仍只會是成員', async () => {
    const res = await leaderA.post(`/admin/classes/${A()}/members`, {
      email: EMAILS.loner,
      role: 'leader',
    });
    expect(res.statusCode).toBe(303);
    expect((await memberRow(A(), t.ids.loner))!.role).toBe('member');
    await leaderA.post(`/admin/classes/${A()}/members/${t.ids.loner}/remove`);
  });
});

describe('班級研讀的經典與層（M6-4，僅站主）', () => {
  it('站主設定：寫入 class_scriptures／class_layers 與 class.books（前後值）；班長 403 資料不變', async () => {
    const layers = await t.q(
      `SELECT id, code FROM layers WHERE code IN ('yuanwen','hezhu') ORDER BY sort_order`,
    );
    const ids = layers.map((l) => String(l.id));
    const denied = await leaderA.post(`/admin/classes/${t.classes.a}/books`, {
      scripture: 'mini',
      layer: ids,
    });
    expect(denied.statusCode).toBe(403);
    expect(Number((await t.q(`SELECT count(*)::int AS n FROM class_layers`))[0]!.n)).toBe(0);

    const res = await owner.post(`/admin/classes/${t.classes.a}/books`, {
      scripture: ['mini'],
      layer: ids,
    });
    expect(res.statusCode).toBe(303);
    expect(
      (
        await t.q(
          `SELECT l.code FROM class_layers cl JOIN layers l ON l.id = cl.layer_id WHERE cl.class_id=$1 ORDER BY l.code`,
          [t.classes.a],
        )
      ).map((r) => r.code),
    ).toEqual(['hezhu', 'yuanwen']);
    const [log] = await audit('class.books');
    expect(log).toMatchObject({ class_id: String(t.classes.a) });
    expect(log!.detail.before.scriptures).toEqual(['mini']);
    expect(log!.detail.after.layers.sort()).toEqual(['mini/hezhu', 'mini/yuanwen']);
  });

  it('不存在的經典或層 → 400；層不屬於勾選的經典 → 400；取消全部勾選即清空', async () => {
    expect(
      (await owner.post(`/admin/classes/${t.classes.a}/books`, { scripture: 'nope' })).statusCode,
    ).toBe(400);
    expect(
      (
        await owner.post(`/admin/classes/${t.classes.a}/books`, {
          scripture: 'mini',
          layer: '987654',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await owner.post(`/admin/classes/${t.classes.a}/books`, { layer: '1' })).statusCode,
    ).toBe(400);
    expect((await owner.post(`/admin/classes/${t.classes.a}/books`, {})).statusCode).toBe(303);
    expect(
      Number(
        (
          await t.q(`SELECT count(*)::int AS n FROM class_scriptures WHERE class_id=$1`, [
            t.classes.a,
          ])
        )[0]!.n,
      ),
    ).toBe(0);
    expect(
      Number(
        (
          await t.q(`SELECT count(*)::int AS n FROM class_layers WHERE class_id=$1`, [t.classes.a])
        )[0]!.n,
      ),
    ).toBe(0);
    await owner.post(`/admin/classes/${t.classes.a}/books`, { scripture: 'mini' });
  });
});

describe('本週研討段（M6-9）', () => {
  const A = () => t.classes.a;
  const weekly = async (cls: number) =>
    t.q(
      `SELECT w.*, g.seg_id FROM weekly_study w JOIN segments g ON g.id = w.segment_id WHERE w.class_id=$1`,
      [cls],
    );

  it('班長為自己班設定：記錄 set_by；再設定覆蓋；寫入前後值', async () => {
    const res = await leaderA.post(`/admin/classes/${A()}/weekly`, {
      scripture: 'mini',
      segment: '1.1',
    });
    expect(res.statusCode).toBe(303);
    let rows = await weekly(A());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ seg_id: '1.1', set_by: String(t.ids.leaderA) });
    const page = await follow(leaderA, res);
    expect(page.body).toContain('class="flash flash-ok"');

    await owner.post(`/admin/classes/${A()}/weekly`, { scripture: 'mini', segment: 'Z1' });
    rows = await weekly(A());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ seg_id: 'Z1', set_by: String(t.ids.owner) });
    const logs = await audit('weekly.set');
    expect(logs).toHaveLength(2);
    expect(logs[1]!.detail).toMatchObject({
      before: { scripture: 'mini', segment: '1.1' },
      after: { scripture: 'mini', segment: 'Z1' },
    });
    expect(logs[0]!.class_id).toBe(String(A()));
  });

  it('段不存在、經典不存在、不在該班研讀範圍 → 400，原設定不變', async () => {
    await t.q(`INSERT INTO scriptures (code, title) VALUES ('outside','範圍外')`);
    const sc = Number((await t.q(`SELECT id FROM scriptures WHERE code='outside'`))[0]!.id);
    const sec = Number(
      (
        await t.q(
          `INSERT INTO sections (scripture_id,key,title,sort_order) VALUES ($1,'k','篇',1) RETURNING id`,
          [sc],
        )
      )[0]!.id,
    );
    const node = Number(
      (
        await t.q(
          `INSERT INTO kepan_nodes (scripture_id,section_id,node_id,level,title,sort_order,is_segment) VALUES ($1,$2,'9',1,'段',1,true) RETURNING id`,
          [sc, sec],
        )
      )[0]!.id,
    );
    await t.q(
      `INSERT INTO segments (scripture_id,seg_id,section_id,node_id,title,seq) VALUES ($1,'9',$2,$3,'範圍外的段',1)`,
      [sc, sec, node],
    );
    const n = await auditTotal();
    for (const body of [
      { scripture: 'mini', segment: 'nope' },
      { scripture: 'mini', segment: '' },
      { scripture: 'nope', segment: '1.1' },
      { scripture: 'outside', segment: '9' },
      { scripture: 'mini' },
      {},
    ] as Array<Record<string, string>>) {
      const res = await leaderA.post(`/admin/classes/${A()}/weekly`, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.body).toContain('class="flash flash-error"');
    }
    // 站主也受範圍限制
    expect(
      (await owner.post(`/admin/classes/${A()}/weekly`, { scripture: 'outside', segment: '9' }))
        .statusCode,
    ).toBe(400);
    expect((await weekly(A()))[0]!.seg_id).toBe('Z1');
    expect(await auditTotal()).toBe(n);
  });

  it('班長不能為他班設定（404）；站主可為任一班設定', async () => {
    expect(
      (
        await leaderA.post(`/admin/classes/${t.classes.b}/weekly`, {
          scripture: 'mini',
          segment: '1.1',
        })
      ).statusCode,
    ).toBe(404);
    expect(await weekly(t.classes.b)).toHaveLength(0);
    expect(
      (
        await owner.post(`/admin/classes/${t.classes.b}/weekly`, {
          scripture: 'mini',
          segment: '1.2',
        })
      ).statusCode,
    ).toBe(303);
    expect((await weekly(t.classes.b))[0]!.seg_id).toBe('1.2');
    // 他班長清除自己班的不影響甲班
    expect(
      (await leaderB.post(`/admin/classes/${t.classes.b}/weekly/clear`, { scripture: 'mini' }))
        .statusCode,
    ).toBe(303);
    expect(await weekly(t.classes.b)).toHaveLength(0);
    expect(await weekly(A())).toHaveLength(1);
  });

  it('清除：沒有指定經典（缺欄位）回 400，不會清掉全部', async () => {
    const before = (await weekly(A())).length;
    const res = await leaderA.post(`/admin/classes/${A()}/weekly/clear`, {});
    expect(res.statusCode).toBe(400);
    expect(await weekly(A())).toHaveLength(before);
  });

  it('清除：班長可清除；寫入 weekly.clear（含被清除的段）；沒有設定時清除為無事', async () => {
    const res = await leaderA.post(`/admin/classes/${A()}/weekly/clear`, { scripture: 'mini' });
    expect(res.statusCode).toBe(303);
    expect(await weekly(A())).toHaveLength(0);
    const log = (await audit('weekly.clear')).find((l) => l.class_id === String(A()))!;
    expect(log.detail.before).toMatchObject({ scripture: 'mini', segment: 'Z1' });
    const n = await auditTotal();
    expect(
      (await leaderA.post(`/admin/classes/${A()}/weekly/clear`, { scripture: 'mini' })).statusCode,
    ).toBe(303);
    expect(await auditTotal()).toBe(n);
  });

  it('班級頁用選單列出該班研讀經典的段，選項文字經跳脫', async () => {
    const body = (await leaderA.get(`/admin/classes/${A()}`)).body;
    expect(body).toContain('name="segment"');
    expect(body).toContain('第一之一');
    expect(body).toContain('name="_csrf"');
    // 班長看不到「研讀的經典與層」的設定表單，站主看得到
    expect(body).not.toContain(`action="/admin/classes/${A()}/books"`);
    expect((await owner.get(`/admin/classes/${A()}`)).body).toContain(
      `action="/admin/classes/${A()}/books"`,
    );
  });
});

describe('操作紀錄（M6-14）', () => {
  it('每個變更操作都有一列：操作者、動作、目標、班級、前後值', async () => {
    const actions = (
      await t.q(`SELECT DISTINCT action FROM audit_log WHERE action NOT LIKE 'auth.%'`)
    ).map((r) => r.action);
    for (const a of [
      'user.add',
      'user.rename',
      'user.disable',
      'user.enable',
      'class.create',
      'class.rename',
      'class.archive',
      'class.unarchive',
      'member.add',
      'member.remove',
      'member.role',
      'class.books',
      'weekly.set',
      'weekly.clear',
    ]) {
      expect(actions, a).toContain(a);
    }
    const rows = await t.q(`SELECT * FROM audit_log WHERE action NOT LIKE 'auth.%'`);
    for (const r of rows) {
      expect(r.actor_label).toBeTruthy();
      expect(r.target_type).toBeTruthy();
      expect(r.detail).toBeTypeOf('object');
    }
  });

  it('站主可依班級與操作者篩選；班長 403', async () => {
    const all = (await owner.get('/admin/audit')).body;
    expect(all).toContain('weekly.set');
    expect(all).toContain('user.add');
    const byClass = (await owner.get(`/admin/audit?class=${t.classes.a}`)).body;
    expect(byClass).toContain('member.add');
    expect(byClass).not.toContain('user.add');
    const byActor = (await owner.get(`/admin/audit?actor=${t.ids.leaderA}`)).body;
    expect(byActor).toContain('member.add');
    expect(byActor).not.toContain('user.add');
    const both = (await owner.get(`/admin/audit?class=${t.classes.b}&actor=${t.ids.leaderA}`)).body;
    expect(both).not.toContain('member.add');
    expect((await owner.get('/admin/audit?class=abc&actor=zz')).statusCode).toBe(200);
    expect((await leaderA.get('/admin/audit')).statusCode).toBe(403);
  });

  it('越權與失敗的嘗試：不寫 audit_log，但寫入伺服器日誌', async () => {
    const n = await auditTotal();
    logs.length = 0;
    await leaderA.post(`/admin/classes/${t.classes.b}/weekly`, {
      scripture: 'mini',
      segment: '1.1',
    });
    await leaderA.post('/admin/users', { email: 'x@example.com', displayName: 'x' });
    await leaderA.post(`/admin/classes/${t.classes.a}/members`, { email: 'ghost@example.com' });
    expect(await auditTotal()).toBe(n);
    const joined = logs.join('\n');
    expect(joined).toContain('後台：越權');
    expect(joined).toContain('後台：操作失敗');
  });
});
