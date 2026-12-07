import type pg from 'pg';
import { findUserByEmail, defaultDisplayName } from '../db/queries/users.js';
import { withTx, type TxClient } from '../db/tx.js';
import {
  findSentence,
  getWeeklyOfClass,
  resolveLine,
  type SentenceRow,
} from '../db/queries/weekly.js';
import { writeAudit } from './audit.js';
import { INVITE_TTL_DAYS, newInviteToken, type InviteRole } from './invites.js';
import { emailSchema } from './users.js';
import { parseTypedLine, pointLabel, rangeLabel, type WeeklyRange } from './weekly.js';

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
  | {
      ok: true;
      message: string;
      kind: 'ok' | 'info';
      range?: WeeklyRange | null;
      inviteRole?: InviteRole;
    }
  | { ok: false; status: 400 | 403 | 404 | 409; message: string };

export class OpError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

const done = (message: string) => ({ ok: true, message, kind: 'ok' }) as const;
const noop = (message: string) => ({ ok: true, message, kind: 'info' }) as const;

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

/** 設定本週研討範圍用：封存的班級一律不可設定（站主也一樣，要先取消封存）。 */
async function lockActiveClass(db: TxClient, classId: number) {
  const cls = await lockClass(db, classId);
  if (cls.archived) throw new OpError(400, `班級「${cls.name}」已封存，不能設定本週研討範圍。`);
  return cls;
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

// ---------- 邀請連結（ADR 0051）----------

/** 產生新的邀請連結；同一班同一角色只留一條有效連結（舊的同時作廢）。班長連結只有站主能產生。 */
export async function createInvite(
  pool: Pool,
  actor: Actor,
  classId: number,
  role: unknown,
): Promise<OpResult> {
  if (role !== 'member' && role !== 'leader') {
    return { ok: false, status: 400, message: '邀請連結的角色只能是成員或班長。' };
  }
  if (role === 'leader' && !actor.isOwner) {
    return { ok: false, status: 403, message: '只有站主可以產生班長邀請連結。' };
  }
  return run(pool, async (db) => {
    const cls = await lockClass(db, classId);
    if (cls.archived) throw new OpError(400, '這個班級已封存，不能再產生邀請連結。');
    const replaced = await db.query(
      `UPDATE class_invites SET revoked_at = now()
        WHERE class_id = $1 AND role = $2 AND revoked_at IS NULL AND expires_at > now()
          AND (role = 'member' OR used_at IS NULL)`,
      [classId, role],
    );
    const { rows } = await db.query<{ id: string; expires_at: Date }>(
      `INSERT INTO class_invites (class_id, role, token, created_by, expires_at)
       VALUES ($1, $2, $3, $4, now() + make_interval(days => $5::int)) RETURNING id, expires_at`,
      [classId, role, newInviteToken(), actor.id, INVITE_TTL_DAYS],
    );
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: 'invite.create',
      targetType: 'class',
      targetId: classId,
      classId,
      detail: { inviteId: rows[0]!.id, role, replaced: replaced.rowCount ?? 0 },
    });
    return {
      ...done(
        role === 'leader'
          ? `已產生「${cls.name}」的班長邀請連結（單次使用，${INVITE_TTL_DAYS} 天內有效）。`
          : `已產生「${cls.name}」的成員邀請連結（${INVITE_TTL_DAYS} 天內有效）。`,
      ),
      inviteRole: role,
    };
  });
}

export async function revokeInvite(
  pool: Pool,
  actor: Actor,
  classId: number,
  inviteId: number,
): Promise<OpResult> {
  return run(pool, async (db) => {
    await lockClass(db, classId);
    const { rows } = await db.query<{ role: InviteRole; revoked_at: Date | null }>(
      `SELECT role, revoked_at FROM class_invites WHERE id = $1 AND class_id = $2 FOR UPDATE`,
      [inviteId, classId],
    );
    const inv = rows[0];
    if (!inv) throw new OpError(404, '找不到這條邀請連結。');
    if (inv.role === 'leader' && !actor.isOwner) {
      throw new OpError(403, '只有站主可以作廢班長邀請連結。');
    }
    if (inv.revoked_at) return { ...noop('這條邀請連結已經作廢。'), inviteRole: inv.role };
    await db.query(`UPDATE class_invites SET revoked_at = now() WHERE id = $1`, [inviteId]);
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: 'invite.revoke',
      targetType: 'class',
      targetId: classId,
      classId,
      detail: { inviteId, role: inv.role },
    });
    return {
      ...done(inv.role === 'leader' ? '已作廢班長邀請連結。' : '已作廢成員邀請連結。'),
      inviteRole: inv.role,
    };
  });
}

