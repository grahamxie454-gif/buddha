import type pg from 'pg';
import {
  bindGoogleSub,
  defaultDisplayName,
  findUserByEmail,
  findUserBySub,
  setDisplayName,
  type UserRow,
} from '../db/queries/users.js';
import type { OidcIdentity } from '../auth/oidc.js';

type Db = Pick<pg.Pool, 'query'>;

export type DenyReason = 'email_unverified' | 'not_listed' | 'disabled' | 'sub_mismatch';

export type LoginDecision =
  { ok: true; user: UserRow; firstLogin: boolean } | { ok: false; reason: DenyReason };

/**
 * 名單檢查（架構 §5.3 第 3 步；ADR 0022）。名單即 users 表：不在表內不得登入，也不會建立使用者。
 * - 以 google_sub 識別；找不到才以 email（不分大小寫）找名單，並在首次登入綁定 google_sub。
 * - 已綁定其他 google_sub 的名單列：拒絕（可能是帳號被冒用或換了 Google 帳號，由站主處理）。
 * - 停用帳號拒絕。
 */
export async function resolveLogin(db: Db, id: OidcIdentity): Promise<LoginDecision> {
  if (!id.emailVerified) return { ok: false, reason: 'email_unverified' };

  const bySub = await findUserBySub(db, id.sub);
  if (bySub) {
    return bySub.status === 'active'
      ? { ok: true, user: bySub, firstLogin: false }
      : { ok: false, reason: 'disabled' };
  }

  const email = id.email?.trim();
  if (!email) return { ok: false, reason: 'not_listed' };
  const byEmail = await findUserByEmail(db, email);
  if (!byEmail) return { ok: false, reason: 'not_listed' };
  if (byEmail.status !== 'active') return { ok: false, reason: 'disabled' };
  if (byEmail.googleSub !== null) return { ok: false, reason: 'sub_mismatch' };

  let bound: boolean;
  try {
    bound = await bindGoogleSub(db, byEmail.id, id.sub);
  } catch (err) {
    // google_sub 唯一：同時有另一筆請求把這個 sub 綁到別人
    if ((err as { code?: string }).code === '23505') return { ok: false, reason: 'sub_mismatch' };
    throw err;
  }
  if (!bound) return { ok: false, reason: 'sub_mismatch' };

  // 顯示名稱初值取 Google 名稱；站主或 CLI 已指定過的名稱不覆蓋
  let displayName = byEmail.displayName;
  if (id.name && displayName === defaultDisplayName(byEmail.email)) {
    displayName = id.name.slice(0, 100);
    await setDisplayName(db, byEmail.id, displayName);
  }
  return { ok: true, user: { ...byEmail, googleSub: id.sub, displayName }, firstLogin: true };
}
