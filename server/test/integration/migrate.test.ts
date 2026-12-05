import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../../src/db/migrate.js';
import { getWeeklyOfClass } from '../../src/db/queries/weekly.js';
import { rangeLabel } from '../../src/services/weekly.js';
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

  it('首次執行依序套用 0001_init、0002_page_lines、0003_lecture_fixes、0004_lecture_fix_range、0005_class_invites、0006_book_admin_edited、0007_comments，各記錄一列版本與 checksum', async () => {
    const r = await migrate(db.pool, MIGRATIONS_DIR);
    expect(r.applied).toEqual([
      '0001_init',
      '0002_page_lines',
      '0003_lecture_fixes',
      '0004_lecture_fix_range',
      '0005_class_invites',
      '0006_book_admin_edited',
      '0007_comments',
    ]);
    const { rows } = await db.pool.query(
      'SELECT version, checksum FROM schema_migrations ORDER BY version',
    );
    expect(rows).toHaveLength(7);
    expect(rows[0].version).toBe('0001_init');
    expect(rows[1].version).toBe('0002_page_lines');
    expect(rows[2].version).toBe('0003_lecture_fixes');
    expect(rows[3].version).toBe('0004_lecture_fix_range');
    expect(rows[4].version).toBe('0005_class_invites');
    expect(rows[5].version).toBe('0006_book_admin_edited');
    expect(rows[6].version).toBe('0007_comments');
    expect(rows[0].checksum).toMatch(/^[0-9a-f]{64}$/);
  });

  it('重啟（再執行一次）不重複套用', async () => {
    const r = await migrate(db.pool, MIGRATIONS_DIR);
    expect(r.applied).toEqual([]);
    const { rows } = await db.pool.query('SELECT count(*)::int AS n FROM schema_migrations');
    expect(rows[0].n).toBe(7);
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
    writeFileSync(join(d, '0008_should_not_run.sql'), 'CREATE TABLE mig_should_not_run (id int);');
    await expect(migrate(db.pool, d)).rejects.toThrowError(/checksum 不符/);
    const { rows } = await db.pool.query("SELECT to_regclass('mig_should_not_run') AS t");
    expect(rows[0].t).toBeNull();
  });

  it('檔名不合規則、編號重複、已套用的遷移缺檔都會失敗', async () => {
    const a = copyDir();
    writeFileSync(join(a, '0008 bad name.sql'), 'SELECT 1;');
    await expect(migrate(db.pool, a)).rejects.toThrowError(/名稱不合規則/);
    const b = copyDir();
    writeFileSync(join(b, '0001_other.sql'), 'SELECT 1;');
    await expect(migrate(db.pool, b)).rejects.toThrowError(/編號重複/);
    const c = mkdtempSync(join(tmpdir(), 'mig-empty-'));
    await expect(migrate(db.pool, c)).rejects.toThrowError(/找不到對應的檔案/);
  });

  it('新的遷移檔會被套用，且套用失敗時整檔回滾、不記錄版本', async () => {
    const d = copyDir();
    writeFileSync(join(d, '0008_ok.sql'), 'CREATE TABLE mig_ok (id int);');
    expect((await migrate(db.pool, d)).applied).toEqual(['0008_ok']);

    writeFileSync(
      join(d, '0009_bad.sql'),
      'CREATE TABLE mig_half (id int); SELECT 1/0; CREATE TABLE mig_never (id int);',
    );
    await expect(migrate(db.pool, d)).rejects.toThrowError(/0009_bad/);
    const t = await db.pool.query(
      `SELECT to_regclass('mig_half') AS half, (SELECT count(*) FROM schema_migrations WHERE version='0009_bad')::int AS recorded`,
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
      expect(appliedCounts).toEqual([0, 7]);
    } finally {
      await fresh.drop();
    }
  });
});

