import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startAdminEnv, EMAILS, type AdminEnv, type Session } from '../helpers/adminEnv.js';

/** 原文逐句留言（ADR 0053）：可見範圍、回覆、編輯刪除、站主與班長隱藏。 */
let h: AdminEnv;
let seg: string;
let segDbId: number;
const SENT = ['第一句的內容。', '第二句的內容。', '第三句的內容。'];

const sess: Record<string, Session> = {};

const api = (s: Session, method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  s.b.req({ method, url, payload: payload as object, headers: { 'x-csrf-token': s.csrf } });
const post = (s: Session, over: Record<string, unknown> = {}) =>
  api(s, 'POST', '/api/comments', {
    scripture: 'mini',
    segment: seg,
    n: 1,
    body: '我的留言',
    visibility: 'public',
    ...over,
  });
const list = async (s: Session) => {
  const r = await s.get(`/api/comments?scripture=mini&segment=${encodeURIComponent(seg)}`);
  expect(r.statusCode).toBe(200);
  return r.json().comments as Array<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const ids = async (s: Session) => (await list(s)).map((c) => c.id as number);

beforeAll(async () => {
  h = await startAdminEnv();
  const [row] = await h.q(`SELECT id, seg_id FROM segments ORDER BY seq LIMIT 1`);
  seg = row!.seg_id as string;
  segDbId = Number(row!.id);
  await h.q(`DELETE FROM segment_sentences WHERE segment_id = $1`, [segDbId]);
  for (const [i, t] of SENT.entries()) {
    await h.q(
      `INSERT INTO segment_sentences (segment_id, n, page, line, approx, excerpt) VALUES ($1,$2,1,$2,true,$3)`,
      [segDbId, i + 1, t],
    );
  }
  for (const [k, email] of Object.entries(EMAILS)) {
    if (k !== 'disabled') sess[k] = await h.login(email);
  }
});
afterAll(async () => {
  await h.close();
});
beforeEach(async () => {
  await h.q(`DELETE FROM comments`);
  await h.q(`DELETE FROM audit_log`);
});

describe('權限與驗證', () => {
  it('訪客：讀、寫都是 401', async () => {
    const b = h.env.browser();
    expect((await b.get(`/api/comments?scripture=mini&segment=${seg}`)).statusCode).toBe(401);
    expect((await b.req({ method: 'POST', url: '/api/comments', payload: {} })).statusCode).toBe(
      401,
    );
  });

  it('不存在的經典或段：404；沒有 CSRF 權杖：403', async () => {
    const s = sess.memberA!;
    expect((await s.get('/api/comments?scripture=mini&segment=nope')).statusCode).toBe(404);
    expect((await s.get('/api/comments?scripture=nope&segment=1')).statusCode).toBe(404);
    const r = await s.b.req({
      method: 'POST',
      url: '/api/comments',
      payload: { scripture: 'mini', segment: seg, n: 1, body: 'x', visibility: 'public' },
    });
    expect(r.statusCode).toBe(403);
  });

  it('輸入不合法：400，不寫入', async () => {
    const s = sess.memberA!;
    expect((await post(s, { body: '   ' })).statusCode).toBe(400);
    expect((await post(s, { body: 'x'.repeat(20001) })).statusCode).toBe(400);
    expect((await post(s, { n: 0 })).statusCode).toBe(400);
    expect((await post(s, { n: 99 })).statusCode).toBe(400);
    expect((await post(s, { visibility: 'everyone' })).statusCode).toBe(400);
    expect((await post(s, { body: 'a\u0000b' })).statusCode).toBe(400);
    expect((await h.q(`SELECT 1 FROM comments`)).length).toBe(0);
  });

  it('沒有班級的人不能選「同班級」', async () => {
    const r = await post(sess.loner!, { visibility: 'class' });
    expect(r.statusCode).toBe(400);
  });

  it('發表後記下句首，內容原樣保存（不是 HTML）', async () => {
    const r = await post(sess.memberA!, { n: 2, body: '<b>粗體</b>\n第二行' });
    expect(r.statusCode).toBe(201);
    const [c] = await h.q(`SELECT n, excerpt, body, visibility, class_id FROM comments`);
    expect(c).toMatchObject({
      n: 2,
      excerpt: SENT[1],
      body: '<b>粗體</b>\n第二行',
      visibility: 'public',
    });
    expect(c!.class_id).toBeNull();
  });
});

describe('可見範圍', () => {
  it('私人：只有作者看得到，站主與班長也看不到', async () => {
    const r = await post(sess.memberA!, { visibility: 'private' });
    const id = r.json().id as number;
    expect(await ids(sess.memberA!)).toEqual([id]);
    for (const k of ['leaderA', 'owner', 'memberB', 'loner']) {
      expect(await ids(sess[k]!), k).toEqual([]);
    }
    // 站主、班長也不能對它做任何事
    expect(
      (await api(sess.owner!, 'POST', `/api/comments/${id}/hide`, { reason: 'x' })).statusCode,
    ).toBe(404);
    expect(
      (await api(sess.leaderA!, 'POST', `/api/comments/${id}/replies`, { body: 'x' })).statusCode,
    ).toBe(404);
  });

  it('同班級：同班的人與站主看得到；別班與無班級的人看不到', async () => {
    const id = (await post(sess.memberA!, { visibility: 'class' })).json().id as number;
    const [c] = await h.q(`SELECT class_id FROM comments WHERE id = $1`, [id]);
    expect(Number(c!.class_id)).toBe(h.classes.a);
    for (const k of ['memberA', 'leaderA', 'owner']) expect(await ids(sess[k]!), k).toEqual([id]);
    for (const k of ['memberB', 'leaderB', 'loner']) expect(await ids(sess[k]!), k).toEqual([]);
  });

  it('完全公開：所有登入的人都看得到', async () => {
    const id = (await post(sess.memberA!, { visibility: 'public' })).json().id as number;
    for (const k of ['memberA', 'leaderA', 'owner', 'memberB', 'leaderB', 'loner']) {
      expect(await ids(sess[k]!), k).toEqual([id]);
    }
  });

  it('封存班級後，同班級留言對該班成員不再顯示', async () => {
    const id = (await post(sess.memberA!, { visibility: 'class' })).json().id as number;
    await h.q(`UPDATE classes SET archived_at = now() WHERE id = $1`, [h.classes.a]);
    try {
      const r = await h.login(EMAILS.leaderA);
      expect(await ids(r)).toEqual([]);
      expect(await ids(sess.owner!)).toEqual([id]);
    } finally {
      await h.q(`UPDATE classes SET archived_at = NULL`);
    }
  });
});

describe('回覆', () => {
  it('看得到就能回覆；回覆沿用原留言的範圍與句子', async () => {
    const top = (await post(sess.memberA!, { visibility: 'class', n: 3 })).json().id as number;
    const r = await api(sess.leaderA!, 'POST', `/api/comments/${top}/replies`, { body: '同意' });
    expect(r.statusCode).toBe(201);
    const [rep] = await h.q(
      `SELECT n, visibility, class_id, parent_id, excerpt FROM comments WHERE id = $1`,
      [r.json().id],
    );
    expect(rep).toMatchObject({ n: 3, visibility: 'class', excerpt: SENT[2] });
    expect(Number(rep!.parent_id)).toBe(top);
    expect(Number(rep!.class_id)).toBe(h.classes.a);
    expect((await list(sess.memberA!)).map((c) => c.parentId)).toEqual([null, top]);
  });

  it('看不到的留言不能回覆（404）；私人、回覆的回覆不行（400）', async () => {
    const cls = (await post(sess.memberA!, { visibility: 'class' })).json().id as number;
    expect(
      (await api(sess.memberB!, 'POST', `/api/comments/${cls}/replies`, { body: 'x' })).statusCode,
    ).toBe(404);
    const priv = (await post(sess.memberA!, { visibility: 'private' })).json().id as number;
    expect(
      (await api(sess.memberA!, 'POST', `/api/comments/${priv}/replies`, { body: 'x' })).statusCode,
    ).toBe(400);
    const rep = (
      await api(sess.leaderA!, 'POST', `/api/comments/${cls}/replies`, { body: 'x' })
    ).json().id as number;
    expect(
      (await api(sess.memberA!, 'POST', `/api/comments/${rep}/replies`, { body: 'y' })).statusCode,
    ).toBe(400);
  });
});

describe('編輯與刪除', () => {
  it('只有作者能改、能刪；別人一律 404', async () => {
    const id = (await post(sess.memberA!)).json().id as number;
    expect(
      (await api(sess.leaderA!, 'PATCH', `/api/comments/${id}`, { body: '改' })).statusCode,
    ).toBe(404);
    expect((await api(sess.owner!, 'DELETE', `/api/comments/${id}`)).statusCode).toBe(404);
    const r = await api(sess.memberA!, 'PATCH', `/api/comments/${id}`, { body: '改過了' });
    expect(r.statusCode).toBe(200);
    expect((await h.q(`SELECT body FROM comments WHERE id = $1`, [id]))[0]!.body).toBe('改過了');
    expect((await api(sess.memberA!, 'DELETE', `/api/comments/${id}`)).statusCode).toBe(204);
    expect((await h.q(`SELECT 1 FROM comments`)).length).toBe(0);
  });

  it('有回覆的留言被刪除：保留位置、清空內容；回覆還在', async () => {
    const id = (await post(sess.memberA!)).json().id as number;
    await api(sess.memberB!, 'POST', `/api/comments/${id}/replies`, { body: '回覆' });
    expect((await api(sess.memberA!, 'DELETE', `/api/comments/${id}`)).statusCode).toBe(204);
    const rows = await list(sess.memberB!);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id, deleted: true, body: '' });
    expect(rows[1]!.body).toBe('回覆');
    expect(
      (await api(sess.memberB!, 'POST', `/api/comments/${id}/replies`, { body: 'x' })).statusCode,
    ).toBe(400);
  });
});

