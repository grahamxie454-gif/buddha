import type pg from 'pg';
import type { Visibility } from '../../services/comments.js';

type Db = Pick<pg.Pool, 'query'>;

/** 判斷「看得到、管得了」所需的檢視者資料。 */
export interface CommentViewer {
  id: number;
  isOwner: boolean;
  /** 所屬、未封存班級的 id */
  classIds: number[];
}

export interface CommentRow {
  id: number;
  segmentId: number;
  /** 原文句序號；null＝整段（不綁句） */
  n: number | null;
  excerpt: string;
  parentId: number | null;
  userId: number;
  authorName: string;
  visibility: Visibility;
  classId: number | null;
  className: string | null;
  body: string;
  deleted: boolean;
  hidden: boolean;
  hiddenReason: string | null;
  hiddenByName: string | null;
  createdAt: Date;
  updatedAt: Date;
  /** 此檢視者能否隱藏／取消隱藏 */
  canManage: boolean;
}

interface Raw {
  id: string;
  segment_id: string;
  n: number | null;
  excerpt: string;
  parent_id: string | null;
  user_id: string;
  author: string;
  visibility: Visibility;
  class_id: string | null;
  class_name: string | null;
  body: string;
  deleted_at: Date | null;
  hidden_at: Date | null;
  hidden_reason: string | null;
  hidden_by_name: string | null;
  created_at: Date;
  updated_at: Date;
  can_manage: boolean;
}

/**
 * 看得到：自己的；完全公開的（所有登入者）；同班級且是自己所屬班級的；站主看得到所有非私人的。
 * 管得了：站主（非私人）；班長——作者同為其班成員，且留言是完全公開，或是發在他那一班的同班級留言。
 * 參數：$1 檢視者 id、$2 是否站主、$3 檢視者所屬班級 id 陣列。
 */
const VISIBLE = `(c.user_id = $1 OR ($2::boolean AND c.visibility <> 'private') OR c.visibility = 'public'
   OR (c.visibility = 'class' AND c.class_id = ANY($3::bigint[])))`;
const MANAGE = `(c.visibility <> 'private' AND ($2::boolean OR EXISTS (
   SELECT 1 FROM class_members lm
     JOIN classes lc ON lc.id = lm.class_id AND lc.archived_at IS NULL
     JOIN class_members am ON am.class_id = lm.class_id AND am.user_id = c.user_id
    WHERE lm.user_id = $1 AND lm.role = 'leader'
      AND (c.visibility = 'public' OR c.class_id = lm.class_id))))`;

const SELECT = `SELECT c.id, c.segment_id, c.n, c.excerpt, c.parent_id, c.user_id, u.display_name AS author,
    c.visibility, c.class_id, cl.name AS class_name, c.body, c.deleted_at, c.hidden_at, c.hidden_reason,
    hb.display_name AS hidden_by_name, c.created_at, c.updated_at, ${MANAGE} AS can_manage
  FROM comments c JOIN users u ON u.id = c.user_id
  LEFT JOIN classes cl ON cl.id = c.class_id
  LEFT JOIN users hb ON hb.id = c.hidden_by`;

const map = (r: Raw): CommentRow => ({
  id: Number(r.id),
  segmentId: Number(r.segment_id),
  n: r.n,
  excerpt: r.excerpt,
  parentId: r.parent_id === null ? null : Number(r.parent_id),
  userId: Number(r.user_id),
  authorName: r.author,
  visibility: r.visibility,
  classId: r.class_id === null ? null : Number(r.class_id),
  className: r.class_name,
  body: r.body,
  deleted: r.deleted_at !== null,
  hidden: r.hidden_at !== null,
  hiddenReason: r.hidden_reason,
  hiddenByName: r.hidden_by_name,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  canManage: r.can_manage,
});

const args = (v: CommentViewer) => [v.id, v.isOwner, v.classIds];