// ---------- 經書與各層的顯示設定（僅站主；ADR 0052）----------

const intIn = (v: unknown, min: number, max: number): number | null => {
  if (typeof v !== 'string' || !/^-?\d{1,6}$/.test(v.trim())) return null;
  const n = Number(v.trim());
  return n >= min && n <= max ? n : null;
};
const checked = (v: unknown) => v === '1' || v === 'on' || v === 'true';

export async function setScripture(
  pool: Pool,
  actor: Actor,
  code: string,
  input: { title: unknown; shortTitle: unknown; sortOrder: unknown; isPublic: unknown },
): Promise<OpResult> {
  const title = clean(input.title);
  const shortTitle = clean(input.shortTitle) || null;
  const sortOrder = intIn(input.sortOrder, -9999, 9999);
  if (!title) return { ok: false, status: 400, message: '經書名稱不可空白。' };
  if (title.length > 100 || (shortTitle?.length ?? 0) > 50) {
    return { ok: false, status: 400, message: '經書名稱過長（全名 100 字、簡稱 50 字內）。' };
  }
  if (sortOrder === null) {
    return { ok: false, status: 400, message: '排序請填 -9999 到 9999 的整數。' };
  }
  const isPublic = checked(input.isPublic);
  return run(pool, async (db) => {
    const { rows } = await db.query<{
      id: string;
      title: string;
      short_title: string | null;
      sort_order: number;
      is_public: boolean;
    }>(
      `SELECT id, title, short_title, sort_order, is_public FROM scriptures WHERE code = $1 FOR UPDATE`,
      [code],
    );
    const b = rows[0];
    if (!b) throw new OpError(404, '找不到這部經書。');
    const before = {
      title: b.title,
      shortTitle: b.short_title,
      sortOrder: b.sort_order,
      isPublic: b.is_public,
    };
    const after = { title, shortTitle, sortOrder, isPublic };
    if (JSON.stringify(before) === JSON.stringify(after)) return noop('沒有變更。');
    // 名稱或排序有改才標記「站主改過」，之後匯入不再覆蓋；只改公開開關不影響匯入
    const nameChanged =
      before.title !== title || before.shortTitle !== shortTitle || before.sortOrder !== sortOrder;
    await db.query(
      `UPDATE scriptures SET title = $2, short_title = $3, sort_order = $4, is_public = $5,
              admin_edited = admin_edited OR $6 WHERE id = $1`,
      [b.id, title, shortTitle, sortOrder, isPublic, nameChanged],
    );
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: 'book.edit',
      targetType: 'scripture',
      targetId: code,
      detail: { before, after },
    });
    return done(`已更新「${title}」的設定。`);
  });
}