describe('隱藏與取消隱藏', () => {
  it('班長隱藏本班成員的同班級留言：別人看到「已隱藏」且沒有內容，作者與班長仍看得到原文與原因；有操作紀錄', async () => {
    const id = (await post(sess.memberA!, { visibility: 'class' })).json().id as number;
    const bad = await api(sess.leaderA!, 'POST', `/api/comments/${id}/hide`, { reason: '  ' });
    expect(bad.statusCode).toBe(400);
    const r = await api(sess.leaderA!, 'POST', `/api/comments/${id}/hide`, { reason: '離題' });
    expect(r.statusCode).toBe(200);
    const [other] = await list(sess.leaderA!);
    expect(other).toMatchObject({ hidden: true, body: '我的留言', hiddenReason: '離題' });
    const [mine] = await list(sess.memberA!);
    expect(mine).toMatchObject({ hidden: true, body: '我的留言', hiddenReason: '離題' });
    const [owner] = await list(sess.owner!);
    expect(owner).toMatchObject({ hidden: true, body: '我的留言' });
    const [rows] = await h.q(
      `SELECT action, class_id, detail FROM audit_log WHERE action = 'comment.hide'`,
    );
    expect(Number(rows!.class_id)).toBe(h.classes.a);
    expect(rows!.detail.reason).toBe('離題');
  });

  it('公開的留言被隱藏後，沒有權限的人只看到已隱藏、沒有內容和原因', async () => {
    const id = (await post(sess.memberA!)).json().id as number;
    await api(sess.owner!, 'POST', `/api/comments/${id}/hide`, { reason: '不當' });
    for (const k of ['memberB', 'leaderB', 'loner']) {
      const [c] = await list(sess[k]!);
      expect(c, k).toMatchObject({
        id,
        hidden: true,
        body: '',
        hiddenReason: null,
        canManage: false,
      });
    }
  });

  it('取消隱藏：恢復顯示，並寫紀錄；重複取消沒有變化', async () => {
    const id = (await post(sess.memberA!)).json().id as number;
    await api(sess.leaderA!, 'POST', `/api/comments/${id}/hide`, { reason: '測試' });
    expect(
      (await api(sess.leaderA!, 'POST', `/api/comments/${id}/unhide`, {})).json().changed,
    ).toBe(true);
    expect(
      (await api(sess.leaderA!, 'POST', `/api/comments/${id}/unhide`, {})).json().changed,
    ).toBe(false);
    const [c] = await list(sess.memberB!);
    expect(c).toMatchObject({ hidden: false, body: '我的留言' });
    const acts = (await h.q(`SELECT action FROM audit_log ORDER BY id`)).map((r) => r.action);
    expect(acts).toEqual(['comment.hide', 'comment.unhide']);
  });

  it('越權：他班班長不能隱藏本班的同班級留言（404）；公開留言他班班長看得到但不能管（403）；成員不能管', async () => {
    const cls = (await post(sess.memberA!, { visibility: 'class' })).json().id as number;
    expect(
      (await api(sess.leaderB!, 'POST', `/api/comments/${cls}/hide`, { reason: 'x' })).statusCode,
    ).toBe(404);
    const pub = (await post(sess.memberA!)).json().id as number;
    expect(
      (await api(sess.leaderB!, 'POST', `/api/comments/${pub}/hide`, { reason: 'x' })).statusCode,
    ).toBe(403);
    expect(
      (await api(sess.memberB!, 'POST', `/api/comments/${pub}/hide`, { reason: 'x' })).statusCode,
    ).toBe(403);
    expect(
      (await api(sess.memberA!, 'POST', `/api/comments/${pub}/hide`, { reason: 'x' })).statusCode,
    ).toBe(403);
    expect((await h.q(`SELECT 1 FROM comments WHERE hidden_at IS NOT NULL`)).length).toBe(0);
    // 本班班長可以管公開的、作者在本班的留言
    expect(
      (await api(sess.leaderA!, 'POST', `/api/comments/${pub}/hide`, { reason: 'ok' })).statusCode,
    ).toBe(200);
  });

  it('管理權只看「作者是否在班長的班」：無班級者發的公開留言，只有站主能管', async () => {
    const pub = (await post(sess.loner!)).json().id as number;
    expect(
      (await api(sess.leaderA!, 'POST', `/api/comments/${pub}/hide`, { reason: 'x' })).statusCode,
    ).toBe(403);
    expect(
      (await api(sess.owner!, 'POST', `/api/comments/${pub}/hide`, { reason: 'x' })).statusCode,
    ).toBe(200);
  });
});

