import type pg from 'pg';

type Db = Pick<pg.Pool, 'query'>;

/** 筆記（只含給本人看的欄位）。 */
export interface NoteRow {
  id: number;
  scriptureId: number;
  segmentId: number;
  /** 網址用的經典代號與段編號 */
  scriptureCode: string;
  segId: string;
  body: string;
  visibility: 'private' | 'class' | 'public';
  createdAt: Date;
  updatedAt: Date;
}

interface RawNote {
  id: string;
  scripture_id: string;
  segment_id: string;
  code: string;
  seg_id: string;
  body: string;
  visibility: 'private' | 'class' | 'public';
  created_at: Date;
  updated_at: Date;
}

/** 欄位（n＝notes）加上經典代號與段編號，輸出 JSON 時要用 */
const COLS = `n.id, n.scripture_id, n.segment_id, n.body, n.visibility, n.created_at, n.updated_at,
  (SELECT code FROM scriptures WHERE id = n.scripture_id) AS code,
  (SELECT seg_id FROM segments WHERE id = n.segment_id) AS seg_id`;

const toNote = (r: RawNote): NoteRow => ({
  id: Number(r.id),
  scriptureId: Number(r.scripture_id),
  segmentId: Number(r.segment_id),
  scriptureCode: r.code,
  segId: r.seg_id,
  body: r.body,
  visibility: r.visibility,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** 本人在某段的筆記，最新的在前。 */
export async function listNotesOfSegment(
  db: Db,
  userId: number,
  segmentId: number,
): Promise<NoteRow[]> {
  const { rows } = await db.query<RawNote>(
    `SELECT ${COLS} FROM notes n WHERE n.user_id = $1 AND n.segment_id = $2
      ORDER BY n.created_at DESC, n.id DESC`,
    [userId, segmentId],
  );
  return rows.map(toNote);
}

/** 以 id 取得本人的筆記；不是本人的一律當作不存在。 */
export async function getOwnNote(db: Db, userId: number, id: number): Promise<NoteRow | null> {
  const { rows } = await db.query<RawNote>(
    `SELECT ${COLS} FROM notes n WHERE n.id = $1 AND n.user_id = $2`,
    [id, userId],
  );
  return rows[0] ? toNote(rows[0]) : null;
}

export async function insertNote(
  db: Db,
  n: { userId: number; scriptureId: number; segmentId: number; body: string },
): Promise<NoteRow> {
  const { rows } = await db.query<RawNote>(
    `WITH n AS (
       INSERT INTO notes (user_id, scripture_id, segment_id, body, visibility)
       VALUES ($1, $2, $3, $4, 'private') RETURNING *
     ) SELECT ${COLS} FROM n`,
    [n.userId, n.scriptureId, n.segmentId, n.body],
  );
  return toNote(rows[0]!);
}

export async function updateOwnNote(
  db: Db,
  userId: number,
  id: number,
  body: string,
): Promise<NoteRow | null> {
  const { rows } = await db.query<RawNote>(
    `WITH n AS (
       UPDATE notes SET body = $3, updated_at = now() WHERE id = $1 AND user_id = $2 RETURNING *
     ) SELECT ${COLS} FROM n`,
    [id, userId, body],
  );
  return rows[0] ? toNote(rows[0]) : null;
}

export async function deleteOwnNote(db: Db, userId: number, id: number): Promise<boolean> {
  const { rowCount } = await db.query(`DELETE FROM notes WHERE id = $1 AND user_id = $2`, [
    id,
    userId,
  ]);
  return (rowCount ?? 0) > 0;
}

/** /me/notes 的一列：筆記加上所在經典與段，依經典、閱讀順序、寫作時間排序。 */
export interface MyNoteRow {
  id: number;
  body: string;
  createdAt: Date;
  updatedAt: Date;
  scriptureCode: string;
  segmentId: number;
}

export async function listAllNotesOf(db: Db, userId: number): Promise<MyNoteRow[]> {
  const { rows } = await db.query<{
    id: string;
    body: string;
    created_at: Date;
    updated_at: Date;
    code: string;
    segment_id: string;
  }>(
    `SELECT n.id, left(n.body, 1000) AS body, n.created_at, n.updated_at, s.code, n.segment_id
       FROM notes n
       JOIN scriptures s ON s.id = n.scripture_id
       JOIN segments g ON g.id = n.segment_id
      WHERE n.user_id = $1
      ORDER BY s.sort_order, s.id, g.seq, n.created_at, n.id`,
    [userId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    body: r.body,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    scriptureCode: r.code,
    segmentId: Number(r.segment_id),
  }));
}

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
