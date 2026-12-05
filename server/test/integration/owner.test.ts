import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setOwner } from '../../src/services/users.js';
import { createTestDatabase, type TestDatabase } from '../helpers/db.js';

/** M4-11：OWNER_EMAIL 啟動時 upsert；全站只有一位站主。 */
let db: TestDatabase;
const owners = async () =>
  (
    await db.pool.query(`SELECT email::text AS email FROM users WHERE is_owner ORDER BY id`)
  ).rows.map((r) => r.email);
const auditCount = async () =>
  Number(
    (await db.pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE action='owner.set'`))
      .rows[0].n,
  );

beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.drop();
});
beforeEach(async () => {
  await db.pool.query('DELETE FROM audit_log');
  await db.pool.query('DELETE FROM users');
});

describe('setOwner（OWNER_EMAIL 啟動 upsert）', () => {
  it('名單是空的：建立站主（is_owner=true、active）並留下紀錄', async () => {
    const r = await setOwner(db.pool, 'Owner@Example.com', 'system:startup');
    expect(r.changed).toBe(true);
    expect(r.user).toMatchObject({ isOwner: true, status: 'active' });
    expect(await owners()).toEqual(['Owner@Example.com']);
    expect(await auditCount()).toBe(1);
  });

  it('冪等：再執行一次不變、不重複建立、不再寫紀錄', async () => {
    const a = await setOwner(db.pool, 'owner@example.com', 'system:startup');
    const b = await setOwner(db.pool, 'OWNER@example.com', 'system:startup');
    expect(b.changed).toBe(false);
    expect(b.user.id).toBe(a.user.id);
    expect(Number((await db.pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n)).toBe(1);
    expect(await auditCount()).toBe(1);
  });

  it('更換 OWNER_EMAIL：舊站主降為一般使用者（仍在名單內），新者成為站主，仍只有一位', async () => {
    await setOwner(db.pool, 'old@example.com', 'system:startup');
    const r = await setOwner(db.pool, 'new@example.com', 'system:startup');
    expect(r.changed).toBe(true);
    expect(await owners()).toEqual(['new@example.com']);
    const old = (
      await db.pool.query(`SELECT status, is_owner FROM users WHERE email='old@example.com'`)
    ).rows[0];
    expect(old).toEqual({ status: 'active', is_owner: false });
    const log = (await db.pool.query(`SELECT detail FROM audit_log ORDER BY id DESC LIMIT 1`))
      .rows[0];
    expect(log.detail.previousOwner).toBe('old@example.com');
  });

  it('新站主本來就在名單內（一般成員）：升級，保留其顯示名稱與 google_sub', async () => {
    await db.pool.query(
      `INSERT INTO users (email, display_name, google_sub) VALUES ('m@example.com','小明','g-m')`,
    );
    await setOwner(db.pool, 'boss@example.com', 'system:startup');
    await setOwner(db.pool, 'm@example.com', 'system:startup');
    expect(await owners()).toEqual(['m@example.com']);
    const m = (
      await db.pool.query(`SELECT display_name, google_sub FROM users WHERE email='m@example.com'`)
    ).rows[0];
    expect(m).toEqual({ display_name: '小明', google_sub: 'g-m' });
  });

  it('站主被停用：重啟時恢復為 active', async () => {
    await setOwner(db.pool, 'owner@example.com', 'system:startup');
    await db.pool.query(`UPDATE users SET status='disabled'`);
    const r = await setOwner(db.pool, 'owner@example.com', 'system:startup');
    expect(r.changed).toBe(true);
    expect(r.user.status).toBe('active');
  });

  it('同時啟動兩個程序也只會有一位站主', async () => {
    await Promise.allSettled([
      setOwner(db.pool, 'a@example.com', 'x'),
      setOwner(db.pool, 'b@example.com', 'x'),
      setOwner(db.pool, 'a@example.com', 'x'),
    ]);
    expect((await owners()).length).toBe(1);
  });

  it('email 格式錯誤：拋出錯誤，不改動資料', async () => {
    await setOwner(db.pool, 'owner@example.com', 'x');
    await expect(setOwner(db.pool, 'not-an-email', 'x')).rejects.toThrow();
    expect(await owners()).toEqual(['owner@example.com']);
  });
});
