import type pg from 'pg';
import { z } from 'zod';
import { defaultDisplayName, findUserByEmail, type UserRow } from '../db/queries/users.js';
import { writeAudit } from './audit.js';

export const emailSchema = z.email().max(254);

export interface AddUserResult {
  user: UserRow;
  created: boolean;
  nameChanged: boolean;
}

/**
 * 新增登入名單內的使用者（CLI 與第 6 里程碑後台共用）。
 * 已在名單內則不重複建立；若另外給了名稱則更新顯示名稱。操作紀錄寫入 audit_log。
 */
export async function addUser(
  pool: pg.Pool,
  input: { email: string; name?: string | undefined; actorLabel: string },
): Promise<AddUserResult> {
  const email = emailSchema.parse(input.email.trim());
  const name = input.name?.trim() || undefined;
  if (name && name.length > 100) throw new Error('顯示名稱不可超過 100 字');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await findUserByEmail(client, email);
    let result: AddUserResult;
    if (existing) {
      const nameChanged = name !== undefined && name !== existing.displayName;
      if (nameChanged) {
        await client.query(`UPDATE users SET display_name = $2 WHERE id = $1`, [existing.id, name]);
        await writeAudit(client, {
          actorId: null,
          actorLabel: input.actorLabel,
          action: 'user.rename',
          targetType: 'user',
          targetId: existing.id,
          detail: { from: existing.displayName, to: name },
        });
      }
      result = {
        user: { ...existing, displayName: nameChanged ? name! : existing.displayName },
        created: false,
        nameChanged,
      };
    } else {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO users (email, display_name) VALUES ($1, $2) RETURNING id`,
        [email, name ?? defaultDisplayName(email)],
      );
      const id = Number(rows[0]!.id);
      await writeAudit(client, {
        actorId: null,
        actorLabel: input.actorLabel,
        action: 'user.add',
        targetType: 'user',
        targetId: id,
        detail: { email },
      });
      const user = (await findUserByEmail(client, email))!;
      result = { user, created: true, nameChanged: false };
    }
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * 指定站主：全站只有一位（唯一索引 one_owner）。先降級舊站主再升級新的，同一交易內完成；
 * 新站主若不在名單內就建立，若被停用就恢復。已經是站主且啟用中則什麼都不做（冪等，不寫紀錄）。
 * 取得 advisory lock 避免兩個程序同時啟動時互相衝突。
 */
export async function setOwner(
  pool: pg.Pool,
  email: string,
  actorLabel: string,
): Promise<{ changed: boolean; user: UserRow }> {
  const addr = emailSchema.parse(email.trim());
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [7_203_002]);
    const current = await findUserByEmail(client, addr);
    if (current?.isOwner && current.status === 'active') {
      await client.query('COMMIT');
      return { changed: false, user: current };
    }
    const { rows: prev } = await client.query<{ id: string; email: string }>(
      `UPDATE users SET is_owner = false WHERE is_owner RETURNING id, email::text AS email`,
    );
    if (current) {
      await client.query(`UPDATE users SET is_owner = true, status = 'active' WHERE id = $1`, [
        current.id,
      ]);
    } else {
      await client.query(
        `INSERT INTO users (email, display_name, is_owner) VALUES ($1, $2, true)`,
        [addr, defaultDisplayName(addr)],
      );
    }
    const user = (await findUserByEmail(client, addr))!;
    await writeAudit(client, {
      actorId: null,
      actorLabel,
      action: 'owner.set',
      targetType: 'user',
      targetId: user.id,
      detail: { email: addr, previousOwner: prev[0]?.email ?? null },
    });
    await client.query('COMMIT');
    return { changed: true, user };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
