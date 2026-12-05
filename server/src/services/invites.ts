import type pg from 'pg';
import { newToken } from '../auth/tokens.js';
import { defaultDisplayName, type UserRow } from '../db/queries/users.js';
import { withTx, type TxClient } from '../db/tx.js';
import type { OidcIdentity } from '../auth/oidc.js';
import { writeAudit } from './audit.js';

/**
 * 班級邀請連結（ADR 0051）。
 * - 成員連結：7 天內不限人數；班長連結：單次使用、7 天內有效，只有站主能產生。
 * - 使用時以 FOR UPDATE 鎖住該筆邀請，驗證與寫入在同一交易內，同時兩人用班長連結只有一人成功。
 */

type Db = Pick<pg.Pool, 'query'>;

export const INVITE_TTL_DAYS = 7;
export type InviteRole = 'member' | 'leader';

/** ok 以外的狀態對訪客一律顯示同一句「連結已失效」，不透露原因。 */
export type InviteState = 'ok' | 'expired' | 'revoked' | 'used' | 'archived' | 'missing';

export interface InviteRow {
  id: number;
  classId: number;
  className: string;
  role: InviteRole;
  token: string;
  createdAt: Date;
  expiresAt: Date;
  useCount: number;
  state: InviteState;
}

interface Raw {
  id: string;
  class_id: string;
  class_name: string;
  archived_at: Date | null;
  role: InviteRole;
  token: string;
  created_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
  use_count: number;
  used_at: Date | null;
  now: Date;
}

const SELECT = `SELECT i.id, i.class_id, c.name AS class_name, c.archived_at, i.role, i.token, i.created_at,
                       i.expires_at, i.revoked_at, i.use_count, i.used_at, now() AS now
                  FROM class_invites i JOIN classes c ON c.id = i.class_id`;

function map(r: Raw): InviteRow {
  let state: InviteState = 'ok';
  if (r.revoked_at) state = 'revoked';
  else if (r.archived_at) state = 'archived';
  else if (r.expires_at <= r.now) state = 'expired';
  else if (r.role === 'leader' && r.used_at) state = 'used';
  return {
    id: Number(r.id),
    classId: Number(r.class_id),
    className: r.class_name,
    role: r.role,
    token: r.token,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    useCount: r.use_count,
    state,
  };
}

/** 權杖格式（newToken 產生 43 字元 base64url）；格式不對的值不查資料庫。 */
export const isInviteToken = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9_-]{32,64}$/.test(v);

export async function peekInvite(db: Db, token: string): Promise<InviteRow | null> {
  if (!isInviteToken(token)) return null;
  const { rows } = await db.query<Raw>(`${SELECT} WHERE i.token = $1`, [token]);
  return rows[0] ? map(rows[0]) : null;
}

/** 後台顯示：目前有效的連結（未作廢、未過期；班長連結未用過）。 */
export async function listActiveInvites(db: Db, classId: number): Promise<InviteRow[]> {
  const { rows } = await db.query<Raw>(
    `${SELECT} WHERE i.class_id = $1 AND i.revoked_at IS NULL AND i.expires_at > now()
        AND (i.role = 'member' OR i.used_at IS NULL) ORDER BY i.role, i.id DESC`,
    [classId],
  );
  return rows.map(map).filter((i) => i.state === 'ok');
}

export function newInviteToken(): string {
  return newToken();
}

async function lockInvite(db: TxClient, token: string): Promise<InviteRow | null> {
  if (!isInviteToken(token)) return null;
  const { rows } = await db.query<Raw>(`${SELECT} WHERE i.token = $1 FOR UPDATE OF i`, [token]);
  return rows[0] ? map(rows[0]) : null;
}

export type JoinResult =
  | { ok: true; classId: number; className: string; role: InviteRole; changed: boolean }
  | { ok: false; reason: InviteState };

