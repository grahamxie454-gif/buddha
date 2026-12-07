import type pg from 'pg';
import { getVisibleComment, type CommentViewer } from '../db/queries/comments.js';
import { withTx } from '../db/tx.js';
import { writeAudit } from './audit.js';
import { checkHideReason, type Visibility } from './comments.js';

/** 留言的寫入操作（ADR 0053）。失敗以 { ok:false, status, error } 回傳，不丟例外。 */

type Pool = Pick<pg.Pool, 'query' | 'connect'>;
export type Fail = { ok: false; status: 400 | 403 | 404 | 409; error: string };
export type Ok<T = object> = { ok: true } & T;

const NOT_FOUND = '找不到這則留言。';

/** 發表一則留言：n 為句序號，null＝整段（不綁句）。classId 只在 visibility='class' 時使用（發表者目前所在的班）。 */
export async function createComment(
  db: Pool,
  input: {
    userId: number;
    scriptureId: number;
    segmentId: number;
    n: number | null;
    body: string;
    visibility: Visibility;
    classId: number | null;
  },
): Promise<Ok<{ id: number }> | Fail> {
  if (input.visibility === 'class' && input.classId === null) {
    return { ok: false, status: 400, error: '你目前不屬於任何班級，不能選「同班級」。' };
  }
  let excerpt = '';
  if (input.n !== null) {
    const s = await db.query<{ excerpt: string }>(
      `SELECT excerpt FROM segment_sentences WHERE segment_id = $1 AND n = $2`,
      [input.segmentId, input.n],
    );
    if (!s.rows[0]) return { ok: false, status: 400, error: '找不到這一句，請重新整理頁面再試。' };
    excerpt = s.rows[0].excerpt;
  }
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO comments (scripture_id, segment_id, n, excerpt, user_id, visibility, class_id, body)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      input.scriptureId,
      input.segmentId,
      input.n,
      excerpt,
      input.userId,
      input.visibility,
      input.visibility === 'class' ? input.classId : null,
      input.body,
    ],
  );
  return { ok: true, id: Number(rows[0]!.id) };
}

/** 回覆：只有一層，沿用原留言的句子與可見範圍；私人、已刪除的留言不能回覆。 */
export async function createReply(
  db: Pool,
  viewer: CommentViewer,
  parentId: number,
  body: string,
): Promise<Ok<{ id: number }> | Fail> {
  const parent = await getVisibleComment(db, viewer, parentId);
  if (!parent) return { ok: false, status: 404, error: NOT_FOUND };
  if (parent.parentId !== null) {
    return { ok: false, status: 400, error: '只能回覆留言，不能回覆別人的回覆。' };
  }
  if (parent.visibility === 'private') {
    return { ok: false, status: 400, error: '私人留言不能回覆。' };
  }
  if (parent.deleted) return { ok: false, status: 400, error: '這則留言已刪除，不能回覆。' };
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO comments (scripture_id, segment_id, n, excerpt, parent_id, user_id, visibility, class_id, body)
     SELECT scripture_id, segment_id, n, excerpt, id, $2, visibility, class_id, $3
       FROM comments WHERE id = $1 RETURNING id`,
    [parent.id, viewer.id, body],
  );
  return { ok: true, id: Number(rows[0]!.id) };
}

/** 作者修改自己的留言內容。 */
export async function editComment(
  db: Pool,
  userId: number,
  id: number,
  body: string,
): Promise<Ok | Fail> {
  const r = await db.query(
    `UPDATE comments SET body = $3, updated_at = now()
      WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
    [id, userId, body],
  );
  return (r.rowCount ?? 0) > 0 ? { ok: true } : { ok: false, status: 404, error: NOT_FOUND };
}

/** 作者刪除自己的留言：沒有回覆就整則刪除；有回覆就保留位置、清空內容。 */
export async function deleteComment(db: Pool, userId: number, id: number): Promise<Ok | Fail> {
  return withTx(db, async (tx) => {
    const own = await tx.query<{ replies: string }>(
      `SELECT (SELECT count(*) FROM comments r WHERE r.parent_id = c.id) AS replies
         FROM comments c WHERE c.id = $1 AND c.user_id = $2 FOR UPDATE`,
      [id, userId],
    );
    if (!own.rows[0]) return { ok: false, status: 404, error: NOT_FOUND } as Fail;
    if (Number(own.rows[0].replies) === 0) {
      await tx.query(`DELETE FROM comments WHERE id = $1`, [id]);
    } else {
      await tx.query(
        `UPDATE comments SET body = '', deleted_at = now(), hidden_at = NULL, hidden_by = NULL,
                hidden_reason = NULL, updated_at = now() WHERE id = $1`,
        [id],
      );
    }
    return { ok: true } as Ok;
  });
}

/** 站主／班長隱藏或取消隱藏；每次都寫操作紀錄（隱藏要有原因）。 */
export async function setCommentHidden(
  db: Pool,
  actor: { id: number; label: string },
  viewer: CommentViewer,
  id: number,
  hidden: boolean,
  reasonRaw: unknown,
): Promise<Ok<{ changed: boolean }> | Fail> {
  let reason: string | null = null;
  if (hidden) {
    const r = checkHideReason(reasonRaw);
    if (!r.ok) return { ok: false, status: 400, error: r.error };
    reason = r.text;
  }
  return withTx(db, async (tx) => {
    const c = await getVisibleComment(tx, viewer, id);
    if (!c) return { ok: false, status: 404, error: NOT_FOUND } as Fail;
    if (!c.canManage) {
      return { ok: false, status: 403, error: '只有站主或該班班長可以隱藏這則留言。' } as Fail;
    }
    if (c.deleted) return { ok: false, status: 400, error: '這則留言已刪除。' } as Fail;
    if (c.hidden === hidden && hidden === false)
      return { ok: true, changed: false } as Ok<{ changed: boolean }>;
    await tx.query(
      hidden
        ? `UPDATE comments SET hidden_at = now(), hidden_by = $2, hidden_reason = $3 WHERE id = $1`
        : `UPDATE comments SET hidden_at = NULL, hidden_by = NULL, hidden_reason = NULL WHERE id = $1`,
      hidden ? [id, actor.id, reason] : [id],
    );
    // 班級範圍：同班級留言用它的班；完全公開的留言用操作者管轄、且作者也在的第一個班（站主則不記班）
    let classId = c.classId;
    if (classId === null && !viewer.isOwner) {
      const r = await tx.query<{ class_id: string }>(
        `SELECT lm.class_id FROM class_members lm JOIN class_members am
            ON am.class_id = lm.class_id AND am.user_id = $2
          WHERE lm.user_id = $1 AND lm.role = 'leader' ORDER BY lm.class_id LIMIT 1`,
        [viewer.id, c.userId],
      );
      classId = r.rows[0] ? Number(r.rows[0].class_id) : null;
    }
    await writeAudit(tx, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: hidden ? 'comment.hide' : 'comment.unhide',
      targetType: 'comment',
      targetId: id,
      classId,
      detail: { authorId: c.userId, visibility: c.visibility, ...(hidden ? { reason } : {}) },
    });
    return { ok: true, changed: true } as Ok<{ changed: boolean }>;
  });
}