export async function setLayer(
  pool: Pool,
  actor: Actor,
  layerId: number,
  input: { label: unknown; sortOrder: unknown; isEnabled: unknown; isPublicDefault: unknown },
): Promise<OpResult> {
  const label = clean(input.label);
  const sortOrder = intIn(input.sortOrder, -9999, 9999);
  if (!label) return { ok: false, status: 400, message: '層的名稱不可空白。' };
  if (label.length > 30) return { ok: false, status: 400, message: '層的名稱不可超過 30 字。' };
  if (sortOrder === null) {
    return { ok: false, status: 400, message: '排序請填 -9999 到 9999 的整數。' };
  }
  return run(pool, async (db) => {
    const { rows } = await db.query<{
      id: string;
      kind: string;
      code: string;
      scode: string;
      label: string;
      sort_order: number;
      is_enabled: boolean;
      is_public_default: boolean;
    }>(
      `SELECT l.id, l.kind, l.code, s.code AS scode, l.label, l.sort_order, l.is_enabled, l.is_public_default
         FROM layers l JOIN scriptures s ON s.id = l.scripture_id WHERE l.id = $1 FOR UPDATE OF l`,
      [layerId],
    );
    const b = rows[0];
    if (!b) throw new OpError(404, '找不到這一層。');
    // 原文層永遠顯示，不能停用、也沒有「訪客預設可見」的選擇
    const yuanwen = b.kind === 'yuanwen';
    const isEnabled = yuanwen ? true : checked(input.isEnabled);
    const isPublicDefault = yuanwen ? b.is_public_default : checked(input.isPublicDefault);
    const before = {
      label: b.label,
      sortOrder: b.sort_order,
      isEnabled: b.is_enabled,
      isPublicDefault: b.is_public_default,
    };
    const after = { label, sortOrder, isEnabled, isPublicDefault };
    if (JSON.stringify(before) === JSON.stringify(after)) return noop('沒有變更。');
    const nameChanged = before.label !== label || before.sortOrder !== sortOrder;
    await db.query(
      `UPDATE layers SET label = $2, sort_order = $3, is_enabled = $4, is_public_default = $5,
              admin_edited = admin_edited OR $6 WHERE id = $1`,
      [b.id, label, sortOrder, isEnabled, isPublicDefault, nameChanged],
    );
    await writeAudit(db, {
      actorId: actor.id,
      actorLabel: actor.label,
      action: 'layer.edit',
      targetType: 'layer',
      targetId: `${b.scode}/${b.code}`,
      detail: { before, after },
    });
    return done(`已更新「${label}」層的設定。`);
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
    await db.query(
      `SELECT 1 FROM weekly_study WHERE class_id = $1 AND scripture_id = $2 FOR UPDATE`,
      [classId, scId],
    );
    const prev = await weeklyState(db, classId, scId);
    // 整段設定（舊式）：範圍欄位一併清空，視為「這一整段」
    await db.query(
      `INSERT INTO weekly_study (class_id, scripture_id, segment_id, set_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (class_id, scripture_id) DO UPDATE
         SET segment_id = EXCLUDED.segment_id, start_n = NULL, end_segment_id = NULL, end_n = NULL,
             set_by = EXCLUDED.set_by, set_on = current_date, updated_at = now()`,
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
        before: prev,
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
    const sc = await db.query<{ id: string }>(`SELECT id FROM scriptures WHERE code = $1`, [code]);
    const before = sc.rows[0] ? await weeklyState(db, classId, Number(sc.rows[0].id)) : null;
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
        detail: { before: before ?? { scripture: r.code, segment: r.seg_id }, after: null },
      });
    }
    return done('已清除本週研討段。');
  });
}

// ---------- 本週研討範圍（ADR 0045）----------

/** 稽核用的目前設定快照；沒有設定為 null。舊式（只有段）只有 segment。 */
async function weeklyState(db: TxClient, classId: number, scriptureId: number) {
  const r = await getWeeklyOfClass(db, classId, scriptureId);
  if (!r) return null;
  const pt = (p: WeeklyRange['start']) =>
    p.n === null
      ? { segment: p.segId }
      : {
          segment: p.segId,
          n: p.n,
          page: p.page,
          line: p.line,
          approx: p.approx,
          byRange: p.byRange,
        };
  return {
    scripture: r.scriptureCode,
    segment: r.start.segId,
    start: pt(r.start),
    end: r.end ? pt(r.end) : null,
    text: rangeLabel(r),
  };
}

type Key = [number, number];
const cmp = (a: Key, b: Key) => a[0] - b[0] || a[1] - b[1];

async function scriptureInScope(db: TxClient, classId: number, code: string) {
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
  return scId;
}

/**
 * 設定起點與（或）終點（單一交易、稽核同交易）。
 * - 起點晚於目前的終點：清除舊終點並在訊息中說明（不默默保留矛盾的範圍）。
 * - 終點在起點之前：400。尚未有起點就設終點：400。
 * - 舊式只指定一段的設定視為起點在該段第一句。
 */
