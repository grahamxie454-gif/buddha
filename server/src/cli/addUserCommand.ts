import { parseArgs } from 'node:util';
import { loadImportConfig } from '../config.js';
import { createPool } from '../db/pool.js';
import { addUser, emailSchema, setOwner } from '../services/users.js';

const USAGE = `用法：node dist/cli/add-user.js --email <email> [--name <顯示名稱>] [--owner]
      node dist/cli/add-user.js <email> ["<顯示名稱>"]

  --email <email>   要加入登入名單的 Google 帳號 email（不分大小寫）
  --name <名稱>     顯示名稱；省略則用 email @ 前面的部分，首次登入時改用 Google 名稱
  --owner           同時設為站主（全站只有一位，原站主會降為一般使用者）。
                    注意：啟動時以 .env 的 OWNER_EMAIL 為準，兩者不同則下次重啟會換回去。
  -h, --help        顯示說明

已在名單內的 email 不會重複建立（有給 --name 才會更新顯示名稱）。
需要環境變數 DATABASE_URL。`;

export interface Io {
  out: (s: string) => void;
  err: (s: string) => void;
}

/** 回傳結束代碼：0 成功、1 執行失敗、2 用法或設定錯誤。 */
export async function runAddUserCommand(
  argv: string[],
  env: Record<string, string | undefined>,
  io: Io,
): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        email: { type: 'string' },
        name: { type: 'string' },
        owner: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
      allowPositionals: true,
    });
  } catch (e) {
    io.err(`參數錯誤：${(e as Error).message}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    io.out(USAGE);
    return 0;
  }
  if (positionals.length > 2 || (values.email && positionals.length > 0)) {
    io.err(`參數過多或重複指定。\n\n${USAGE}`);
    return 2;
  }
  const rawEmail = values.email ?? positionals[0];
  const name = values.name ?? (values.email ? undefined : positionals[1]);
  if (!rawEmail) {
    io.err(`請指定 --email。\n\n${USAGE}`);
    return 2;
  }
  const email = emailSchema.safeParse(rawEmail.trim());
  if (!email.success) {
    io.err(`email 格式不正確：${rawEmail.slice(0, 80)}`);
    return 2;
  }
  if (name !== undefined && (name.trim() === '' || name.trim().length > 100)) {
    io.err('顯示名稱不可為空，且不可超過 100 字。');
    return 2;
  }

  let config;
  try {
    config = loadImportConfig(env);
  } catch (e) {
    io.err((e as Error).message);
    return 2;
  }

  const pool = createPool(config.DATABASE_URL);
  try {
    const r = await addUser(pool, { email: email.data, name, actorLabel: 'cli:add-user' });
    if (r.created) {
      io.out(`已加入名單：${r.user.email}（顯示名稱：${r.user.displayName}）`);
    } else if (r.nameChanged) {
      io.out(`${r.user.email} 已在名單內，顯示名稱更新為：${r.user.displayName}`);
    } else {
      io.out(`${r.user.email} 已在名單內，沒有變更。`);
    }
    if (r.user.status === 'disabled' && !values.owner) {
      io.out('提醒：這個帳號目前是停用狀態，仍無法登入。');
    }
    if (values.owner) {
      const o = await setOwner(pool, email.data, 'cli:add-user');
      io.out(
        o.changed
          ? `已設為站主：${o.user.email}。請確認 .env 的 OWNER_EMAIL 也是這個 email，否則下次啟動會換回去。`
          : `${o.user.email} 已經是站主。`,
      );
    }
    return 0;
  } catch (e) {
    io.err(`執行失敗：${e instanceof Error ? e.message : String(e)}`);
    return 1;
  } finally {
    await pool.end();
  }
}