describe('頁面與後台', () => {
  it('段落頁：登入者有「留言」分頁與骨架，訪客的 HTML 沒有', async () => {
    await post(sess.memberA!);
    const member = await sess.memberA!.get(`/mini/${seg}/`);
    expect(member.body).toContain('id="comments-root"');
    expect(member.body).toContain('data-layer="comments"');
    expect(member.body).toContain('id="comments-count"');
    const visitor = await h.env.browser().get(`/mini/${seg}/`);
    expect(visitor.body).not.toContain('comments-root');
    expect(visitor.body).not.toContain('data-layer="comments"');
    expect(visitor.body).toContain('登入以留言');
  });

  it('後台留言管理：班長只看到本班成員的同班級與公開留言；站主看全部；私人永遠不出現', async () => {
    await post(sess.memberA!, { visibility: 'class', body: '甲班留言' });
    await post(sess.memberB!, { visibility: 'class', body: '乙班留言' });
    await post(sess.memberA!, { visibility: 'private', body: '私人的' });
    const la = await sess.leaderA!.get('/admin/comments');
    expect(la.body).toContain('甲班留言');
    expect(la.body).not.toContain('乙班留言');
    expect(la.body).not.toContain('私人的');
    const ow = await sess.owner!.get('/admin/comments');
    expect(ow.body).toContain('甲班留言');
    expect(ow.body).toContain('乙班留言');
    expect(ow.body).not.toContain('私人的');
  });

  it('後台表單隱藏／取消隱藏，並可只看已隱藏的', async () => {
    const id = (await post(sess.memberA!, { visibility: 'class' })).json().id as number;
    const r = await sess.leaderA!.post(`/admin/comments/${id}/hide`, { reason: '後台隱藏' });
    expect(r.statusCode).toBe(303);
    expect(
      (await h.q(`SELECT hidden_reason FROM comments WHERE id = $1`, [id]))[0]!.hidden_reason,
    ).toBe('後台隱藏');
    const only = await sess.leaderA!.get('/admin/comments?hidden=1');
    expect(only.body).toContain('後台隱藏');
    expect((await sess.leaderA!.post(`/admin/comments/${id}/unhide`)).statusCode).toBe(303);
    expect(
      (await h.q(`SELECT hidden_at FROM comments WHERE id = $1`, [id]))[0]!.hidden_at,
    ).toBeNull();
    // 他班班長碰不到
    expect(
      (await sess.leaderB!.post(`/admin/comments/${id}/hide`, { reason: 'x' })).statusCode,
    ).toBe(404);
  });
});

