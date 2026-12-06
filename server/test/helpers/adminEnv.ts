import type { AppDeps } from '../../src/app.js';
import { startAuthEnv, type AuthEnv, type Browser } from './authEnv.js';

/** 後台測試環境：真實登入（測試登入）＋迷你經典，預先建立站主、班長、成員與兩個班。 */
/** 查詢結果列（欄位型別由各測試自行斷言） */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export interface AdminEnv {
  env: AuthEnv;
  ids: {
    owner: number;
    leaderA: number;
    memberA: number;
    leaderB: number;
    memberB: number;
    loner: number;
    disabled: number;
  };
  classes: { a: number; b: number };
  /** 已登入的瀏覽器與其 CSRF 權杖 */
  login: (email: string) => Promise<Session>;
  q: (sql: string, params?: unknown[]) => Promise<Row[]>;
  close: () => Promise<void>;
}

export interface Session {
  b: Browser;
  csrf: string;
  get: (url: string) => ReturnType<Browser['get']>;
  /** 以表單（x-www-form-urlencoded）POST；預設帶正確的 _csrf */
  post: (
    url: string,
    form?: Record<string, string | string[]>,
    opts?: { csrf?: string | null; origin?: string },
  ) => ReturnType<Browser['req']>;
}

export function encodeForm(form: Record<string, string | string[]>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(form)) for (const x of [v].flat()) p.append(k, x);
  return p.toString();
}

export const EMAILS = {
  owner: 'owner@example.com',
  leaderA: 'leader-a@example.com',
  memberA: 'member-a@example.com',
  leaderB: 'leader-b@example.com',
  memberB: 'member-b@example.com',
  loner: 'loner@example.com',
  disabled: 'disabled@example.com',
} as const;

export async function startAdminEnv(
  opts: {
    logStream?: { write: (msg: string) => void };
    deps?: Partial<AppDeps>;
    /** 額外環境變數（例如 DATA_DIR） */
    env?: Record<string, string>;
  } = {},
): Promise<AdminEnv> {
  const env = await startAuthEnv({
    withBooks: true,
    ...(opts.logStream || opts.deps || opts.env
      ? {
          ...(opts.logStream || opts.env
            ? { env: { ...(opts.logStream ? { LOG_LEVEL: 'info' } : {}), ...opts.env } }
            : {}),
          deps: { ...(opts.logStream ? { logStream: opts.logStream } : {}), ...opts.deps },
        }
      : {}),
  });
  const q = async (sql: string, params: unknown[] = []) =>
    (await env.db.pool.query(sql, params)).rows as Row[];
  const owner = await env.addUser(EMAILS.owner, '站主');
  await q('UPDATE users SET is_owner = true WHERE id = $1', [owner]);
  const leaderA = await env.addUser(EMAILS.leaderA, '甲班長');
  const memberA = await env.addUser(EMAILS.memberA, '甲同學');
  const leaderB = await env.addUser(EMAILS.leaderB, '乙班長');
  const memberB = await env.addUser(EMAILS.memberB, '乙同學');
  const loner = await env.addUser(EMAILS.loner, '無班級');
  const disabled = await env.addUser(EMAILS.disabled, '已停用', { status: 'disabled' });
  const [a, b] = (await q(`INSERT INTO classes (name) VALUES ('甲班'),('乙班') RETURNING id`)).map(
    (r) => Number(r.id),
  ) as [number, number];
  await q(
    `INSERT INTO class_members (class_id, user_id, role) VALUES
       ($1,$3,'leader'),($1,$4,'member'),($2,$5,'leader'),($2,$6,'member')`,
    [a, b, leaderA, memberA, leaderB, memberB],
  );
  const sc = await q(`SELECT id FROM scriptures WHERE code = 'mini'`);
  await q(`INSERT INTO class_scriptures (class_id, scripture_id) VALUES ($1,$3),($2,$3)`, [
    a,
    b,
    sc[0]!.id,
  ]);
  return {
    env,
    q,
    ids: { owner, leaderA, memberA, leaderB, memberB, loner, disabled },
    classes: { a, b },
    login: async (email) => {
      const br = env.browser();
      const csrf = await br.testLogin(email);
      return {
        b: br,
        csrf,
        get: (url) => br.get(url),
        post: (url, form = {}, opts = {}) => {
          const token = opts.csrf === undefined ? csrf : opts.csrf;
          const body = encodeForm(token === null ? form : { ...form, _csrf: token });
          return br.req({
            method: 'POST',
            url,
            payload: body,
            headers: {
              'content-type': 'application/x-www-form-urlencoded',
              ...(opts.origin ? { origin: opts.origin } : {}),
            },
          });
        },
      };
    },
    close: () => env.close(),
  };
}
