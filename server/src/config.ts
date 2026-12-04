import { z } from 'zod';

/** 環境變數設定錯誤；訊息指出是哪個變數。 */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

// 空字串視同未設定（docker compose 常把未填的變數傳成空字串）
const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const opt = <T extends z.ZodType>(schema: T) => z.preprocess(emptyToUndefined, schema.optional());
const req = <T extends z.ZodType>(schema: T) => z.preprocess(emptyToUndefined, schema);

const flag = z.enum(['0', '1']).transform((v) => v === '1');

const schema = z.object({
  NODE_ENV: z.preprocess(
    emptyToUndefined,
    z.enum(['production', 'development', 'test']).default('development'),
  ),
  HOST: z.preprocess(emptyToUndefined, z.string().default('127.0.0.1')),
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).default(3000)),
  BASE_URL: req(z.url({ error: '必須是完整網址，例如 https://example.ts.net' })),
  LOG_LEVEL: z.preprocess(
    emptyToUndefined,
    z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  ),
  // false＝不信任代理；整數＝信任最後幾層代理（Funnel 後用 1）；'true' 視為 1；
  // 也可寫逗號分隔的 IP／CIDR 名單。不接受「全部信任」，避免 X-Forwarded-For 被偽造。
  TRUST_PROXY: z
    .preprocess(emptyToUndefined, z.string().default('false'))
    .transform((v, ctx): boolean | number | string[] => {
      const t = v.trim().toLowerCase();
      if (t === 'false' || t === '0') return false;
      if (t === 'true') return 1;
      if (/^\d+$/.test(t)) return Number(t);
      const list = t.split(',').map((x) => x.trim());
      if (list.every((x) => /^[0-9a-f:.]+(\/\d{1,3})?$/.test(x))) return list;
      ctx.addIssue({ code: 'custom', message: '必須是 false、層數（如 1）或 IP/CIDR 名單' });
      return z.NEVER;
    }),

  DATABASE_URL: req(
    z
      .string({ error: '必須設定' })
      .regex(/^postgres(ql)?:\/\//, '必須是 postgres:// 開頭的連線字串'),
  ),

  GOOGLE_CLIENT_ID: opt(z.string()),
  GOOGLE_CLIENT_SECRET: opt(z.string()),
  OWNER_EMAIL: opt(z.email()),
  SESSION_SECRET: req(z.string({ error: '必須設定' }).min(32, '至少 32 個字元')),
  SESSION_TTL_DAYS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).default(30)),

  TEST_LOGIN_ENABLED: z.preprocess(emptyToUndefined, flag.default(false)),

  DATA_DIR: z.preprocess(emptyToUndefined, z.string().default('/data')),
});

export type Config = z.infer<typeof schema>;

/**
 * 解析並驗證環境變數。任何錯誤都拋出 ConfigError，訊息逐行列出「變數名稱：原因」，
 * 不含變數的值（避免祕密外洩到日誌）。
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  const problems: string[] = [];

  if (!parsed.success) {
    const isBlank = (name: string) => (env[name] ?? '').trim() === '';
    for (const issue of parsed.error.issues) {
      const name = issue.path.join('.') || '(環境變數)';
      problems.push(`${name}：${isBlank(name) ? '必須設定' : issue.message}`);
    }
    throw new ConfigError(`環境變數設定錯誤：\n  - ${problems.join('\n  - ')}`);
  }

  const c = parsed.data;
  if (c.NODE_ENV === 'production') {
    if (!c.BASE_URL.startsWith('https://')) {
      problems.push('BASE_URL：production 環境必須是 https 網址');
    }
    if (c.TEST_LOGIN_ENABLED) {
      problems.push('TEST_LOGIN_ENABLED：production 環境禁止啟用測試登入');
    }
  }
  if (c.TEST_LOGIN_ENABLED && !env.NODE_ENV) {
    problems.push(
      'TEST_LOGIN_ENABLED：必須明確設定 NODE_ENV（development 或 test）才能啟用測試登入',
    );
  }
  if (problems.length > 0) {
    throw new ConfigError(`環境變數設定錯誤：\n  - ${problems.join('\n  - ')}`);
  }

  return { ...c, BASE_URL: c.BASE_URL.replace(/\/+$/, '') };
}

export type ImportConfig = Pick<Config, 'DATABASE_URL' | 'DATA_DIR'>;

/** 匯入等命令列工具只需要資料庫與資料目錄，不要求登入相關設定。 */
export function loadImportConfig(
  env: Record<string, string | undefined> = process.env,
): ImportConfig {
  const parsed = schema.pick({ DATABASE_URL: true, DATA_DIR: true }).safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((issue) => {
      const name = issue.path.join('.');
      return `${name}：${(env[name] ?? '').trim() === '' ? '必須設定' : issue.message}`;
    });
    throw new ConfigError(`環境變數設定錯誤：\n  - ${lines.join('\n  - ')}`);
  }
  return parsed.data;
}
