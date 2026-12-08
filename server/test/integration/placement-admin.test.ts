import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { importScripture } from '../../src/importer/run.js';
import { startAdminEnv, EMAILS, type AdminEnv } from '../helpers/adminEnv.js';
import { FIXTURE_DIR } from '../helpers/importer.js';

/** 後台「講次歸段」頁的路由（ADR 0063）：只有站主；寫入需 CSRF；套用才重新匯入。 */
let h: AdminEnv;
const URL = '/admin/placement?scripture=mini&seg=1.1';
const form = (over: Record<string, string> = {}) => ({
  scripture: 'mini',
  seg: '1.1',
  layer: 'jiangji',
  ...over,
});

beforeAll(async () => {
  h = await startAdminEnv({ env: { DATA_DIR: FIXTURE_DIR } });
});
afterAll(async () => {
  await h.close();
});
beforeEach(async () => {
  await h.q(`DELETE FROM layer_arrangements`);
  await h.q(`DELETE FROM audit_log`);
  await h.q(`UPDATE scriptures SET placement_dirty_at = NULL`);
});

describe('講次歸段頁', () => {
  it('站主看得到這一段各層的講次；班長、成員、訪客不行', async () => {
    const owner = await h.login(EMAILS.owner);
    const res = await owner.get(URL);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('講次歸段');
    expect(res.body).toContain('0002');
    expect((await (await h.login(EMAILS.leaderA)).get(URL)).statusCode).toBe(403);
    expect((await (await h.login(EMAILS.memberA)).get(URL)).statusCode).toBe(403);
    expect([302, 303, 401, 403]).toContain((await h.env.browser().get(URL)).statusCode);
  });

  it('沒有選段也能開（只顯示選單）；不存在的經書 404', async () => {
    const owner = await h.login(EMAILS.owner);
    expect((await owner.get('/admin/placement?scripture=mini')).statusCode).toBe(200);
    expect((await owner.get('/admin/placement?scripture=nope')).statusCode).toBe(404);
  });
});

describe('調整與套用', () => {
  it('四種排序操作成功後，都回到被調整講次的新位置', async () => {
    const owner = await h.login(EMAILS.owner);
    await h.q(
      `UPDATE segment_layer_content c SET source=jsonb_set(c.source,'{volume}',to_jsonb(c.ord+1)) FROM layers l,segments g WHERE l.id=c.layer_id AND g.id=c.segment_id AND l.code='jiangji' AND g.seg_id='1.1'`,
    );
    const body = (await owner.get(URL)).body;
    expect(body).toContain('移至頂端');
    expect(body).toContain('移至底端');
    for (const op of ['first', 'last', 'up', 'down']) {
      const r = await owner.post('/admin/placement/edit', form({ op, work: 'W3', volume: '2' }));
      expect(r.statusCode).toBe(303);
      expect(r.headers.location).toBe(URL + '#placement-jiangji-W3-2');
      expect((await owner.get(URL)).body).toContain('id="placement-jiangji-W3-2"');
    }
  });

  it('局部儲存回傳目前類別的片段；錯誤、權限與 CSRF 檢查仍生效', async () => {
    const owner = await h.login(EMAILS.owner);
    const edit = (payload: Record<string, string>, csrf = owner.csrf) =>
      owner.b.req({
        method: 'POST',
        url: '/admin/placement/edit',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'x-csrf-token': csrf,
        },
        payload: form(payload),
      });
    const result = await edit({ op: 'reset' });
    expect(result.statusCode).toBe(200);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.headers.location).toBeUndefined();
    expect(result.headers['set-cookie']).toBeUndefined();
    expect(result.json()).toMatchObject({ layer: 'jiangji', pending: true });
    expect(result.json().html).toContain('data-placement-layer="jiangji"');
    expect(result.json().html).not.toContain('<html');
    expect(result.json().html).not.toContain('data-placement-layer="zhenru"');
    const invalid = await edit({ op: 'explode' });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error).toBeTruthy();
    expect((await edit({ op: 'reset' }, 'wrong-token')).statusCode).toBe(403);
    const leader = await h.login(EMAILS.leaderA);
    expect(
      (
        await leader.b.req({
          method: 'POST',
          url: '/admin/placement/edit',
          headers: { accept: 'application/json', 'x-csrf-token': leader.csrf },
          payload: form({ op: 'reset' }),
        })
      ).statusCode,
    ).toBe(403);
  });

  it('沒有 CSRF 或班長操作都被擋，資料不變', async () => {
    const owner = await h.login(EMAILS.owner);
    const noCsrf = await owner.post('/admin/placement/edit', form({ op: 'reset' }), {
      csrf: null,
    });
    expect(noCsrf.statusCode).toBe(403);
    const leader = await h.login(EMAILS.leaderA);
    expect((await leader.post('/admin/placement/edit', form({ op: 'reset' }))).statusCode).toBe(
      403,
    );
    expect((await leader.post('/admin/placement/apply', form())).statusCode).toBe(403);
    expect(await h.q(`SELECT 1 FROM layer_arrangements`)).toHaveLength(0);
  });

  it('不合法的操作回 400，不寫資料', async () => {
    const owner = await h.login(EMAILS.owner);
    const r = await owner.post('/admin/placement/edit', form({ op: 'explode' }));
    expect(r.statusCode).toBe(400);
    expect(await h.q(`SELECT 1 FROM layer_arrangements`)).toHaveLength(0);
  });

  it('套用：沒有待套用的變更時也不出錯', async () => {
    const owner = await h.login(EMAILS.owner);
    const r = await owner.post('/admin/placement/apply', form());
    expect([200, 303]).toContain(r.statusCode);
    // 匯入內容未變，講次仍在
    const rows = await h.q(
      `SELECT count(*)::int AS n FROM segment_layer_content c
         JOIN layers l ON l.id = c.layer_id WHERE l.code = 'jiangji'`,
    );
    expect(Number(rows[0]!.n)).toBeGreaterThan(0);
  });

  it('套用不會讓匯入結果變壞：再匯入一次仍成功', async () => {
    const out = await importScripture(h.env.db.pool, { dataDir: FIXTURE_DIR, code: 'mini' });
    expect(out.ok).toBe(true);
  });
});
