import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Viewer } from '../../src/services/access.js';
import { FOOTER, startReaderEnv, type ReaderEnv } from '../helpers/reader.js';

/** 入口頁的登入者檢視（M3 只有「接縫」：getViewer 可注入；真正的登入在 M4）。 */

let viewer: Viewer | null = null;
let env: ReaderEnv;

beforeAll(async () => {
  env = await startReaderEnv({ getViewer: async () => viewer });
  const q = (sql: string, p: unknown[] = []) => env.db.pool.query(sql, p);
  const u = (
    await q(
      `INSERT INTO users (email, display_name) VALUES ('a@example.com','小明'),('b@example.com','小華'),('c@example.com','無班級') RETURNING id`,
    )
  ).rows.map((r) => Number(r.id));
  const [c1, c2, c3] = (
    await q(`INSERT INTO classes (name) VALUES ('週三班'),('週五班'),('舊班') RETURNING id`)
  ).rows.map((r) => Number(r.id));
  await q(`UPDATE classes SET archived_at = now() WHERE id = $1`, [c3]);
  await q(
    `INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$2,'member'),($3,$2,'member'),($4,$2,'member'),($1,$5,'member')`,
    [c1, u[0], c2, c3, u[1]],
  );
  const sc = Number((await q(`SELECT id FROM scriptures WHERE code='lamrim'`)).rows[0].id);
  await q(`INSERT INTO class_scriptures (class_id, scripture_id) VALUES ($1,$2)`, [c1, sc]);
  const seg = Number((await q(`SELECT id FROM segments WHERE seg_id='Z1'`)).rows[0].id);
  await q(
    `INSERT INTO weekly_study (class_id, scripture_id, segment_id, set_by) VALUES ($1,$2,$3,$4)`,
    [c1, sc, seg, u[0]],
  );
  viewer = null;
  (env as unknown as { ids: number[] }).ids = u;
});
afterAll(async () => {
  await env.close();
});

const page = (cookie?: string) =>
  env.app.inject({ method: 'GET', url: '/', headers: cookie ? { cookie } : {} });
const asUser = (i: number): Viewer => ({
  id: (env as unknown as { ids: number[] }).ids[i]!,
  displayName: ['小明', '小華', '無班級'][i]!,
  isOwner: false,
  isLeader: false,
  csrfToken: 'tok',
});

describe('入口頁：登入者檢視（M3.1 右欄）', () => {
  it('屬多班者看到班級切換（排除已封存班級）、本週研討段與班級經典', async () => {
    viewer = asUser(0);
    const res = await page();
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('我的班級');
    expect(res.body).toContain('小明');
    expect(res.body).toContain('登出');
    expect(res.body).not.toContain('>登入<');
    expect(res.body).toContain('週三班');
    expect(res.body).toContain('週五班');
    expect(res.body).not.toContain('舊班');
    expect(res.body).toContain('本週研討');
    expect(res.body).toMatch(/href="\/lamrim\/Z1\/"/);
    expect(res.body).toContain('班級研讀的經典');
    expect(res.body).toContain('name="_csrf" value="tok"');
    expect(res.body).toContain(FOOTER);
  });

  it('切換班級：cls 指到自己的班才生效；他班的值被忽略；週五班尚未設定本週研討段', async () => {
    viewer = asUser(0);
    const classes = (await env.db.pool.query(`SELECT id, name FROM classes`)).rows;
    const fri = classes.find((c) => c.name === '週五班');
    const res = await page(`cls=${fri.id}`);
    expect(res.body).toContain('班長尚未設定本週研討範圍');
    expect(res.body).toMatch(/<option value="\d+" selected>\s*週五班/);
    // 小華只屬於週三班；指向週五班的 cls 被忽略，回到自己的班
    viewer = asUser(1);
    const other = await page(`cls=${fri.id}`);
    expect(other.body).toContain('週三班');
    expect(other.body).not.toContain('週五班');
  });

  it('沒有班級者：提示「尚未加入班級，請聯絡班長」並仍列出公開經典', async () => {
    viewer = asUser(2);
    const res = await page();
    expect(res.body).toContain('尚未加入班級，請聯絡班長');
    expect(res.body).toContain('菩提道次第廣論');
    expect(res.body).not.toContain('本週研討');
  });

  it('訪客看不到任何班級與本週標記（同一站台）', async () => {
    viewer = null;
    const res = await page();
    expect(res.body).not.toContain('我的班級');
    expect(res.body).not.toContain('本週研討');
  });

  it('站主／班長的頁首有「後台」連結', async () => {
    viewer = { ...asUser(0), isOwner: true };
    expect((await page()).body).toContain('href="/admin"');
    viewer = asUser(0);
    expect((await page()).body).not.toContain('href="/admin"');
  });

  it('非公開經典：訪客 404，站主可讀（目錄已快取後調整也即時生效）', async () => {
    expect((await env.app.inject('/lamrim/Z1/')).statusCode).toBe(200);
    await env.db.pool.query(`UPDATE scriptures SET is_public = false WHERE code = 'lamrim'`);
    try {
      viewer = null;
      expect((await env.app.inject('/lamrim/')).statusCode).toBe(404);
      expect((await env.app.inject('/lamrim/Z1/')).statusCode).toBe(404);
      expect((await page()).body).not.toContain('href="/lamrim/"');
      viewer = { ...asUser(0), isOwner: true };
      expect((await env.app.inject('/lamrim/Z1/')).statusCode).toBe(200);
    } finally {
      await env.db.pool.query(`UPDATE scriptures SET is_public = true WHERE code = 'lamrim'`);
      viewer = null;
    }
  });
});
