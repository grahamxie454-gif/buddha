import type pg from 'pg';
import { findUserByEmail, defaultDisplayName } from '../db/queries/users.js';
import { withTx, type TxClient } from '../db/tx.js';
import { writeAudit } from './audit.js';
import { emailSchema } from './users.js';

/**
 * 後台寫入操作（M6）。每個操作在單一交易內完成變更與 audit_log（含前後值），
 * 任何一步失敗整筆回滾。驗證失敗以 OpError 表示，轉成 { ok: false } 交給路由顯示。
 */

type Pool = Pick<pg.Pool, 'connect'>;

export interface Actor {
  id: number;
  isOwner: boolean;
  /** 寫進 audit_log 的名稱：顯示名稱＋email */
  label: string;
}

export type OpResult =
  | { ok: true; message: string; kind: 'ok' | 'info' }
  | { ok: false; status: 400 | 403 | 404 | 409; message: string };

export class OpError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

const done = (message: string): OpResult => ({ ok: true, message, kind: 'ok' });
const noop = (message: string): OpResult => ({ ok: true, message, kind: 'info' });

/** 在交易中執行；OpError 與唯一鍵衝突轉為結果，其餘例外往上丟（500）。 */
async function run(pool: Pool, fn: (db: TxClient) => Promise<OpResult>): Promise<OpResult> {
  try {
    return await withTx(pool, fn);
  } catch (err) {
    if (err instanceof OpError) return { ok: false, status: err.status, message: err.message };
    if ((err as { code?: string }).code === '23505') {
      return { ok: false, status: 409, message: '資料重複，請重新整理頁面後再試。' };
    }
    throw err;
  }
}

const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

// ---------- 使用者名單 ----------

export async function addUserByAdmin(
  pool: Pool,
  actor: Actor,
  input: { email: unknown; displayName: unknown },
): Promise<OpResult> {
  const email = emailSchema.safeParse(clean(input.email));
  if (!email.success) return { ok: false, status: 400, message: '請輸入正確的 email。' };
  const name = clean(input.displayName) || defaultDisplayName(email.data);
  if (name.length > 100) return { ok: false, status: 400, message: '顯示名稱不可超過 100 字。' };
  return run(pool, async (db) => {
    const existing = await findUserByEmail(db, email.data);
    if (existing) {
      throw new OpError(409, `此 email 已在名單內（${existing.displayName}），沒有重複新增。`);
    }
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO users (email, display_name) VALUES ($1, $2) RETURNING id`,
      [email.data, name],
    );
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: 'user.add',
      targetType: 'user',
      targetId: rows[0]!.id,
      detail: { after: { email: email.data, displayName: name } },
    });
    return done(`已將「${name}」加入登入名單。`);
  });
}

export async function renameUser(
  pool: Pool,
  actor: Actor,
  userId: number,
  displayName: unknown,
): Promise<OpResult> {
  const name = clean(displayName);
  if (!name) return { ok: false, status: 400, message: '顯示名稱不可空白。' };
  if (name.length > 100) return { ok: false, status: 400, message: '顯示名稱不可超過 100 字。' };
  return run(pool, async (db) => {
    const { rows } = await db.query<{ display_name: string }>(
      `SELECT display_name FROM users WHERE id = $1 FOR UPDATE`,
      [userId],
    );
    if (!rows[0]) throw new OpError(404, '找不到這位使用者。');
    if (rows[0].display_name === name) return noop('顯示名稱沒有變更。');
    await db.query(`UPDATE users SET display_name = $2 WHERE id = $1`, [userId, name]);
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: 'user.rename',
      targetType: 'user',
      targetId: userId,
      detail: { before: { displayName: rows[0].display_name }, after: { displayName: name } },
    });
    return done(`已將顯示名稱改為「${name}」。`);
  });
}

/** 停用（同一交易清除其所有 session）或恢復；站主不可被停用。 */
export async function setUserStatus(
  pool: Pool,
  actor: Actor,
  userId: number,
  status: unknown,
): Promise<OpResult> {
  if (status !== 'active' && status !== 'disabled') {
    return { ok: false, status: 400, message: '狀態只能是啟用或停用。' };
  }
  return run(pool, async (db) => {
    const { rows } = await db.query<{
      display_name: string;
      status: 'active' | 'disabled';
      is_owner: boolean;
    }>(`SELECT display_name, status, is_owner FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    const u = rows[0];
    if (!u) throw new OpError(404, '找不到這位使用者。');
    if (status === 'disabled' && (u.is_owner || userId === actor.id)) {
      throw new OpError(400, '不可停用站主自己。');
    }
    if (u.status === status) return noop(`「${u.display_name}」已經是這個狀態。`);
    await db.query(`UPDATE users SET status = $2 WHERE id = $1`, [userId, status]);
    let removed = 0;
    if (status === 'disabled') {
      removed = (await db.query(`DELETE FROM sessions WHERE user_id = $1`, [userId])).rowCount ?? 0;
    }
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: status === 'disabled' ? 'user.disable' : 'user.enable',
      targetType: 'user',
      targetId: userId,
      detail: {
        before: { status: u.status },
        after: { status },
        ...(status === 'disabled' ? { sessionsRemoved: removed } : {}),
      },
    });
    return done(
      status === 'disabled'
        ? `已停用「${u.display_name}」，其登入狀態已全部清除。`
        : `已恢復「${u.display_name}」。`,
    );
  });
}

