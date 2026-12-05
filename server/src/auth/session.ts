import type pg from 'pg';
import { listClassScriptureIdsOf, listClassesOf } from '../db/queries/portal.js';
import type { Viewer } from '../services/access.js';
import { hashToken, newToken } from './tokens.js';

type Db = Pick<pg.Pool, 'query'>;

export interface CreatedSession {
  /** 放進 cookie 的明文權杖；資料庫只存其 SHA-256 */
  token: string;
  csrfToken: string;
  expiresAt: Date;
}

/** 建立 session（登入成功後；也供整合測試直接取得 cookie）。 */
export async function createSession(
  db: Db,
  userId: number,
  opts: { ttlDays: number; userAgent?: string | undefined },
): Promise<CreatedSession> {
  const token = newToken();
  const csrfToken = newToken();
  const { rows } = await db.query<{ expires_at: Date }>(
    `INSERT INTO sessions (id_hash, user_id, csrf_token, expires_at, user_agent)
     VALUES ($1, $2, $3, now() + make_interval(days => $4::int), $5)
     RETURNING expires_at`,
    [hashToken(token), userId, csrfToken, opts.ttlDays, opts.userAgent?.slice(0, 300) ?? null],
  );
  // 順手清掉已過期的 session（索引在 expires_at）
  await db.query(`DELETE FROM sessions WHERE expires_at < now()`);
  return { token, csrfToken, expiresAt: rows[0]!.expires_at };
}

export interface LoadedSession {
  viewer: Viewer;
  /** 本次請求把到期日往後延了（需重送 cookie 讓瀏覽器端同步延長） */
  extended: boolean;
}

interface SessionRow {
  csrf_token: string;
  id: string;
  email: string;
  display_name: string;
  is_owner: boolean;
  is_leader: boolean;
}

/**
 * 依 cookie 權杖找出有效 session 與使用者。找不到、已過期、使用者被停用都回 null（視為訪客）。
 * 滑動到期：距上次更新超過一天才寫資料庫（每日最多一次）。
 */
export async function loadSession(
  db: Db,
  token: string,
  ttlDays: number,
): Promise<LoadedSession | null> {
  const idHash = hashToken(token);
  const { rows } = await db.query<SessionRow>(
    `SELECT s.csrf_token, u.id, u.email::text AS email, u.display_name, u.is_owner,
            EXISTS (SELECT 1 FROM class_members m JOIN classes c ON c.id = m.class_id
                     WHERE m.user_id = u.id AND m.role = 'leader' AND c.archived_at IS NULL) AS is_leader
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id_hash = $1 AND s.expires_at > now() AND u.status = 'active'`,
    [idHash],
  );
  const r = rows[0];
  if (!r) return null;
  const upd = await db.query(
    `UPDATE sessions SET last_seen_at = now(), expires_at = now() + make_interval(days => $2::int)
      WHERE id_hash = $1 AND last_seen_at < now() - interval '1 day'`,
    [idHash, ttlDays],
  );
  const userId = Number(r.id);
  const [classes, classScriptureIds] = await Promise.all([
    listClassesOf(db, userId),
    listClassScriptureIdsOf(db, userId),
  ]);
  return {
    extended: upd.rowCount === 1,
    viewer: {
      id: userId,
      email: r.email,
      displayName: r.display_name,
      isOwner: r.is_owner,
      isLeader: r.is_leader,
      csrfToken: r.csrf_token,
      classes,
      classScriptureIds,
    },
  };
}

export async function destroySession(db: Db, token: string): Promise<void> {
  await db.query(`DELETE FROM sessions WHERE id_hash = $1`, [hashToken(token)]);
}

/** 停用使用者時清除其所有 session。 */
export async function destroyUserSessions(db: Db, userId: number): Promise<void> {
  await db.query(`DELETE FROM sessions WHERE user_id = $1`, [userId]);
}
