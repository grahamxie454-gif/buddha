import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startAdminEnv, EMAILS, type AdminEnv } from '../helpers/adminEnv.js';

/**
 * 班級邀請連結（ADR 0051）：站主／班長產生連結，同學用 Google 登入後自動註冊並加入班級。
 * Google 登入走本機假提供者（真的 /auth/callback 驗證流程）。
 */
let h: AdminEnv;
const NEW = (n: number) => ({
  sub: `g-new-${n}`,
  email: `new${n}@example.com`,
  name: `新同學${n}`,
});

const activeToken = async (classId: number, role: 'member' | 'leader') => {
  const rows = await h.q(
    `SELECT token FROM class_invites WHERE class_id = $1 AND role = $2 AND revoked_at IS NULL
      ORDER BY id DESC LIMIT 1`,
    [classId, role],
  );
  return rows[0]?.token as string | undefined;
};
const memberRole = async (email: string, classId: number) =>
  (
    await h.q(
      `SELECT m.role FROM class_members m JOIN users u ON u.id = m.user_id
        WHERE u.email = $1 AND m.class_id = $2`,
      [email, classId],
    )
  )[0]?.role as string | undefined;
const userCount = async () => Number((await h.q(`SELECT count(*)::int AS n FROM users`))[0]!.n);

beforeAll(async () => {
  h = await startAdminEnv();
});
afterAll(async () => {
  await h.close();
});
beforeEach(async () => {
  await h.q(`DELETE FROM class_invites`);
  await h.q(`DELETE FROM audit_log`);
  await h.q(`DELETE FROM users WHERE email LIKE 'new%@example.com'`);
  await h.q(`UPDATE classes SET archived_at = NULL`);
  // 還原固定的班級成員（前一個測試可能把無班級者加進班、或把成員升為班長）
  await h.q(`DELETE FROM class_members WHERE user_id = $1`, [h.ids.loner]);
  await h.q(`UPDATE class_members SET role = 'member' WHERE user_id = $1`, [h.ids.memberA]);
  await h.q(`UPDATE class_members SET role = 'leader' WHERE user_id = $1`, [h.ids.leaderA]);
});

/** 班長（甲班）產生成員連結，回傳權杖 */
async function makeMemberLink(): Promise<string> {
  const s = await h.login(EMAILS.leaderA);
  const r = await s.post(`/admin/classes/${h.classes.a}/invites`, { role: 'member' });
  expect(r.statusCode).toBe(303);
  return (await activeToken(h.classes.a, 'member'))!;
}