// ---------- 班級 ----------

function checkClassName(raw: unknown): { name: string } | { error: OpResult } {
  const name = clean(raw);
  if (!name) return { error: { ok: false, status: 400, message: '班級名稱不可空白。' } };
  if (name.length > 50) {
    return { error: { ok: false, status: 400, message: '班級名稱不可超過 50 字。' } };
  }
  return { name };
}

export async function createClass(pool: Pool, actor: Actor, rawName: unknown): Promise<OpResult> {
  const v = checkClassName(rawName);
  if ('error' in v) return v.error;
  return run(pool, async (db) => {
    const dup = await db.query(`SELECT 1 FROM classes WHERE name = $1`, [v.name]);
    if (dup.rowCount) throw new OpError(409, `已經有名為「${v.name}」的班級。`);
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO classes (name) VALUES ($1) RETURNING id`,
      [v.name],
    );
    const id = Number(rows[0]!.id);
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: 'class.create',
      targetType: 'class',
      targetId: id,
      classId: id,
      detail: { after: { name: v.name } },
    });
    return done(`已建立班級「${v.name}」。`);
  });
}

export async function renameClass(
  pool: Pool,
  actor: Actor,
  classId: number,
  rawName: unknown,
): Promise<OpResult> {
  const v = checkClassName(rawName);
  if ('error' in v) return v.error;
  return run(pool, async (db) => {
    const cls = await lockClass(db, classId);
    if (cls.name === v.name) return noop('班級名稱沒有變更。');
    const dup = await db.query(`SELECT 1 FROM classes WHERE name = $1 AND id <> $2`, [
      v.name,
      classId,
    ]);
    if (dup.rowCount) throw new OpError(409, `已經有名為「${v.name}」的班級。`);
    await db.query(`UPDATE classes SET name = $2 WHERE id = $1`, [classId, v.name]);
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: 'class.rename',
      targetType: 'class',
      targetId: classId,
      classId,
      detail: { before: { name: cls.name }, after: { name: v.name } },
    });
    return done(`已將班級改名為「${v.name}」。`);
  });
}

async function lockClass(db: TxClient, classId: number) {
  const { rows } = await db.query<{ name: string; archived_at: Date | null }>(
    `SELECT name, archived_at FROM classes WHERE id = $1 FOR UPDATE`,
    [classId],
  );
  if (!rows[0]) throw new OpError(404, '找不到這個班級。');
  return { name: rows[0].name, archived: rows[0].archived_at !== null };
}

export async function setClassArchived(
  pool: Pool,
  actor: Actor,
  classId: number,
  archived: boolean,
): Promise<OpResult> {
  return run(pool, async (db) => {
    const cls = await lockClass(db, classId);
    if (cls.archived === archived) {
      return noop(archived ? '這個班級已經封存。' : '這個班級沒有封存。');
    }
    await db.query(
      `UPDATE classes SET archived_at = ${archived ? 'now()' : 'NULL'} WHERE id = $1`,
      [classId],
    );
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: archived ? 'class.archive' : 'class.unarchive',
      targetType: 'class',
      targetId: classId,
      classId,
      detail: { before: { archived: cls.archived }, after: { archived } },
    });
    return done(archived ? `已封存「${cls.name}」。` : `已取消封存「${cls.name}」。`);
  });
}

// ---------- 成員與班長 ----------

export async function addMember(
  pool: Pool,
  actor: Actor,
  classId: number,
  rawEmail: unknown,
): Promise<OpResult> {
  const email = emailSchema.safeParse(clean(rawEmail));
  if (!email.success) return { ok: false, status: 400, message: '請輸入正確的 email。' };
  return run(pool, async (db) => {
    const cls = await lockClass(db, classId);
    if (cls.archived) throw new OpError(400, '這個班級已封存，不能再加入成員。');
    const user = await findUserByEmail(db, email.data);
    if (!user) throw new OpError(400, '此 email 不在登入名單，請站主先新增');
    if (user.status !== 'active')
      throw new OpError(400, `「${user.displayName}」已停用，無法加入。`);
    const ins = await db.query(
      `INSERT INTO class_members (class_id, user_id, role, added_by)
       VALUES ($1, $2, 'member', $3) ON CONFLICT DO NOTHING`,
      [classId, user.id, actor.id],
    );
    if (ins.rowCount === 0) return noop(`「${user.displayName}」已經是本班成員，沒有重複加入。`);
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: 'member.add',
      targetType: 'user',
      targetId: user.id,
      classId,
      detail: { after: { userId: user.id, email: user.email, role: 'member' } },
    });
    return done(`已將「${user.displayName}」加入「${cls.name}」。`);
  });
}

export async function removeMember(
  pool: Pool,
  actor: Actor,
  classId: number,
  userId: number,
): Promise<OpResult> {
  return run(pool, async (db) => {
    await lockClass(db, classId);
    const { rows } = await db.query<{ role: 'member' | 'leader'; email: string; name: string }>(
      `SELECT m.role, u.email::text AS email, u.display_name AS name
         FROM class_members m JOIN users u ON u.id = m.user_id
        WHERE m.class_id = $1 AND m.user_id = $2 FOR UPDATE OF m`,
      [classId, userId],
    );
    const m = rows[0];
    if (!m) throw new OpError(404, '這位使用者不是本班成員。');
    if (m.role === 'leader' && !actor.isOwner) {
      throw new OpError(403, '班長不能移出班長；請洽站主。');
    }
    await db.query(`DELETE FROM class_members WHERE class_id = $1 AND user_id = $2`, [
      classId,
      userId,
    ]);
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: 'member.remove',
      targetType: 'user',
      targetId: userId,
      classId,
      detail: { before: { userId, email: m.email, role: m.role } },
    });
    return done(`已將「${m.name}」移出本班。`);
  });
}

export async function setMemberRole(
  pool: Pool,
  actor: Actor,
  classId: number,
  userId: number,
  role: unknown,
): Promise<OpResult> {
  if (role !== 'leader' && role !== 'member') {
    return { ok: false, status: 400, message: '角色只能是班長或成員。' };
  }
  return run(pool, async (db) => {
    await lockClass(db, classId);
    const { rows } = await db.query<{ role: 'member' | 'leader'; name: string }>(
      `SELECT m.role, u.display_name AS name FROM class_members m JOIN users u ON u.id = m.user_id
        WHERE m.class_id = $1 AND m.user_id = $2 FOR UPDATE OF m`,
      [classId, userId],
    );
    const m = rows[0];
    if (!m) throw new OpError(404, '這位使用者不是本班成員。');
    if (m.role === role) return noop(`「${m.name}」已經是${role === 'leader' ? '班長' : '成員'}。`);
    await db.query(`UPDATE class_members SET role = $3 WHERE class_id = $1 AND user_id = $2`, [
      classId,
      userId,
      role,
    ]);
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: 'member.role',
      targetType: 'user',
      targetId: userId,
      classId,
      detail: { before: { userId, role: m.role }, after: { userId, role } },
    });
    return done(role === 'leader' ? `已指定「${m.name}」為班長。` : `已將「${m.name}」改為成員。`);
  });
}

// ---------- 班級研讀的經典與層（僅站主）----------

const asList = (v: unknown): string[] =>
  (Array.isArray(v) ? v : v === undefined ? [] : [v]).filter(
    (x): x is string => typeof x === 'string',
  );

export async function setClassBooks(
  pool: Pool,
  actor: Actor,
  classId: number,
  input: { scripture: unknown; layer: unknown },
): Promise<OpResult> {
  const codes = [...new Set(asList(input.scripture).map((s) => s.trim()))].filter(Boolean);
  const layerIds = [...new Set(asList(input.layer).map((s) => s.trim()))];
  if (layerIds.some((s) => !/^[1-9]\d{0,14}$/.test(s))) {
    return { ok: false, status: 400, message: '層的選擇不正確。' };
  }
  return run(pool, async (db) => {
    await lockClass(db, classId);
    const sc = await db.query<{ id: string; code: string }>(
      `SELECT id, code FROM scriptures WHERE code = ANY($1::text[])`,
      [codes],
    );
    if (sc.rows.length !== codes.length) throw new OpError(400, '選了不存在的經典。');
    const scIds = sc.rows.map((r) => Number(r.id));
    const ly = await db.query<{ id: string; code: string; scode: string; scripture_id: string }>(
      `SELECT l.id, l.code, s.code AS scode, l.scripture_id
         FROM layers l JOIN scriptures s ON s.id = l.scripture_id WHERE l.id = ANY($1::bigint[])`,
      [layerIds],
    );
    if (ly.rows.length !== layerIds.length) throw new OpError(400, '選了不存在的層。');
    if (ly.rows.some((l) => !scIds.includes(Number(l.scripture_id)))) {
      throw new OpError(400, '要先勾選經典，才能選它的層。');
    }
    const snapshot = async () => {
      const [a, b] = await Promise.all([
        db.query<{ code: string }>(
          `SELECT s.code FROM class_scriptures cs JOIN scriptures s ON s.id = cs.scripture_id
            WHERE cs.class_id = $1 ORDER BY s.code`,
          [classId],
        ),
        db.query<{ l: string }>(
          `SELECT s.code || '/' || l.code AS l FROM class_layers cl
             JOIN layers l ON l.id = cl.layer_id JOIN scriptures s ON s.id = l.scripture_id
            WHERE cl.class_id = $1 ORDER BY 1`,
          [classId],
        ),
      ]);
      return { scriptures: a.rows.map((r) => r.code), layers: b.rows.map((r) => r.l) };
    };
    const before = await snapshot();
    await db.query(`DELETE FROM class_layers WHERE class_id = $1`, [classId]);
    await db.query(`DELETE FROM class_scriptures WHERE class_id = $1`, [classId]);
    for (const id of scIds) {
      await db.query(`INSERT INTO class_scriptures (class_id, scripture_id) VALUES ($1, $2)`, [
        classId,
        id,
      ]);
    }
    for (const l of ly.rows) {
      await db.query(`INSERT INTO class_layers (class_id, layer_id) VALUES ($1, $2)`, [
        classId,
        Number(l.id),
      ]);
    }
    // 不再研讀的經典：其本週研討段一併清除（否則會指到班級範圍外）
    const cleared = await db.query<{ code: string }>(
      `DELETE FROM weekly_study w USING scriptures s
        WHERE w.class_id = $1 AND s.id = w.scripture_id AND w.scripture_id <> ALL($2::bigint[])
        RETURNING s.code`,
      [classId, scIds],
    );
    const after = await snapshot();
    if (JSON.stringify(before) === JSON.stringify(after)) return noop('研讀的經典與層沒有變更。');
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: 'class.books',
      targetType: 'class',
      targetId: classId,
      classId,
      detail: {
        before,
        after,
        ...(cleared.rows.length ? { weeklyCleared: cleared.rows.map((r) => r.code) } : {}),
      },
    });
    return done('已更新班級研讀的經典與層。');
  });
}

// ---------- 本週研討段 ----------

export async function setWeekly(
  pool: Pool,
  actor: Actor,
  classId: number,
  input: { scripture: unknown; segment: unknown },
): Promise<OpResult> {
  const code = clean(input.scripture);
  const segId = clean(input.segment);
  if (!code || !segId) return { ok: false, status: 400, message: '請選擇經典與要研討的段。' };
  return run(pool, async (db) => {
    await lockClass(db, classId);
    const sc = await db.query<{ id: string; title: string }>(
      `SELECT id, title FROM scriptures WHERE code = $1`,
      [code],
    );
    if (!sc.rows[0]) throw new OpError(400, '找不到這部經典。');
    const scId = Number(sc.rows[0].id);
    const inScope = await db.query(
      `SELECT 1 FROM class_scriptures WHERE class_id = $1 AND scripture_id = $2`,
      [classId, scId],
    );
    if (!inScope.rowCount) {
      throw new OpError(400, `「${sc.rows[0].title}」不在本班研讀的經典內，請洽站主設定。`);
    }
    const seg = await db.query<{ id: string; title: string }>(
      `SELECT id, title FROM segments WHERE scripture_id = $1 AND seg_id = $2`,
      [scId, segId],
    );
    if (!seg.rows[0]) throw new OpError(400, '找不到這一段，請重新選擇。');
    const prev = await db.query<{ seg_id: string }>(
      `SELECT g.seg_id FROM weekly_study w JOIN segments g ON g.id = w.segment_id
        WHERE w.class_id = $1 AND w.scripture_id = $2 FOR UPDATE OF w`,
      [classId, scId],
    );
    await db.query(
      `INSERT INTO weekly_study (class_id, scripture_id, segment_id, set_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (class_id, scripture_id) DO UPDATE
         SET segment_id = EXCLUDED.segment_id, set_by = EXCLUDED.set_by,
             set_on = current_date, updated_at = now()`,
      [classId, scId, Number(seg.rows[0].id), actor.id],
    );
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: 'weekly.set',
      targetType: 'weekly',
      targetId: `${code}/${segId}`,
      classId,
      detail: {
        before: prev.rows[0] ? { scripture: code, segment: prev.rows[0].seg_id } : null,
        after: { scripture: code, segment: segId },
      },
    });
    return done(`已將本週研討段設為〈${seg.rows[0].title}〉。`);
  });
}

export async function clearWeekly(
  pool: Pool,
  actor: Actor,
  classId: number,
  scriptureCode: unknown,
): Promise<OpResult> {
  const code = clean(scriptureCode);
  // 必須指明經典；缺少或重複的欄位不得被解讀成「全部清除」
  if (code === '')
    return { ok: false, status: 400, message: '請指定要清除哪一部經典的本週研討段。' };
  return run(pool, async (db) => {
    await lockClass(db, classId);
    const del = await db.query<{ code: string; seg_id: string }>(
      `DELETE FROM weekly_study w USING scriptures s, segments g
        WHERE w.class_id = $1 AND s.id = w.scripture_id AND g.id = w.segment_id
          AND s.code = $2
        RETURNING s.code, g.seg_id`,
      [classId, code],
    );
    if (del.rows.length === 0) return noop('目前沒有設定本週研討段。');
    for (const r of del.rows) {
      await writeAudit(db, {
        actorId: actor.id,
        actorLabel: actor.label,
        action: 'weekly.clear',
        targetType: 'weekly',
        targetId: `${r.code}/${r.seg_id}`,
        classId,
        detail: { before: { scripture: r.code, segment: r.seg_id }, after: null },
      });
    }
    return done('已清除本週研討段。');
  });
}
