import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../helpers/db.js';

// 架構 §4 階段一的全部資料表（schema_migrations 由執行器建立）
const PHASE1_TABLES = [
  'scriptures',
  'sections',
  'kepan_nodes',
  'segments',
  'layers',
  'segment_layer_content',
  'users',
  'classes',
  'class_members',
  'class_scriptures',
  'class_layers',
  'weekly_study',
  'notes',
  'reading_progress',
  'sessions',
  'audit_log',
  'schema_migrations',
];

describe('0001_init 資料表結構（M1-4）', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(async () => {
    await db.drop();
  });

  const q = (sql: string, params: unknown[] = []) => db.pool.query(sql, params);

  it('階段一的每個資料表都存在', async () => {
    const { rows } = await q(
      `SELECT table_name FROM information_schema.tables WHERE table_schema='public'`,
    );
    const names = rows.map((r) => r.table_name);
    for (const t of PHASE1_TABLES) expect(names, t).toContain(t);
  });

  it('階段二的資料表尚未建立', async () => {
    const { rows } = await q(
      `SELECT table_name FROM information_schema.tables WHERE table_schema='public'`,
    );
    const names = rows.map((r) => r.table_name);
    for (const t of ['sentences', 'sentence_links', 'sentence_reports', 'threads', 'replies']) {
      expect(names).not.toContain(t);
    }
  });

  it('citext 擴充存在，users.email 不分大小寫唯一', async () => {
    await q(`INSERT INTO users (email, display_name) VALUES ('A@Example.com','甲')`);
    await expect(
      q(`INSERT INTO users (email, display_name) VALUES ('a@example.COM','乙')`),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('第二位站主被拒（one_owner）', async () => {
    await q(`INSERT INTO users (email, display_name, is_owner) VALUES ('o1@x.org','站主',true)`);
    await expect(
      q(`INSERT INTO users (email, display_name, is_owner) VALUES ('o2@x.org','站主二',true)`),
    ).rejects.toMatchObject({ code: '23505', constraint: 'one_owner' });
    // 非站主不受影響
    await q(`INSERT INTO users (email, display_name) VALUES ('n1@x.org','n1'),('n2@x.org','n2')`);
  });

  async function seedSegment(segId: string, seq: number) {
    const sc = await q(
      `INSERT INTO scriptures (code, title) VALUES ('lamrim','廣論') ON CONFLICT (code) DO UPDATE SET title=EXCLUDED.title RETURNING id`,
    );
    const scriptureId = sc.rows[0].id;
    const sec = await q(
      `INSERT INTO sections (scripture_id, key, title, sort_order) VALUES ($1,'daoqian','道前基礎',1)
       ON CONFLICT (scripture_id, key) DO UPDATE SET title=EXCLUDED.title RETURNING id`,
      [scriptureId],
    );
    const node = await q(
      `INSERT INTO kepan_nodes (scripture_id, section_id, node_id, level, title, sort_order, is_segment)
       VALUES ($1,$2,$3,1,'節點',$4,true) RETURNING id`,
      [scriptureId, sec.rows[0].id, `n-${segId}-${seq}`, seq],
    );
    return q(
      `INSERT INTO segments (scripture_id, seg_id, section_id, node_id, title, seq)
       VALUES ($1,$2,$3,$4,'段',$5) RETURNING id`,
      [scriptureId, segId, sec.rows[0].id, node.rows[0].id, seq],
    );
  }

  it('同一經典內重複 seg_id 被拒（UNIQUE (scripture_id, seg_id)）', async () => {
    await seedSegment('Z1', 1);
    await expect(seedSegment('Z1', 2)).rejects.toMatchObject({ code: '23505' });
  });

  it('同一經典內重複 seq 被拒（UNIQUE (scripture_id, seq)）', async () => {
    await seedSegment('Z2', 10);
    await expect(seedSegment('Z3', 10)).rejects.toMatchObject({ code: '23505' });
  });

  describe('notes', () => {
    let userId: string, scriptureId: string, segmentId: string;
    beforeAll(async () => {
      userId = (await q(`SELECT id FROM users WHERE email='n1@x.org'`)).rows[0].id;
      const s = await q(`SELECT id, scripture_id FROM segments WHERE seg_id='Z1'`);
      segmentId = s.rows[0].id;
      scriptureId = s.rows[0].scripture_id;
    });
    const insert = (visibility: string | null, body = '內容') =>
      q(
        `INSERT INTO notes (user_id, scripture_id, segment_id, body${visibility ? ', visibility' : ''})
         VALUES ($1,$2,$3,$4${visibility ? ',$5' : ''})`,
        visibility
          ? [userId, scriptureId, segmentId, body, visibility]
          : [userId, scriptureId, segmentId, body],
      );

    it('visibility 預設 private；private/class/public 可寫入', async () => {
      await insert(null);
      const { rows } = await q(`SELECT visibility FROM notes ORDER BY id DESC LIMIT 1`);
      expect(rows[0].visibility).toBe('private');
      await insert('class');
      await insert('public');
    });

    it('visibility 非法值被拒', async () => {
      await expect(insert('secret')).rejects.toMatchObject({ code: '23514' });
    });

    it('body 為空或超過 20000 字被拒', async () => {
      await expect(insert('private', '')).rejects.toMatchObject({ code: '23514' });
      await expect(insert('private', 'a'.repeat(20001))).rejects.toMatchObject({ code: '23514' });
      await insert('private', 'a'.repeat(20000));
    });

    it('hidden_at 與 hidden_by 必須同時有或同時無', async () => {
      await expect(
        q(
          `INSERT INTO notes (user_id, scripture_id, segment_id, body, hidden_at) VALUES ($1,$2,$3,'x',now())`,
          [userId, scriptureId, segmentId],
        ),
      ).rejects.toMatchObject({ code: '23514' });
    });

    it('舊筆記表的外鍵是 CASCADE（0008 起它只是備份，不再擋住刪段；留言才是 RESTRICT）', async () => {
      const fks = await q(
        `SELECT conrelid::regclass::text AS tbl, confrelid::regclass::text AS ref, confdeltype
           FROM pg_constraint
          WHERE conrelid IN ('notes'::regclass, 'comments'::regclass) AND contype = 'f'
            AND confrelid IN ('segments'::regclass, 'scriptures'::regclass)`,
      );
      const get = (tbl: string, ref: string) =>
        fks.rows.find((r) => r.tbl === tbl && r.ref === ref)?.confdeltype;
      expect(get('notes', 'segments')).toBe('c');
      expect(get('notes', 'scriptures')).toBe('c');
      expect(get('comments', 'segments')).toBe('r');
      expect(get('comments', 'scriptures')).toBe('r');
    });
  });

  it('其他列舉的 CHECK：layers.kind、class_members.role、users.status', async () => {
    const sc = (await q(`SELECT id FROM scriptures WHERE code='lamrim'`)).rows[0].id;
    await expect(
      q(
        `INSERT INTO layers (scripture_id, code, kind, label, sort_order) VALUES ($1,'x','bad','x',1)`,
        [sc],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      q(`INSERT INTO users (email, display_name, status) VALUES ('s@x.org','s','weird')`),
    ).rejects.toMatchObject({ code: '23514' });
    const cls = (await q(`INSERT INTO classes (name) VALUES ('甲班') RETURNING id`)).rows[0].id;
    const uid = (await q(`SELECT id FROM users WHERE email='n2@x.org'`)).rows[0].id;
    await expect(
      q(`INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$2,'boss')`, [cls, uid]),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('scriptures.code 格式檢查', async () => {
    await expect(
      q(`INSERT INTO scriptures (code, title) VALUES ('Bad Code','x')`),
    ).rejects.toMatchObject({
      code: '23514',
    });
  });
});