describe('0002_page_lines：套用在已有舊式本週研討資料的資料庫（ADR 0045）', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase({ migrate: false });
  });
  afterAll(async () => {
    await db.drop();
  });

  it('只套用 0001 → 寫入一筆舊式（只有段）的本週研討 → 套用 0002：該列保留、start_n 為空，顯示為「整段」', async () => {
    // 只含 0001 的遷移目錄
    const only0001 = mkdtempSync(join(tmpdir(), 'mig-0001-'));
    cpSync(join(MIGRATIONS_DIR, '0001_init.sql'), join(only0001, '0001_init.sql'));
    expect((await migrate(db.pool, only0001)).applied).toEqual(['0001_init']);

    const one = async (sql: string, p: unknown[] = []) =>
      Number((await db.pool.query(sql, p)).rows[0].id);
    const sc = await one(`INSERT INTO scriptures (code, title) VALUES ('old','舊經') RETURNING id`);
    const sec = await one(
      `INSERT INTO sections (scripture_id, key, title, sort_order) VALUES ($1,'a','甲篇',1) RETURNING id`,
      [sc],
    );
    const node = await one(
      `INSERT INTO kepan_nodes (scripture_id, section_id, node_id, level, title, sort_order, is_segment)
       VALUES ($1,$2,'1.1',1,'舊的一段',1,true) RETURNING id`,
      [sc, sec],
    );
    const seg = await one(
      `INSERT INTO segments (scripture_id, seg_id, section_id, node_id, title, seq)
       VALUES ($1,'1.1',$2,$3,'舊的一段',1) RETURNING id`,
      [sc, sec, node],
    );
    const user = await one(
      `INSERT INTO users (email, display_name) VALUES ('old@example.com','舊班長') RETURNING id`,
    );
    const cls = await one(`INSERT INTO classes (name) VALUES ('舊班') RETURNING id`);
    await db.pool.query(
      `INSERT INTO weekly_study (class_id, scripture_id, segment_id, set_by) VALUES ($1,$2,$3,$4)`,
      [cls, sc, seg, user],
    );

    expect((await migrate(db.pool, MIGRATIONS_DIR)).applied).toEqual([
      '0002_page_lines',
      '0003_lecture_fixes',
      '0004_lecture_fix_range',
      '0005_class_invites',
      '0006_book_admin_edited',
      '0007_comments',
    ]);

    const { rows } = await db.pool.query(
      'SELECT segment_id, start_n, end_segment_id, end_n FROM weekly_study',
    );
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].segment_id)).toBe(seg);
    expect(rows[0].start_n).toBeNull();
    expect(rows[0].end_segment_id).toBeNull();
    expect(rows[0].end_n).toBeNull();

    const range = await getWeeklyOfClass(db.pool, cls, sc);
    expect(range).not.toBeNull();
    expect(range!.start.n).toBeNull();
    expect(rangeLabel(range!)).toBe('〈舊的一段〉整段');
    expect(range!.covered).toEqual(['1.1']);

    // N5：起點、終點的段必須屬於 weekly_study.scripture_id 那部經典（複合外鍵，由資料庫保證）
    const sc2 = await one(
      `INSERT INTO scriptures (code, title) VALUES ('other','別經') RETURNING id`,
    );
    const sec2 = await one(
      `INSERT INTO sections (scripture_id, key, title, sort_order) VALUES ($1,'a','甲篇',1) RETURNING id`,
      [sc2],
    );
    const node2 = await one(
      `INSERT INTO kepan_nodes (scripture_id, section_id, node_id, level, title, sort_order, is_segment)
       VALUES ($1,$2,'1.1',1,'別經的一段',1,true) RETURNING id`,
      [sc2, sec2],
    );
    const seg2 = await one(
      `INSERT INTO segments (scripture_id, seg_id, section_id, node_id, title, seq)
       VALUES ($1,'1.1',$2,$3,'別經的一段',1) RETURNING id`,
      [sc2, sec2, node2],
    );
    await expect(
      db.pool.query(
        `UPDATE weekly_study SET start_n = 1, end_segment_id = $1, end_n = 1 WHERE class_id = $2`,
        [seg2, cls],
      ),
    ).rejects.toThrowError(/weekly_end_same_scripture/);
    await expect(
      db.pool.query(`UPDATE weekly_study SET segment_id = $1 WHERE class_id = $2`, [seg2, cls]),
    ).rejects.toThrowError(/weekly_start_same_scripture/);
    // 同一部經典內的終點仍可
    await db.pool.query(
      `UPDATE weekly_study SET start_n = 1, end_segment_id = $1, end_n = 2 WHERE class_id = $2`,
      [seg, cls],
    );
  });
});