async function applyPoints(
  db: TxClient,
  actor: Actor,
  classId: number,
  code: string,
  scId: number,
  points: { start?: SentenceRow; end?: SentenceRow },
  extra: Record<string, unknown> = {},
): Promise<{ range: WeeklyRange; notes: string[] }> {
  const cur = await db.query<{
    segment_id: string;
    s_seq: number;
    start_n: number | null;
    end_segment_id: string | null;
    e_seq: number | null;
    end_n: number | null;
  }>(
    `SELECT w.segment_id, gs.seq AS s_seq, w.start_n, w.end_segment_id, ge.seq AS e_seq, w.end_n
       FROM weekly_study w JOIN segments gs ON gs.id = w.segment_id
       LEFT JOIN segments ge ON ge.id = w.end_segment_id
      WHERE w.class_id = $1 AND w.scripture_id = $2 FOR UPDATE OF w`,
    [classId, scId],
  );
  const row = cur.rows[0];
  const before = await weeklyState(db, classId, scId);
  const notes: string[] = [];

  // 目前的起點／終點（含舊式：起點＝該段開頭，n＝0 只用於比較）
  let startSeg: number | null = row ? Number(row.segment_id) : null;
  let startKey: Key | null = row ? [row.s_seq, row.start_n ?? 0] : null;
  let startN: number | null = row?.start_n ?? null;
  let startLabel =
    before && before.start && 'page' in before.start && before.start.page
      ? `P${before.start.page}-L${before.start.line}`
      : '本段開頭';
  let endSeg: number | null = row?.end_segment_id ? Number(row.end_segment_id) : null;
  let endKey: Key | null =
    row && row.e_seq !== null && row.end_n !== null ? [row.e_seq, row.end_n] : null;
  let endN: number | null = row?.end_n ?? null;

  if (points.start) {
    startSeg = points.start.segmentId;
    startKey = [points.start.seq, points.start.n];
    startN = points.start.n;
    startLabel = pointLabel(points.start);
  }
  if (startSeg === null || startKey === null) throw new OpError(400, '請先設定本週起點。');
  if (points.end) {
    endSeg = points.end.segmentId;
    endKey = [points.end.seq, points.end.n];
    endN = points.end.n;
    if (cmp(endKey, startKey) < 0) {
      throw new OpError(
        400,
        `終點（${pointLabel(points.end)}）不可在起點（${startLabel}）之前，請重新選擇。`,
      );
    }
  } else if (points.start && endKey && cmp(endKey, startKey) < 0) {
    endSeg = null;
    endKey = null;
    endN = null;
    notes.push('原本的終點在新的起點之前，已清除，請再設定終點。');
  }
  if (endKey && startN === null) {
    // 舊式整段改成範圍：起點明確寫成該段第一句
    const first = await db.query<{ n: number }>(
      `SELECT min(n) AS n FROM segment_sentences WHERE segment_id = $1`,
      [startSeg],
    );
    const firstN = first.rows[0]?.n ?? null;
    if (firstN === null) throw new OpError(400, '起點所在的段沒有可用的句子，請重新設定起點。');
    startN = firstN;
    notes.push('原本只指定整段，起點已改為該段第一句。');
  }

  await db.query(
    `INSERT INTO weekly_study (class_id, scripture_id, segment_id, start_n, end_segment_id, end_n, set_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (class_id, scripture_id) DO UPDATE
       SET segment_id = EXCLUDED.segment_id, start_n = EXCLUDED.start_n,
           end_segment_id = EXCLUDED.end_segment_id, end_n = EXCLUDED.end_n,
           set_by = EXCLUDED.set_by, set_on = current_date, updated_at = now()`,
    [classId, scId, startSeg, startN, endSeg, endN, actor.id],
  );
  const range = (await getWeeklyOfClass(db, classId, scId))!;
  const after = await weeklyState(db, classId, scId);
  await writeAudit(db, {
    actorId: actor.id,
    actorLabel: actor.label,
    action:
      points.start && points.end ? 'weekly.range' : points.start ? 'weekly.start' : 'weekly.end',
    targetType: 'weekly',
    targetId: `${code}/${range.start.segId}${range.start.n !== null ? `#${range.start.n}` : ''}`,
    classId,
    detail: { before, after, ...extra },
  });
  return { range, notes };
}

const toInt = (v: unknown): number | null => {
  const n = typeof v === 'string' && /^\d{1,6}$/.test(v.trim()) ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 999_999 ? n : null;
};

