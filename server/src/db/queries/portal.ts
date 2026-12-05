import type pg from 'pg';
import type { ScriptureCard } from './books.js';

type Db = Pick<pg.Pool, 'query'>;

export interface PortalClass {
  id: number;
  name: string;
  role: 'member' | 'leader';
}

/** 使用者所屬、未封存的班級。 */
export async function listClassesOf(db: Db, userId: number): Promise<PortalClass[]> {
  const { rows } = await db.query<{ id: string; name: string; role: 'member' | 'leader' }>(
    `SELECT c.id, c.name, m.role
       FROM class_members m JOIN classes c ON c.id = m.class_id
      WHERE m.user_id = $1 AND c.archived_at IS NULL
      ORDER BY m.added_at, c.id`,
    [userId],
  );
  return rows.map((r) => ({ id: Number(r.id), name: r.name, role: r.role }));
}

/** 該班研讀的經典卡片。 */
export async function listClassScriptures(db: Db, classId: number): Promise<ScriptureCard[]> {
  const { rows } = await db.query<{
    id: string;
    code: string;
    title: string;
    short_title: string | null;
    sections: string[] | null;
    segments: string;
  }>(
    `SELECT s.id, s.code, s.title, s.short_title,
            (SELECT array_agg(x.title ORDER BY x.sort_order) FROM sections x WHERE x.scripture_id = s.id) AS sections,
            (SELECT count(*) FROM segments g WHERE g.scripture_id = s.id) AS segments
       FROM class_scriptures cs JOIN scriptures s ON s.id = cs.scripture_id
      WHERE cs.class_id = $1
      ORDER BY s.sort_order, s.id`,
    [classId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    code: r.code,
    title: r.title,
    shortTitle: r.short_title,
    sectionTitles: r.sections ?? [],
    segmentCount: Number(r.segments),
  }));
}

/** 使用者所屬、未封存班級研讀的經典 id（讀取非公開經典的依據；架構 §5.2）。 */
export async function listClassScriptureIdsOf(db: Db, userId: number): Promise<number[]> {
  const { rows } = await db.query<{ scripture_id: string }>(
    `SELECT DISTINCT cs.scripture_id
       FROM class_members m
       JOIN classes c ON c.id = m.class_id AND c.archived_at IS NULL
       JOIN class_scriptures cs ON cs.class_id = m.class_id
      WHERE m.user_id = $1`,
    [userId],
  );
  return rows.map((r) => Number(r.scripture_id));
}

/**
 * 該班在某經典勾選的層 id。空陣列＝沒有任何勾選，應採公開預設（ADR 0035）。
 * 只有「原文」被勾選時回傳含原文的一列，右欄就不會有任何對照層。
 */
export async function listClassLayerIds(
  db: Db,
  classId: number,
  scriptureId: number,
): Promise<number[]> {
  const { rows } = await db.query<{ layer_id: string }>(
    `SELECT cl.layer_id FROM class_layers cl JOIN layers l ON l.id = cl.layer_id
      WHERE cl.class_id = $1 AND l.scripture_id = $2`,
    [classId, scriptureId],
  );
  return rows.map((r) => Number(r.layer_id));
}
