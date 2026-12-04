import type pg from 'pg';

type Db = Pick<pg.Pool, 'query'>;

export interface UserRow {
  id: number;
  email: string;
  googleSub: string | null;
  displayName: string;
  status: 'active' | 'disabled';
  isOwner: boolean;
}

interface Raw {
  id: string;
  email: string;
  google_sub: string | null;
  display_name: string;
  status: 'active' | 'disabled';
  is_owner: boolean;
}

const COLS = 'id, email::text AS email, google_sub, display_name, status, is_owner';

const map = (r: Raw): UserRow => ({
  id: Number(r.id),
  email: r.email,
  googleSub: r.google_sub,
  displayName: r.display_name,
  status: r.status,
  isOwner: r.is_owner,
});

export async function findUserBySub(db: Db, sub: string): Promise<UserRow | null> {
  const { rows } = await db.query<Raw>(`SELECT ${COLS} FROM users WHERE google_sub = $1`, [sub]);
  return rows[0] ? map(rows[0]) : null;
}

/** email 欄位是 citext，比對不分大小寫。 */
export async function findUserByEmail(db: Db, email: string): Promise<UserRow | null> {
  const { rows } = await db.query<Raw>(`SELECT ${COLS} FROM users WHERE email = $1`, [email]);
  return rows[0] ? map(rows[0]) : null;
}

/** 首次登入綁定 google_sub；只在尚未綁定時成功（避免競態覆蓋）。回傳是否綁定成功。 */
export async function bindGoogleSub(db: Db, userId: number, sub: string): Promise<boolean> {
  const r = await db.query(
    `UPDATE users SET google_sub = $2 WHERE id = $1 AND google_sub IS NULL`,
    [userId, sub],
  );
  return r.rowCount === 1;
}

export async function touchLogin(db: Db, userId: number): Promise<void> {
  await db.query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [userId]);
}

export async function setDisplayName(db: Db, userId: number, name: string): Promise<void> {
  await db.query(`UPDATE users SET display_name = $2 WHERE id = $1`, [userId, name]);
}

/** 名單預設顯示名稱：email @ 前面的部分。 */
export function defaultDisplayName(email: string): string {
  return email.split('@')[0] ?? email;
}
