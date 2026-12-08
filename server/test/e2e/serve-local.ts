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
// 純文字、沒有音檔或時間標記，也沒有原文自動對應的講記；只存在於臨時測試資料庫。
await pool.query(`INSERT INTO segment_layer_content
  (segment_id,layer_id,ord,title,audio_url,html,plain_text,source,meta,content_hash)
  SELECT g.id,l.id,0,'測試純文字講記',NULL,'<p>沒有時間標記的純文字解說。</p>',
    '沒有時間標記的純文字解說。','{}','{"blocks":[[0,null,1,0]]}','e2e-text-only'
  FROM segments g JOIN scriptures s ON s.id=g.scripture_id
  JOIN layers l ON l.scripture_id=s.id AND l.code='jiangji'
  WHERE s.code='lamrim' AND g.seg_id='F2'`);

const config = loadConfig({
  NODE_ENV: 'test',
  DATABASE_URL: u.toString(),
  DATA_DIR: REAL_DATA_DIR,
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
// 頁行與本週研討範圍的端到端測試（pageline.spec.ts）用：一個班（研讀廣論）、一位班長、一位成員
await pool.query(
  `INSERT INTO users (email, display_name) VALUES ('pl-leader@example.com','頁行班長'),('pl-member@example.com','頁行同學')`,
);
await pool.query(`INSERT INTO classes (name) VALUES ('頁行班')`);
await pool.query(
  `INSERT INTO class_members (class_id, user_id, role)
   SELECT c.id, u.id, CASE WHEN u.email = 'pl-leader@example.com' THEN 'leader' ELSE 'member' END
     FROM classes c, users u WHERE c.name = '頁行班' AND u.email LIKE 'pl-%@example.com'`,
);
await pool.query(
  `INSERT INTO class_scriptures (class_id, scripture_id)
   SELECT c.id, s.id FROM classes c, scriptures s WHERE c.name = '頁行班' AND s.code = 'lamrim'`,
);
// 端到端測試會大量使用測試登入；速率限制本身由整合測試驗證
const app = await buildApp({ config, pool, authRateLimit: { max: 100_000, timeWindowMs: 60_000 } });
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