/** 在已鎖住邀請的交易內，把 userId 加入班級（或升為班長）並寫紀錄。 */
async function applyInvite(
  db: TxClient,
  user: { id: number; label: string },
  inv: InviteRow,
  via: 'join' | 'register',
): Promise<JoinResult> {
  const { rows } = await db.query<{ role: InviteRole }>(
    `SELECT role FROM class_members WHERE class_id = $1 AND user_id = $2 FOR UPDATE`,
    [inv.classId, user.id],
  );
  const current = rows[0]?.role ?? null;
  const done = (changed: boolean): JoinResult => ({
    ok: true,
    classId: inv.classId,
    className: inv.className,
    role: inv.role,
    changed,
  });

  // 已經是該角色（或班長用成員連結）：不加人、不消耗連結
  if (current === inv.role || current === 'leader') return done(false);

  if (current === null) {
    await db.query(
      `INSERT INTO class_members (class_id, user_id, role, added_by) VALUES ($1, $2, $3, NULL)`,
      [inv.classId, user.id, inv.role],
    );
  } else {
    await db.query(
      `UPDATE class_members SET role = 'leader' WHERE class_id = $1 AND user_id = $2`,
      [inv.classId, user.id],
    );
  }
  await db.query(
    `UPDATE class_invites SET use_count = use_count + 1, used_at = now(), used_by = $2 WHERE id = $1`,
    [inv.id, user.id],
  );
  await writeAudit(db, {
    actorId: user.id,
    actorLabel: user.label,
    action: 'invite.use',
    targetType: 'class',
    targetId: inv.classId,
    classId: inv.classId,
    detail: { inviteId: inv.id, role: inv.role, via, before: current },
  });
  return done(true);
}

/** 已登入的使用者用連結加入。 */
export async function joinWithInvite(
  pool: Pick<pg.Pool, 'connect'>,
  user: { id: number; label: string },
  token: string,
): Promise<JoinResult> {
  return withTx(pool, async (db) => {
    const inv = await lockInvite(db, token);
    if (!inv) return { ok: false, reason: 'missing' };
    if (inv.state !== 'ok') return { ok: false, reason: inv.state };
    return applyInvite(db, user, inv, 'join');
  });
}

export type RegisterResult =
  | { ok: true; user: UserRow; join: Extract<JoinResult, { ok: true }> }
  | { ok: false; reason: InviteState };

/**
 * 名單裡還沒有這個 Google 帳號：以有效的邀請建立使用者（email 已驗證才會呼叫）並加入班級，同一交易。
 * email 已存在（同時另一個請求建立了）時丟出 23505，由呼叫端改走一般登入。
 */
export async function registerWithInvite(
  pool: Pick<pg.Pool, 'connect'>,
  identity: OidcIdentity & { email: string },
  token: string,
): Promise<RegisterResult> {
  return withTx(pool, async (db) => {
    const inv = await lockInvite(db, token);
    if (!inv) return { ok: false, reason: 'missing' };
    if (inv.state !== 'ok') return { ok: false, reason: inv.state };
    const email = identity.email.trim();
    const name = (identity.name?.trim() || defaultDisplayName(email)).slice(0, 100);
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO users (email, google_sub, display_name) VALUES ($1, $2, $3) RETURNING id`,
      [email, identity.sub, name],
    );
    const id = Number(rows[0]!.id);
    await writeAudit(db, {
      actorId: id,
      actorLabel: email,
      action: 'user.register',
      targetType: 'user',
      targetId: id,
      classId: inv.classId,
      detail: {
        via: 'invite',
        inviteId: inv.id,
        role: inv.role,
        after: { email, displayName: name },
      },
    });
    const join = await applyInvite(db, { id, label: email }, inv, 'register');
    if (!join.ok) throw new Error('註冊後加入班級失敗');
    return {
      ok: true,
      user: {
        id,
        email,
        googleSub: identity.sub,
        displayName: name,
        status: 'active',
        isOwner: false,
      },
      join,
    };
  });
}