describe('產生與作廢', () => {
  it('班長產生成員連結：7 天內有效，後台頁面顯示完整連結，並寫入紀錄', async () => {
    const s = await h.login(EMAILS.leaderA);
    const r = await s.post(`/admin/classes/${h.classes.a}/invites`, { role: 'member' });
    expect(r.statusCode).toBe(303);
    expect(r.headers.location).toBe(`/admin/classes/${h.classes.a}?invite=member#invite-member`);
    const [row] = await h.q(
      `SELECT token, role, round(extract(epoch FROM expires_at - created_at) / 86400)::int AS days, length(token) AS len
         FROM class_invites WHERE class_id = $1`,
      [h.classes.a],
    );
    expect(row!.role).toBe('member');
    expect(row!.len).toBe(43);
    expect(row!.days).toBe(7);
    const page = await s.get(`/admin/classes/${h.classes.a}`);
    expect(page.body).toContain(`https://study.example.ts.net/join/${row!.token}`);
    const audit = await h.q(
      `SELECT action, class_id FROM audit_log WHERE action = 'invite.create'`,
    );
    expect(audit).toHaveLength(1);
    expect(Number(audit[0]!.class_id)).toBe(h.classes.a);
  });

  it('班長不能產生班長連結；也不能替別班產生；站主可以', async () => {
    const lead = await h.login(EMAILS.leaderA);
    const r = await lead.post(`/admin/classes/${h.classes.a}/invites`, { role: 'leader' });
    expect(r.statusCode).toBe(403);
    expect((await h.q(`SELECT 1 FROM class_invites`)).length).toBe(0);
    const other = await lead.post(`/admin/classes/${h.classes.b}/invites`, { role: 'member' });
    expect(other.statusCode).toBe(404);
    const owner = await h.login(EMAILS.owner);
    const created = await owner.post(`/admin/classes/${h.classes.a}/invites`, { role: 'leader' });
    expect(created.statusCode).toBe(303);
    expect(created.headers.location).toBe(
      `/admin/classes/${h.classes.a}?invite=leader#invite-leader`,
    );
    expect(await activeToken(h.classes.a, 'leader')).toBeDefined();
    // 班長看不到班長連結
    const view = await lead.get(`/admin/classes/${h.classes.a}`);
    expect(view.body).not.toContain('班長邀請連結');
  });

  it('重新產生：舊連結同時作廢，只留一條有效連結', async () => {
    const old = await makeMemberLink();
    const s = await h.login(EMAILS.leaderA);
    await s.post(`/admin/classes/${h.classes.a}/invites`, { role: 'member' });
    const now = (await activeToken(h.classes.a, 'member'))!;
    expect(now).not.toBe(old);
    const active = await h.q(
      `SELECT count(*)::int AS n FROM class_invites WHERE revoked_at IS NULL AND role = 'member'`,
    );
    expect(active[0]!.n).toBe(1);
    expect((await (await h.login(EMAILS.memberA)).get(`/join/${old}`)).statusCode).toBe(410);
  });

  it('作廢：班長可作廢成員連結，不能作廢班長連結', async () => {
    await makeMemberLink();
    const owner = await h.login(EMAILS.owner);
    await owner.post(`/admin/classes/${h.classes.a}/invites`, { role: 'leader' });
    const [m] = await h.q(`SELECT id, token FROM class_invites WHERE role = 'member'`);
    const [l] = await h.q(`SELECT id FROM class_invites WHERE role = 'leader'`);
    const lead = await h.login(EMAILS.leaderA);
    expect(
      (await lead.post(`/admin/classes/${h.classes.a}/invites/${l!.id}/revoke`)).statusCode,
    ).toBe(403);
    const memberRevokePath = `/admin/classes/${h.classes.a}/invites/${m!.id}/revoke`;
    const classPath = `/admin/classes/${h.classes.a}`;
    const memberRevoked = await lead.post(memberRevokePath);
    expect(memberRevoked.statusCode).toBe(303);
    expect(memberRevoked.headers.location).toBe(`${classPath}?invite=member#invite-member`);
    const repeated = await lead.post(memberRevokePath);
    expect(repeated.statusCode).toBe(303);
    expect(repeated.headers.location).toBe(memberRevoked.headers.location);
    const leaderRevoked = await owner.post(`${classPath}/invites/${l!.id}/revoke`);
    expect(leaderRevoked.statusCode).toBe(303);
    expect(leaderRevoked.headers.location).toBe(`${classPath}?invite=leader#invite-leader`);
    const anon = h.env.browser();
    expect((await anon.get(`/join/${m!.token}`)).statusCode).toBe(410);
    // 他班班長碰不到
    const lb = await h.login(EMAILS.leaderB);
    expect(
      (await lb.post(`/admin/classes/${h.classes.a}/invites/${l!.id}/revoke`)).statusCode,
    ).toBe(404);
  });

  it('封存的班級不能產生連結', async () => {
    await h.q(`UPDATE classes SET archived_at = now() WHERE id = $1`, [h.classes.a]);
    const owner = await h.login(EMAILS.owner);
    const r = await owner.post(`/admin/classes/${h.classes.a}/invites`, { role: 'member' });
    expect(r.statusCode).toBe(400);
    expect((await h.q(`SELECT 1 FROM class_invites`)).length).toBe(0);
  });
});