/** 在段落頁點一句後，設為本週的起點或終點（頁行由資料庫決定，不信任客戶端）。 */
export async function setWeeklyBoundary(
  pool: Pool,
  actor: Actor,
  classId: number,
  input: { scripture: unknown; segment: unknown; n: unknown; which: unknown },
): Promise<OpResult> {
  const code = clean(input.scripture);
  const segId = clean(input.segment);
  const n = toInt(input.n);
  const which = input.which;
  if (!code || !segId || n === null || (which !== 'start' && which !== 'end')) {
    return { ok: false, status: 400, message: '請指定經典、段、句序號，以及要設為起點或終點。' };
  }
  return run(pool, async (db) => {
    await lockActiveClass(db, classId);
    const scId = await scriptureInScope(db, classId, code);
    const sent = await findSentence(db, scId, segId, n);
    if (!sent) throw new OpError(400, '找不到這一句，請重新整理頁面後再試。');
    const { range, notes } = await applyPoints(
      db,
      actor,
      classId,
      code,
      scId,
      which === 'start' ? { start: sent } : { end: sent },
    );
    const text = `本週研討：${rangeLabel(range)}`;
    return {
      ok: true as const,
      kind: 'ok' as const,
      message: [text, ...notes].join('　'),
      range,
    };
  });
}

/** 後台輸入「頁-行」設定起點與（或）終點：伺服器解析成句並回報解析結果。 */
export async function setWeeklyTyped(
  pool: Pool,
  actor: Actor,
  classId: number,
  input: { scripture: unknown; start: unknown; end: unknown },
): Promise<OpResult> {
  const code = clean(input.scripture);
  const rawStart = clean(input.start);
  const rawEnd = clean(input.end);
  if (!code) return { ok: false, status: 400, message: '請選擇經典。' };
  if (!rawStart && !rawEnd) {
    return { ok: false, status: 400, message: '請輸入起點或終點（頁-行，例如 5-4）。' };
  }
  // 錯誤訊息裡回顯輸入時只留前 12 個字（訊息有長度上限，也避免回顯一大串任意文字）
  const echo = (raw: string) => {
    const chars = [...raw];
    return chars.length > 12 ? `${chars.slice(0, 12).join('')}…` : raw;
  };
  const bad = (raw: string, name: string): OpResult => ({
    ok: false,
    status: 400,
    message: `${name}「${echo(raw)}」不是正確的頁-行；請輸入像 5-4 的格式（第 5 頁第 4 行，行為 1 至 13；P.175、230、285、290 為 1 至 14）。`,
  });
  const ps = rawStart ? parseTypedLine(rawStart) : null;
  const pe = rawEnd ? parseTypedLine(rawEnd) : null;
  if (rawStart && !ps) return bad(rawStart, '起點');
  if (rawEnd && !pe) return bad(rawEnd, '終點');
  return run(pool, async (db) => {
    await lockActiveClass(db, classId);
    const scId = await scriptureInScope(db, classId, code);
    const find = async (p: { page: number; line: number }, which: 'start' | 'end') => {
      const r = await resolveLine(db, scId, p.page, p.line, which);
      if ('found' in r) return r.found;
      if (r.missing === 'before-first') {
        throw new OpError(
          400,
          `P${p.page}-L${p.line} 在第 ${p.page} 頁第一句（P${r.first.page}-L${r.first.line}）之前，找不到可當${which === 'start' ? '起' : '終'}點的句子；請改輸入第一句或之後的行。`,
        );
      }
      throw new OpError(
        400,
        `找不到第 ${p.page} 頁的原文，請確認頁碼（本經典有原文的頁才能設定）。`,
      );
    };
    const start = ps ? await find(ps, 'start') : undefined;
    const end = pe ? await find(pe, 'end') : undefined;
    const { range, notes } = await applyPoints(
      db,
      actor,
      classId,
      code,
      scId,
      {
        ...(start ? { start } : {}),
        ...(end ? { end } : {}),
      },
      { typed: { start: rawStart || null, end: rawEnd || null } },
    );
    // 訊息會放進 cookie（上限 240 字）：重要的說明（舊終點已清除、起點已改）放在前面，
    // 回報輸入用正規化的 P頁-L行、句首只留約 15 字，這樣就算被截斷也只會截到句首
    const shown = (name: string, typed: { page: number; line: number }, s: SentenceRow) =>
      `${name}輸入 P${typed.page}-L${typed.line} → 解析為 ${pointLabel(s)}「${[...s.excerpt].slice(0, 15).join('')}…」`;
    const parts = [`已設定本週研討：${rangeLabel(range)}`, ...notes];
    if (start && ps) parts.push(shown('起點', ps, start));
    if (end && pe) parts.push(shown('終點', pe, end));
    return { ok: true as const, kind: 'ok' as const, message: parts.join('。'), range };
  });
}
