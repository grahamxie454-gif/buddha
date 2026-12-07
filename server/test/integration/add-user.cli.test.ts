import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runAddUserCommand } from '../../src/cli/addUserCommand.js';
import { createTestDatabase, type TestDatabase } from '../helpers/db.js';

let db: TestDatabase;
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

async function run(
  argv: string[],
  env: Record<string, string | undefined> = { DATABASE_URL: db.url },
) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runAddUserCommand(argv, env, {
    out: (s) => out.push(s),
    err: (s) => err.push(s),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const row = async (email: string) =>
  (
    await db.pool.query(
      `SELECT email::text AS email, display_name, status, is_owner, google_sub FROM users WHERE email = $1`,
      [email],
    )
  ).rows[0];

describe('add-user 指令', () => {
  it('--email 與 --name：加入名單（active、非站主、尚未綁定 Google），並寫入操作紀錄', async () => {
    const r = await run(['--email', 'Amy@Example.com', '--name', '小美']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('已加入名單');
    expect(await row('amy@example.com')).toMatchObject({
      display_name: '小美',
      status: 'active',
      is_owner: false,
      google_sub: null,
    });
    const log = (await db.pool.query(`SELECT action, actor_label, detail FROM audit_log`)).rows;
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ action: 'user.add', actor_label: 'cli:add-user' });
  });

  it('省略 --name：顯示名稱取 email @ 前面的部分', async () => {
    await run(['--email', 'bob@example.com']);
    expect((await row('bob@example.com')).display_name).toBe('bob');
  });

  it('也接受位置參數（<email> "<名稱>"，里程碑規格的寫法）', async () => {
    const r = await run(['carol@example.com', '卡蘿']);
    expect(r.code).toBe(0);
    expect((await row('carol@example.com')).display_name).toBe('卡蘿');
  });

  it('冪等：email 已在名單內（不分大小寫）不重複建立、不改名；有給 --name 才更新', async () => {
    await run(['--email', 'amy@example.com', '--name', '小美']);
    const again = await run(['--email', 'AMY@example.com']);
    expect(again.code).toBe(0);
    expect(again.out).toContain('已在名單內');
    expect(Number((await db.pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n)).toBe(1);
    expect((await row('amy@example.com')).display_name).toBe('小美');
    const renamed = await run(['--email', 'amy@example.com', '--name', '美美']);
    expect(renamed.out).toContain('更新');
    expect((await row('amy@example.com')).display_name).toBe('美美');
  });

  it('--owner：設為站主，原站主降級；仍只有一位', async () => {
    await run(['--email', 'a@example.com', '--owner']);
    const r = await run(['--email', 'b@example.com', '--owner']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('OWNER_EMAIL');
    expect((await row('a@example.com')).is_owner).toBe(false);
    expect((await row('b@example.com')).is_owner).toBe(true);
  });

  it('不接受停用帳號被默默忽略：提醒仍無法登入', async () => {
    await run(['--email', 'x@example.com']);
    await db.pool.query(`UPDATE users SET status='disabled' WHERE email='x@example.com'`);
    const r = await run(['--email', 'x@example.com']);
    expect(r.out).toContain('停用');
  });

  it.each([
    ['--email', 'not-an-email'],
    ['--email', 'a@b'],
    ['--email', ''],
  ])('不合法的 email %j：結束代碼 2、不寫入', async (...argv) => {
    const r = await run(argv);
    expect(r.code).toBe(2);
    expect(Number((await db.pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n)).toBe(0);
  });

  it('缺 email、未知參數、名稱過長：結束代碼 2 並顯示用法', async () => {
    expect((await run([])).code).toBe(2);
    const unknown = await run(['--email', 'a@example.com', '--bogus']);
    expect(unknown.code).toBe(2);
    expect(unknown.err).toContain('用法');
    expect((await run(['--email', 'a@example.com', '--name', 'x'.repeat(101)])).code).toBe(2);
    expect((await run(['--email', 'a@example.com', '--name', '  '])).code).toBe(2);
  });

  it('缺 DATABASE_URL：指出變數名稱、結束代碼 2；不需要其他設定', async () => {
    const r = await run(['--email', 'a@example.com'], {});
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/DATABASE_URL：必須設定/);
  });

  it('資料庫連不上：結束代碼 1，訊息不含連線字串', async () => {
    const r = await run(['--email', 'a@example.com'], {
      DATABASE_URL: 'postgres://u:secretpw@127.0.0.1:1/none',
    });
    expect(r.code).toBe(1);
    expect(r.err).not.toContain('secretpw');
  });

  it('--help', async () => {
    const r = await run(['--help']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('--email');
  });

  const built = join(import.meta.dirname, '..', '..', 'dist', 'cli', 'add-user.js');
  it.skipIf(!existsSync(built))(
    '編譯後的 node dist/cli/add-user.js 可執行（npm run build 之後）',
    () => {
      const r = spawnSync('node', [built, '--email', 'dist@example.com', '--name', '編譯版'], {
        env: { ...process.env, DATABASE_URL: db.url },
        encoding: 'utf8',
      });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('已加入名單');
    },
  );
});
