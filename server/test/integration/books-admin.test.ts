import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { importScripture } from '../../src/importer/run.js';
import { startAdminEnv, EMAILS, type AdminEnv } from '../helpers/adminEnv.js';
import { FIXTURE_DIR } from '../helpers/importer.js';

/** 後台「經書」頁（ADR 0052）：經書與各層的名稱、排序、啟用、訪客可見。 */
let h: AdminEnv;
let scId: number;

const book = async () =>
  (await h.q(`SELECT title, short_title, sort_order, is_public, admin_edited FROM scriptures`))[0]!;
const layer = async (code: string) =>
  (
    await h.q(
      `SELECT id, kind, label, sort_order, is_enabled, is_public_default, admin_edited
         FROM layers WHERE scripture_id = $1 AND code = $2`,
      [scId, code],
    )
  )[0]!;

beforeAll(async () => {
  h = await startAdminEnv();
  scId = Number((await h.q(`SELECT id FROM scriptures WHERE code = 'mini'`))[0]!.id);
});
afterAll(async () => {
  await h.close();
});
beforeEach(async () => {
  await h.q(`DELETE FROM audit_log`);
  const out = await importScripture(h.env.db.pool, { dataDir: FIXTURE_DIR, code: 'mini' });
  if (!out.ok) throw new Error(out.errors.join('\n'));
  // 還原成匯入的初始狀態
  await h.q(`UPDATE scriptures SET admin_edited = false, is_public = true`);
  await h.q(`UPDATE layers SET admin_edited = false, is_enabled = true`);
  await importScripture(h.env.db.pool, { dataDir: FIXTURE_DIR, code: 'mini' });
});

const bookForm = (over: Record<string, string> = {}) => ({
  title: '迷你經典',
  shortTitle: '迷你',
  sortOrder: '5',
  isPublic: '1',
  ...over,
});

describe('經書頁', () => {
  it('站主看得到每部經書與各層；班長與成員不行', async () => {
    const owner = await h.login(EMAILS.owner);
    const res = await owner.get('/admin/books');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('mini');
    expect(res.body).toContain('儲存經書設定');
    expect((await (await h.login(EMAILS.leaderA)).get('/admin/books')).statusCode).toBe(403);
    expect((await (await h.login(EMAILS.memberA)).get('/admin/books')).statusCode).toBe(403);
  });
});

describe('經書設定', () => {
  it('改名稱、簡稱、排序與訪客可讀：寫入資料庫、操作紀錄含前後值、名稱立即生效', async () => {
    const owner = await h.login(EMAILS.owner);
    const r = await owner.post('/admin/books/mini', bookForm({ title: '改過的名稱' }));
    expect(r.statusCode).toBe(303);
    expect(await book()).toMatchObject({
      title: '改過的名稱',
      short_title: '迷你',
      sort_order: 5,
      is_public: true,
      admin_edited: true,
    });
    const [a] = await h.q(`SELECT detail FROM audit_log WHERE action = 'book.edit'`);
    expect(a!.detail.before.title).not.toBe('改過的名稱');
    expect(a!.detail.after.title).toBe('改過的名稱');
    expect((await h.env.browser().get('/mini/')).body).toContain('改過的名稱');
  });

  it('關掉「訪客可閱讀」：訪客讀不到，登入的站主仍可讀；只改這個不標記為已自訂名稱', async () => {
    const owner = await h.login(EMAILS.owner);
    const cur = await book();
    await owner.post(
      '/admin/books/mini',
      bookForm({
        title: cur.title,
        shortTitle: cur.short_title ?? '',
        sortOrder: String(cur.sort_order),
        isPublic: '',
      }),
    );
    const after = await book();
    expect(after.is_public).toBe(false);
    expect(after.admin_edited).toBe(false);
    expect((await h.env.browser().get('/mini/')).statusCode).not.toBe(200);
    expect((await owner.get('/mini/')).statusCode).toBe(200);
  });

  it('輸入不合法：不改資料', async () => {
    const owner = await h.login(EMAILS.owner);
    const before = await book();
    for (const bad of [{ title: '  ' }, { sortOrder: 'abc' }, { sortOrder: '100000' }] as Record<
      string,
      string
    >[]) {
      expect((await owner.post('/admin/books/mini', bookForm(bad))).statusCode).toBe(400);
    }
    expect(await book()).toEqual(before);
  });

  it('不存在的經書 404；班長不能改', async () => {
    const owner = await h.login(EMAILS.owner);
    expect((await owner.post('/admin/books/nope', bookForm())).statusCode).toBe(404);
    expect(
      (await (await h.login(EMAILS.leaderA)).post('/admin/books/mini', bookForm())).statusCode,
    ).toBe(403);
  });

  it('改過名稱之後重新匯入，不會蓋掉站主的名稱與排序', async () => {
    const owner = await h.login(EMAILS.owner);
    await owner.post('/admin/books/mini', bookForm({ title: '站主的名稱', sortOrder: '77' }));
    const out = await importScripture(h.env.db.pool, { dataDir: FIXTURE_DIR, code: 'mini' });
    expect(out.ok).toBe(true);
    expect(await book()).toMatchObject({ title: '站主的名稱', sort_order: 77 });
  });
});

describe('層設定', () => {
  it('停用某一層：訪客與站主都不再看到它；操作紀錄有前後值', async () => {
    const owner = await h.login(EMAILS.owner);
    const hz = await layer('hezhu');
    const r = await owner.post(`/admin/books/mini/layers/${hz.id}`, {
      label: hz.label,
      sortOrder: String(hz.sort_order),
      isPublicDefault: '1',
    });
    expect(r.statusCode).toBe(303);
    expect((await layer('hezhu')).is_enabled).toBe(false);
    const page = await h.env.browser().get('/mini/');
    expect(page.statusCode).toBe(200);
    const [a] = await h.q(`SELECT detail FROM audit_log WHERE action = 'layer.edit'`);
    expect(a!.detail.before.isEnabled).toBe(true);
    expect(a!.detail.after.isEnabled).toBe(false);
  });

  it('改名稱與排序：標記已自訂，重新匯入保留；訪客預設可見可關閉', async () => {
    const owner = await h.login(EMAILS.owner);
    const hz = await layer('hezhu');
    await owner.post(`/admin/books/mini/layers/${hz.id}`, {
      label: '合註（自訂）',
      sortOrder: '99',
      isEnabled: '1',
    });
    expect(await layer('hezhu')).toMatchObject({
      label: '合註（自訂）',
      sort_order: 99,
      is_enabled: true,
      is_public_default: false,
      admin_edited: true,
    });
    await importScripture(h.env.db.pool, { dataDir: FIXTURE_DIR, code: 'mini' });
    expect(await layer('hezhu')).toMatchObject({ label: '合註（自訂）', sort_order: 99 });
  });

  it('原文層不能停用；不合法的輸入與不存在的層被拒絕', async () => {
    const owner = await h.login(EMAILS.owner);
    const yw = await layer('yuanwen');
    await owner.post(`/admin/books/mini/layers/${yw.id}`, {
      label: yw.label,
      sortOrder: String(yw.sort_order),
    });
    expect((await layer('yuanwen')).is_enabled).toBe(true);
    expect(
      (await owner.post(`/admin/books/mini/layers/${yw.id}`, { label: '', sortOrder: '1' }))
        .statusCode,
    ).toBe(400);
    expect(
      (await owner.post(`/admin/books/mini/layers/999999`, { label: 'x', sortOrder: '1' }))
        .statusCode,
    ).toBe(404);
  });
});
