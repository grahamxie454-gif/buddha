import type pg from 'pg';

type Db = Pick<pg.Pool, 'query'>;

export interface ProgressRow {
  scriptureId: number;
  segmentId: number;
  updatedAt: Date;
}

/** 記錄繼續閱讀的位置；每人每經典一列。 */
export async function upsertProgress(
  db: Db,
  userId: number,
  scriptureId: number,
  segmentId: number,
): Promise<ProgressRow> {
  const { rows } = await db.query<{ updated_at: Date }>(
    `INSERT INTO reading_progress (user_id, scripture_id, segment_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, scripture_id)
     DO UPDATE SET segment_id = EXCLUDED.segment_id, updated_at = now()
     RETURNING updated_at`,
    [userId, scriptureId, segmentId],
  );
  return { scriptureId, segmentId, updatedAt: rows[0]!.updated_at };
}

/** 本人在各經典的繼續閱讀位置（含網址用的代號與段標題）。 */
export interface ProgressDetail {
  scriptureCode: string;
  segId: string;
  title: string;
}

export async function listProgressOf(db: Db, userId: number): Promise<ProgressDetail[]> {
  const { rows } = await db.query<{ code: string; seg_id: string; title: string }>(
    `SELECT s.code, g.seg_id, g.title
       FROM reading_progress p
       JOIN scriptures s ON s.id = p.scripture_id
       JOIN segments g ON g.id = p.segment_id
      WHERE p.user_id = $1`,
    [userId],
  );
  return rows.map((r) => ({ scriptureCode: r.code, segId: r.seg_id, title: r.title }));
}
