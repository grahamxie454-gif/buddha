/**
 * 本機端到端用站台：起臨時 PostgreSQL（與整合測試相同的做法）、套用遷移、匯入真實廣論資料，
 * 然後在 127.0.0.1:E2E_PORT（預設 3100）提供站台。Playwright 的 webServer 會自動啟動它。
 *   npx tsx test/e2e/serve-local.ts
 */
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { migrate } from '../../src/db/migrate.js';
import { MIGRATIONS_DIR } from '../../src/db/paths.js';
import { importScripture } from '../../src/importer/run.js';
import setup from '../helpers/globalSetup.js';
import { REAL_DATA_DIR } from '../helpers/importer.js';

const port = Number(process.env.E2E_PORT ?? 3100);

let adminUrl = process.env.TEST_DATABASE_URL ?? '';
const teardown = await setup({
  provide: (_k: string, v: string) => {
    adminUrl = v;
  },
} as never);

const name = `e2e_${randomBytes(4).toString('hex')}`;
const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
await admin.query(`CREATE DATABASE "${name}"`);
await admin.end();
const u = new URL(adminUrl);
u.pathname = `/${name}`;

const pool = new pg.Pool({ connectionString: u.toString(), max: 5 });
pool.on('error', () => {});
await migrate(pool, MIGRATIONS_DIR);
const out = await importScripture(pool, { dataDir: REAL_DATA_DIR, code: 'lamrim' });
if (!out.ok) throw new Error(out.errors.join('\n'));

const config = loadConfig({
  NODE_ENV: 'test',
  DATABASE_URL: u.toString(),
  BASE_URL: `http://127.0.0.1:${port}`,
  SESSION_SECRET: 'e'.repeat(40),
  LOG_LEVEL: 'warn',
  // 端到端測試以測試登入繞過 Google（只在非 production 才可能啟用）
  TEST_LOGIN_ENABLED: '1',
});
await pool.query(
  `INSERT INTO users (email, display_name, is_owner) VALUES ('owner@example.com','站主小明', true)`,
);
await pool.query(
  `INSERT INTO users (email, display_name) VALUES ('member@example.com','同學小華')`,
);
const app = await buildApp({ config, pool });
await app.listen({ host: '127.0.0.1', port });
console.log(`e2e 站台已啟動：http://127.0.0.1:${port}`);

let closing = false;
const stop = async () => {
  if (closing) return;
  closing = true;
  await app.close().catch(() => {});
  await pool.end().catch(() => {});
  await teardown();
  process.exit(0);
};
process.on('SIGTERM', () => void stop());
process.on('SIGINT', () => void stop());
