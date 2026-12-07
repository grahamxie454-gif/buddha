import type pg from 'pg';

type Db = Pick<pg.Pool, 'query'>;

export interface AuditEntry {
  actorId: number | null;
  /** 當時的名稱或 email；使用者之後被刪除也讀得到 */
  actorLabel: string;
  /** 例如 auth.login、auth.logout、auth.denied、user.add、owner.set */
  action: string;
  targetType: string;
  targetId?: string | number | null;
  classId?: number | null;
  detail?: Record<string, unknown>;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/** 寫一筆操作紀錄（只新增，不更新或刪除；架構 §4）。 */
export async function writeAudit(db: Db, e: AuditEntry): Promise<void> {
  await db.query(
    `INSERT INTO audit_log (actor_id, actor_label, action, target_type, target_id, class_id, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      e.actorId,
      clip(e.actorLabel, 254),
      e.action,
      e.targetType,
      e.targetId === undefined || e.targetId === null ? null : String(e.targetId),
      e.classId ?? null,
      JSON.stringify(e.detail ?? {}),
    ],
  );
}
