import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';

export const REPO_ROOT = join(import.meta.dirname, '..', '..', '..');
/** 迷你經典：test/fixtures/scripture/mini/ */
export const FIXTURE_DIR = join(import.meta.dirname, '..', 'fixtures', 'scripture');
/** 真實資料：repo 的 data/（內有 lamrim/） */
export const REAL_DATA_DIR = join(REPO_ROOT, 'data');

/** 複製來源資料到暫存目錄，讓測試可以任意修改。回傳 dataDir 與清理函式。 */
export function copyScripture(srcDataDir: string, code: string) {
  const dir = mkdtempSync(join(tmpdir(), 'buddha-import-'));
  cpSync(join(srcDataDir, code), join(dir, code), { recursive: true });
  return {
    dataDir: dir,
    path: (...p: string[]) => join(dir, code, ...p),
    readJson: (...p: string[]) => JSON.parse(readFileSync(join(dir, code, ...p), 'utf8')),
    writeJson: (p: string, v: unknown) => writeFileSync(join(dir, code, p), JSON.stringify(v)),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

export const BOOK_TABLES = [
  'scriptures',
  'sections',
  'kepan_nodes',
  'segments',
  'layers',
  'segment_layer_content',
] as const;

/** 各書本資料表的 (id) 清單，用來證明冪等：列數與主鍵都不變。 */
export async function idSnapshot(pool: pg.Pool): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const t of BOOK_TABLES) {
    const { rows } = await pool.query<{ id: string }>(`SELECT id FROM ${t} ORDER BY id`);
    out[t] = rows.map((r) => r.id);
  }
  return out;
}

export async function count(pool: pg.Pool, table: string): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`);
  return Number(rows[0]!.n);
}

/** 整個書本資料的內容快照（含內容欄位），用來證明失敗時資料庫完全沒變。 */
export async function contentFingerprint(pool: pg.Pool): Promise<string> {
  const parts: unknown[] = [];
  for (const t of [...BOOK_TABLES, 'audit_log']) {
    const { rows } = await pool.query(`SELECT * FROM ${t} ORDER BY id`);
    parts.push(rows);
  }
  return JSON.stringify(parts);
}