describe('整段留言與「我的留言」（ADR 0054，個人筆記併入）', () => {
  it('n 明確傳 null＝整段：成功，不記句首，排在全段清單最前面；沒傳 n 或亂傳仍是 400', async () => {
    const s = sess.memberA!;
    await post(s, { n: 2, body: '第二句的留言' });
    const r = await post(s, { n: null, body: '整段的心得' });
    expect(r.statusCode).toBe(201);
    const [row] = await h.q(`SELECT n, excerpt FROM comments WHERE body = '整段的心得'`);
    expect(row).toMatchObject({ n: null, excerpt: '' });
    const all = await list(s);
    expect(all.map((c) => c.body)).toEqual(['整段的心得', '第二句的留言']);
    expect(all[0]).toMatchObject({ n: null, excerpt: '' });
    const noN = await api(s, 'POST', '/api/comments', {
      scripture: 'mini',
      segment: seg,
      body: 'x',
      visibility: 'public',
    });
    expect(noN.statusCode).toBe(400);
    expect((await post(s, { n: 'abc' })).statusCode).toBe(400);
  });

  it('整段留言一樣有可見範圍、回覆（不綁句）、編輯、刪除與隱藏；私人整段只有自己看得到', async () => {
    const a = sess.memberA!;
    const pub = (await (await post(a, { n: null, body: '公開的整段' })).json()).id as number;
    const priv = (
      await (await post(a, { n: null, body: '私人的整段', visibility: 'private' })).json()
    ).id as number;
    expect((await list(sess.memberB!)).map((c) => c.body)).toEqual(['公開的整段']);
    expect((await list(a)).map((c) => c.id)).toEqual([pub, priv].sort((x, y) => x - y));
    // 回覆沿用整段（n 空）
    const rep = await api(sess.memberB!, 'POST', `/api/comments/${pub}/replies`, { body: '回覆' });
    expect(rep.statusCode).toBe(201);
    expect((await h.q(`SELECT n FROM comments WHERE id = $1`, [rep.json().id]))[0]!.n).toBeNull();
    expect((await api(a, 'POST', `/api/comments/${priv}/replies`, { body: 'x' })).statusCode).toBe(
      400,
    );
    // 編輯、隱藏
    expect((await api(a, 'PATCH', `/api/comments/${priv}`, { body: '改過' })).statusCode).toBe(200);
    const hide = await sess.owner!.post(`/admin/comments/${pub}/hide`, { reason: '測試' });
    expect([302, 303]).toContain(hide.statusCode);
    expect((await list(sess.memberB!)).find((c) => c.id === pub)).toMatchObject({
      hidden: true,
      body: '',
    });
  });

  it('字數上限 20,000：剛好可以，多一字不行；單句留言同樣', async () => {
    const s = sess.memberA!;
    expect(
      (await post(s, { n: null, body: '字'.repeat(20000), visibility: 'private' })).statusCode,
    ).toBe(201);
    expect((await post(s, { n: null, body: '字'.repeat(20001) })).statusCode).toBe(400);
    expect(
      (await post(s, { n: 1, body: '字'.repeat(20000), visibility: 'private' })).statusCode,
    ).toBe(201);
  });

  it('/me/comments：只列自己的（含私人），整段標「整段」，句留言連到該句；別人看不到；訪客 302', async () => {
    const a = sess.memberA!;
    await post(a, { n: null, body: '我的整段心得 標記整段甲', visibility: 'private' });
    await post(a, { n: 2, body: '我對第二句的看法 標記句甲', visibility: 'class' });
    await post(sess.memberB!, { n: null, body: '乙的留言 標記乙九', visibility: 'public' });
    const res = await a.get('/me/comments');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('標記整段甲');
    expect(res.body).toContain('標記句甲');
    expect(res.body).not.toContain('標記乙九');
    expect(res.body).toContain('整段');
    expect(res.body).toContain('第 2 句');
    expect(res.body).toContain(`/mini/${seg}/#layer=comments&amp;s=2`);
    expect(res.body).toContain('私人');
    expect(res.headers['cache-control']).toContain('no-store');
    const guest = await h.env.browser().get('/me/comments');
    expect(guest.statusCode).toBe(302);
    // 沒有留言的人看到空狀態
    expect((await sess.loner!.get('/me/comments')).body).toContain('還沒有留言');
  });

  it('留言內容在「我的留言」頁以純文字輸出（跳脫）', async () => {
    const a = sess.memberA!;
    await post(a, { n: null, body: '<img src=x onerror=alert(1)>', visibility: 'private' });
    const res = await a.get('/me/comments');
    expect(res.body).not.toContain('<img src=x');
    expect(res.body).toContain('&lt;img');
  });
});