describe('使用連結', () => {
  it('訪客開連結：看到班級名稱與登入按鈕，頁面不被索引、不外洩 Referer', async () => {
    const token = await makeMemberLink();
    const res = await h.env.browser().get(`/join/${token}`);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('甲班');
    expect(res.body).toContain(`/auth/login?join=${token}`);
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-robots-tag']).toBe('noindex');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('不存在、格式不對的連結：同一個失效畫面（410）', async () => {
    const b = h.env.browser();
    expect((await b.get(`/join/${'a'.repeat(43)}`)).statusCode).toBe(410);
    expect((await b.get(`/join/short`)).statusCode).toBe(410);
    expect((await b.get(`/auth/login?join=${'a'.repeat(43)}`)).statusCode).toBe(410);
  });

  it('新同學用 Google 登入：自動建立帳號、成為成員、進入歡迎頁；同一條連結可給多人', async () => {
    const token = await makeMemberLink();
    const b1 = h.env.browser();
    const res = await b1.loginWithGoogle(h.env.google, NEW(1), { join: token });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`/join/ok?c=${h.classes.a}`);
    expect(await memberRole('new1@example.com', h.classes.a)).toBe('member');
    const [u] = await h.q(`SELECT display_name, google_sub, status FROM users WHERE email = $1`, [
      'new1@example.com',
    ]);
    expect(u).toMatchObject({ display_name: '新同學1', google_sub: 'g-new-1', status: 'active' });
    const ok = await b1.get(res.headers.location as string);
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain('已加入「甲班」');
    // 已經登入：首頁可用
    expect((await b1.get('/')).body).toContain('甲班');

    const b2 = h.env.browser();
    expect((await b2.loginWithGoogle(h.env.google, NEW(2), { join: token })).statusCode).toBe(302);
    expect(await memberRole('new2@example.com', h.classes.a)).toBe('member');
    const [inv] = await h.q(`SELECT use_count FROM class_invites WHERE token = $1`, [token]);
    expect(inv!.use_count).toBe(2);
    const actions = (await h.q(`SELECT action FROM audit_log ORDER BY id`)).map((r) => r.action);
    expect(actions.filter((a) => a === 'user.register')).toHaveLength(2);
    expect(actions.filter((a) => a === 'invite.use')).toHaveLength(2);
  });

  it('沒有連結的陌生 Google 帳號仍然進不來（不因這個功能開放註冊）', async () => {
    const before = await userCount();
    const res = await h.env.browser().loginWithGoogle(h.env.google, NEW(3));
    expect(res.statusCode).toBe(403);
    expect(await userCount()).toBe(before);
  });

  it('已在名單、還沒進這個班的人用連結：加入該班，不重複建立帳號', async () => {
    const token = await makeMemberLink();
    const before = await userCount();
    const res = await h.env
      .browser()
      .loginWithGoogle(
        h.env.google,
        { sub: 'g-loner', email: EMAILS.loner, name: '無班級' },
        { join: token },
      );
    expect(res.headers.location).toBe(`/join/ok?c=${h.classes.a}`);
    expect(await memberRole(EMAILS.loner, h.classes.a)).toBe('member');
    expect(await userCount()).toBe(before);
  });

  it('已經是成員再用連結：不重複加入、不增加使用次數', async () => {
    const token = await makeMemberLink();
    const s = await h.login(EMAILS.memberA);
    const page = await s.get(`/join/${token}`);
    expect(page.body).toContain('已經是');
    const r = await s.post(`/join/${token}`);
    expect(r.statusCode).toBe(303);
    const [inv] = await h.q(`SELECT use_count FROM class_invites WHERE token = $1`, [token]);
    expect(inv!.use_count).toBe(0);
  });

  it('已登入者在連結頁按「加入」：需要 CSRF 權杖；成功後成為成員', async () => {
    const token = await makeMemberLink();
    const s = await h.login(EMAILS.loner);
    const page = await s.get(`/join/${token}`);
    expect(page.body).toContain('加入「甲班」');
    expect((await s.post(`/join/${token}`, {}, { csrf: null })).statusCode).toBe(403);
    expect(await memberRole(EMAILS.loner, h.classes.a)).toBeUndefined();
    const r = await s.post(`/join/${token}`);
    expect(r.statusCode).toBe(303);
    expect(r.headers.location).toBe(`/join/ok?c=${h.classes.a}`);
    expect(await memberRole(EMAILS.loner, h.classes.a)).toBe('member');
  });

  it('/join/ok 只顯示自己所屬的班；不是成員則回首頁', async () => {
    const s = await h.login(EMAILS.loner);
    const r = await s.get(`/join/ok?c=${h.classes.a}`);
    expect(r.statusCode).toBe(302);
    expect(r.headers.location).toBe('/');
  });

  it('停用的帳號用連結：拒絕登入，也不會加入班級', async () => {
    const token = await makeMemberLink();
    const res = await h.env
      .browser()
      .loginWithGoogle(
        h.env.google,
        { sub: 'g-dis', email: EMAILS.disabled, name: '已停用' },
        { join: token },
      );
    expect(res.statusCode).toBe(403);
    expect(await memberRole(EMAILS.disabled, h.classes.a)).toBeUndefined();
  });

  it('email 未經 Google 驗證：不建立帳號', async () => {
    const token = await makeMemberLink();
    const before = await userCount();
    const res = await h.env
      .browser()
      .loginWithGoogle(h.env.google, { ...NEW(4), email_verified: false }, { join: token });
    expect(res.statusCode).toBe(403);
    expect(await userCount()).toBe(before);
  });
});

