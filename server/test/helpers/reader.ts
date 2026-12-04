import type { FastifyInstance } from 'fastify';
import { buildApp, type AppDeps } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { importScripture } from '../../src/importer/run.js';
import { createTestDatabase, testEnv, type TestDatabase } from './db.js';
import { REAL_DATA_DIR } from './importer.js';

export const BASE_URL = 'https://study.example.ts.net';
export const FOOTER = '本站為研討班自學用，非福智官方網站';

export interface ReaderEnv {
  db: TestDatabase;
  app: FastifyInstance;
  close: () => Promise<void>;
}

/** 起一個匯入了真實廣論資料（108 段）的測試站台。 */
export async function startReaderEnv(extra: Partial<AppDeps> = {}): Promise<ReaderEnv> {
  const db = await createTestDatabase();
  const out = await importScripture(db.pool, { dataDir: REAL_DATA_DIR, code: 'lamrim' });
  if (!out.ok) throw new Error(`匯入失敗：${out.errors.join('\n')}`);
  const app = await buildApp({
    config: loadConfig(testEnv(db.url, { BASE_URL })),
    pool: db.pool,
    ...extra,
  });
  await app.ready();
  return {
    db,
    app,
    close: async () => {
      await app.close();
      await db.drop();
    },
  };
}

/** 去掉標籤取純文字（測試用，粗略即可）。 */
export const textOf = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