/** 某段檢視者看得到的所有留言（含回覆），依句序、時間。 */
export async function listVisibleComments(
  db: Db,
  v: CommentViewer,
  segmentId: number,
): Promise<CommentRow[]> {
  const { rows } = await db.query<Raw>(
    `${SELECT} WHERE c.segment_id = $4 AND ${VISIBLE} ORDER BY c.n NULLS FIRST, c.created_at, c.id`,
    [...args(v), segmentId],
  );
  return rows.map(map);
}

/** 以 id 取得檢視者看得到的留言；看不到就是 null。 */
export async function getVisibleComment(
  db: Db,
  v: CommentViewer,
  id: number,
): Promise<CommentRow | null> {
  const { rows } = await db.query<Raw>(`${SELECT} WHERE c.id = $4 AND ${VISIBLE}`, [
    ...args(v),
    id,
  ]);
  return rows[0] ? map(rows[0]) : null;
}

/** 檢視者管得了的留言（後台列表）：最新在前，可只看已隱藏的。 */
export async function listManageableComments(
  db: Db,
  v: CommentViewer,
  opts: { hiddenOnly: boolean; limit: number },
): Promise<Array<CommentRow & { scriptureCode: string; segId: string; segTitle: string }>> {
  const { rows } = await db.query<Raw & { scode: string; seg_id: string; seg_title: string }>(
    `SELECT x.*, s.code AS scode, g.seg_id, g.title AS seg_title FROM (${SELECT}
       WHERE ${VISIBLE} AND ${MANAGE} AND ($4::boolean = false OR c.hidden_at IS NOT NULL)) x
     JOIN segments g ON g.id = x.segment_id JOIN scriptures s ON s.id = g.scripture_id
     ORDER BY x.created_at DESC, x.id DESC LIMIT $5`,
    [...args(v), opts.hiddenOnly, opts.limit],
  );
  return rows.map((r) => ({
    ...map(r),
    scriptureCode: r.scode,
    segId: r.seg_id,
    segTitle: r.seg_title,
  }));
}

export async function countVisibleComments(
  db: Db,
  v: CommentViewer,
  segmentId: number,
): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM comments c WHERE c.segment_id = $4 AND c.deleted_at IS NULL AND ${VISIBLE}`,
    [...args(v), segmentId],
  );
  return Number(rows[0]!.n);
}

/** 「我的留言」頁的一列：自己的留言（含回覆；已刪除的不列），依經典、閱讀順序、句序、時間。 */
export interface OwnCommentRow {
  id: number;
  scriptureCode: string;
  segmentId: number;
  n: number | null;
  excerpt: string;
  body: string;
  visibility: Visibility;
  className: string | null;
  isReply: boolean;
  hidden: boolean;
  createdAt: Date;
}

export async function listOwnComments(db: Db, userId: number): Promise<OwnCommentRow[]> {
  const { rows } = await db.query<{
    id: string;
    code: string;
    segment_id: string;
    n: number | null;
    excerpt: string;
    body: string;
    visibility: Visibility;
    class_name: string | null;
    parent_id: string | null;
    hidden_at: Date | null;
    created_at: Date;
  }>(
    `SELECT c.id, s.code, c.segment_id, c.n, c.excerpt, left(c.body, 1000) AS body, c.visibility,
            cl.name AS class_name, c.parent_id, c.hidden_at, c.created_at
       FROM comments c
       JOIN scriptures s ON s.id = c.scripture_id
       JOIN segments g ON g.id = c.segment_id
       LEFT JOIN classes cl ON cl.id = c.class_id
      WHERE c.user_id = $1 AND c.deleted_at IS NULL
      ORDER BY s.sort_order, s.id, g.seq, c.n NULLS FIRST, c.created_at, c.id`,
    [userId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    scriptureCode: r.code,
    segmentId: Number(r.segment_id),
    n: r.n,
    excerpt: r.excerpt,
    body: r.body,
    visibility: r.visibility,
    className: r.class_name,
    isReply: r.parent_id !== null,
    hidden: r.hidden_at !== null,
    createdAt: r.created_at,
  }));
}