describe('失效的連結', () => {
  it('過期、作廢、班級封存：都不能用，也不會建立帳號', async () => {
    const before = await userCount();
    // 過期
    let token = await makeMemberLink();
    await h.q(`UPDATE class_invites SET expires_at = now() - interval '1 hour'`);
    expect((await h.env.browser().get(`/join/${token}`)).statusCode).toBe(410);
    let res = await h.env
      .browser()
      .loginWithGoogle(h.env.google, NEW(5), { join: token })
      .catch((e: Error) => e);
    expect(res instanceof Error ? res.message : res.statusCode).toMatch(/410/);
    // 封存
    await h.q(`DELETE FROM class_invites`);
    token = await makeMemberLink();
    await h.q(`UPDATE classes SET archived_at = now() WHERE id = $1`, [h.classes.a]);
    expect((await h.env.browser().get(`/join/${token}`)).statusCode).toBe(410);
    expect(await userCount()).toBe(before);
    res = await h.env
      .browser()
      .loginWithGoogle(h.env.google, NEW(6))
      .catch((e: Error) => e);
    expect(res instanceof Error ? 0 : res.statusCode).toBe(403);
  });

  it('登入途中連結被作廢：不建立帳號，顯示失效畫面', async () => {
    const token = await makeMemberLink();
    const b = h.env.browser();
    const start = await b.get(`/auth/login?join=${token}`);
    expect(start.statusCode).toBe(302);
    await h.q(`UPDATE class_invites SET revoked_at = now()`);
    const before = await userCount();
    const { path } = h.env.google.authorize(start.headers.location as string, NEW(7));
    const res = await b.get(path);
    expect(res.statusCode).toBe(410);
    expect(await userCount()).toBe(before);
  });
});

describe('班長連結', () => {
  it('單次使用：第一個人成為班長，第二個人用同一條連結被拒', async () => {
    const owner = await h.login(EMAILS.owner);
    await owner.post(`/admin/classes/${h.classes.a}/invites`, { role: 'leader' });
    const token = (await activeToken(h.classes.a, 'leader'))!;
    const res = await h.env.browser().loginWithGoogle(h.env.google, NEW(8), { join: token });
    expect(res.headers.location).toBe(`/join/ok?c=${h.classes.a}`);
    expect(await memberRole('new8@example.com', h.classes.a)).toBe('leader');
    const [inv] = await h.q(`SELECT used_at, use_count FROM class_invites WHERE token = $1`, [
      token,
    ]);
    expect(inv!.used_at).not.toBeNull();
    expect(inv!.use_count).toBe(1);
    expect((await h.env.browser().get(`/join/${token}`)).statusCode).toBe(410);
    const before = await userCount();
    const second = await h.env
      .browser()
      .loginWithGoogle(h.env.google, NEW(9), { join: token })
      .catch((e: Error) => e);
    expect(second instanceof Error ? second.message : second.statusCode).toMatch(/410/);
    expect(await userCount()).toBe(before);
    // 新班長進得了後台
    const b = h.env.browser();
    await b.loginWithGoogle(h.env.google, NEW(8));
    expect((await b.get(`/admin/classes/${h.classes.a}`)).statusCode).toBe(200);
  });

  it('已在名單的成員用班長連結：升為班長', async () => {
    const owner = await h.login(EMAILS.owner);
    await owner.post(`/admin/classes/${h.classes.a}/invites`, { role: 'leader' });
    const token = (await activeToken(h.classes.a, 'leader'))!;
    const s = await h.login(EMAILS.memberA);
    expect((await s.post(`/join/${token}`)).statusCode).toBe(303);
    expect(await memberRole(EMAILS.memberA, h.classes.a)).toBe('leader');
  });
});
