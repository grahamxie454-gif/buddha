import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../../src/db/migrate.js';
import { MIGRATIONS_DIR } from '../../src/db/paths.js';
import { createTestDatabase, type TestDatabase } from '../helpers/db.js';

describe('遷移執行器（M1-2）', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase({ migrate: false });
  });
  afterAll(async () => {
    await db.drop();
  });

  // 遷移檔改動的測試要用副本，不能動到真正的檔案
  const copyDir = () => {
    const d = mkdtempSync(join(tmpdir(), 'mig-'));
    cpSync(MIGRATIONS_DIR, d, { recursive: true });
    return d;
  };

  it('首次執行套用 0001_init 並記錄一列版本與 checksum', async () => {
    const r = await migrate(db.pool, MIGRATIONS_DIR);
    expect(r.applied).toEqual(['0001_init']);
    const { rows } = await db.pool.query('SELECT version, checksum FROM schema_migrations');
    expect(rows).toHaveLength(1);
    expect(rows[0].version).toBe('0001_init');
    expect(rows[0].checksum).toMatch(/^[0-9a-f]{64}$/);
  });

  it('重啟（再執行一次）不重複套用', async () => {
    const r = await migrate(db.pool, MIGRATIONS_DIR);
    expect(r.applied).toEqual([]);
    const { rows } = await db.pool.query('SELECT count(*)::int AS n FROM schema_migrations');
    expect(rows[0].n).toBe(1);
  });

  it('已套用的遷移檔被改動後失敗，訊息說明 checksum 不符與檔名', async () => {
    const d = copyDir();
    const f = join(d, '0001_init.sql');
    writeFileSync(f, readFileSync(f, 'utf8') + '\n-- tampered\n');
    await expect(migrate(db.pool, d)).rejects.toThrowError(/0001_init.*checksum 不符/s);
  });

  it('checksum 不符時，同時存在的新遷移檔不會被套用', async () => {
    const d = copyDir();
    const f = join(d, '0001_init.sql');
    writeFileSync(f, readFileSync(f, 'utf8') + '\n-- tampered\n');
    writeFileSync(join(d, '0002_should_not_run.sql'), 'CREATE TABLE mig_should_not_run (id int);');
    await expect(migrate(db.pool, d)).rejects.toThrowError(/checksum 不符/);
    const { rows } = await db.pool.query("SELECT to_regclass('mig_should_not_run') AS t");
    expect(rows[0].t).toBeNull();
  });

  it('檔名不合規則、編號重複、已套用的遷移缺檔都會失敗', async () => {
    const a = copyDir();
    writeFileSync(join(a, '0002 bad name.sql'), 'SELECT 1;');
    await expect(migrate(db.pool, a)).rejects.toThrowError(/名稱不合規則/);
    const b = copyDir();
    writeFileSync(join(b, '0001_other.sql'), 'SELECT 1;');
    await expect(migrate(db.pool, b)).rejects.toThrowError(/編號重複/);
    const c = mkdtempSync(join(tmpdir(), 'mig-empty-'));
    await expect(migrate(db.pool, c)).rejects.toThrowError(/找不到對應的檔案/);
  });

  it('新的遷移檔會被套用，且套用失敗時整檔回滾、不記錄版本', async () => {
    const d = copyDir();
    writeFileSync(join(d, '0002_ok.sql'), 'CREATE TABLE mig_ok (id int);');
    expect((await migrate(db.pool, d)).applied).toEqual(['0002_ok']);

    writeFileSync(
      join(d, '0003_bad.sql'),
      'CREATE TABLE mig_half (id int); SELECT 1/0; CREATE TABLE mig_never (id int);',
    );
    await expect(migrate(db.pool, d)).rejects.toThrowError(/0003_bad/);
    const t = await db.pool.query(
      `SELECT to_regclass('mig_half') AS half, (SELECT count(*) FROM schema_migrations WHERE version='0003_bad')::int AS recorded`,
    );
    expect(t.rows[0].half).toBeNull();
    expect(t.rows[0].recorded).toBe(0);
  });

  it('同時啟動兩個程序只會套用一次（advisory lock）', async () => {
    const fresh = await createTestDatabase({ migrate: false });
    try {
      const results = await Promise.all([
        migrate(fresh.pool, MIGRATIONS_DIR),
        migrate(fresh.pool, MIGRATIONS_DIR),
      ]);
      const appliedCounts = results.map((r) => r.applied.length).sort();
      expect(appliedCounts).toEqual([0, 1]);
    } finally {
      await fresh.drop();
    }
  });
});
