import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type pg from 'pg';

export class MigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationError';
  }
}

export interface MigrateResult {
  applied: string[];
}

// 固定的 advisory lock 鍵，避免多個 app 同時遷移
const LOCK_KEY = 7_203_001;
const FILE_RE = /^(\d{4}_[A-Za-z0-9_-]+)\.sql$/;

/**
 * 依檔名順序套用 `NNNN_name.sql`：
 * - 持 pg_advisory_lock；每檔一個交易，成功才記錄版本與 sha256 checksum。
 * - 已套用的檔案若內容被改動（checksum 不符）即失敗，不做任何變更。
 * - 不做自動回滾。
 */
export async function migrate(pool: pg.Pool, dir: string): Promise<MigrateResult> {
  const all = await readdir(dir);
  const bad = all.filter((f) => f.endsWith('.sql') && !FILE_RE.test(f));
  if (bad.length > 0) {
    throw new MigrationError(`遷移檔名稱不合規則（需為 NNNN_name.sql）：${bad.join('、')}`);
  }
  const files = all.filter((f) => FILE_RE.test(f)).sort();
  const prefixes = files.map((f) => f.slice(0, 4));
  const dup = prefixes.find((x, i) => prefixes.indexOf(x) !== i);
  if (dup) throw new MigrationError(`遷移檔編號重複：${dup}`);
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version    text PRIMARY KEY,
      checksum   text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const done = new Map<string, string>(
      (
        await client.query<{ version: string; checksum: string }>(
          'SELECT version, checksum FROM schema_migrations',
        )
      ).rows.map((r) => [r.version, r.checksum]),
    );

    const loaded: { version: string; sql: string; checksum: string }[] = [];
    for (const f of files) {
      const version = FILE_RE.exec(f)![1]!;
      const sql = await readFile(join(dir, f), 'utf8');
      loaded.push({ version, sql, checksum: createHash('sha256').update(sql).digest('hex') });
    }

    const present = new Set(loaded.map((m) => m.version));
    for (const v of done.keys()) {
      if (!present.has(v)) {
        throw new MigrationError(`已套用的遷移 ${v} 找不到對應的檔案（不可刪除已套用的遷移檔）。`);
      }
    }

    // 先全部驗證 checksum，再套用新的，避免套到一半才發現
    for (const m of loaded) {
      const prev = done.get(m.version);
      if (prev !== undefined && prev !== m.checksum) {
        throw new MigrationError(
          `遷移檔 ${m.version}.sql 已套用過但內容被改動（checksum 不符）。已套用的遷移檔不可修改，請改以新的遷移檔變更。`,
        );
      }
    }

    for (const m of loaded) {
      if (done.has(m.version)) continue;
      try {
        await client.query('BEGIN');
        await client.query(m.sql);
        await client.query('INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)', [
          m.version,
          m.checksum,
        ]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw new MigrationError(
          `套用遷移 ${m.version} 失敗：${err instanceof Error ? err.message : String(err)}`,
        );
      }
      applied.push(m.version);
    }
    return { applied };
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    client.release();
  }
}
