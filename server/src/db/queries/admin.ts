import type pg from 'pg';
import type { WeeklyRange } from '../../services/weekly.js';
import { listWeeklyOfClass } from './weekly.js';

type Db = Pick<pg.Pool, 'query'>;

export interface AdminUserRow {
  id: number;
  email: string;
  displayName: string;
  status: 'active' | 'disabled';
  isOwner: boolean;
  lastLoginAt: Date | null;
  classNames: string[];
}

export async function listUsersForAdmin(db: Db): Promise<AdminUserRow[]> {
  const { rows } = await db.query<{
    id: string;
    email: string;
    display_name: string;
    status: 'active' | 'disabled';
    is_owner: boolean;
    last_login_at: Date | null;
    classes: string[] | null;
  }>(
    `SELECT u.id, u.email::text AS email, u.display_name, u.status, u.is_owner, u.last_login_at,
            (SELECT array_agg(c.name ORDER BY c.id) FROM class_members m
               JOIN classes c ON c.id = m.class_id AND c.archived_at IS NULL
              WHERE m.user_id = u.id) AS classes
       FROM users u ORDER BY u.id`,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    email: r.email,
    displayName: r.display_name,
    status: r.status,
    isOwner: r.is_owner,
    lastLoginAt: r.last_login_at,
    classNames: r.classes ?? [],
  }));
}

export interface ClassRow {
  id: number;
  name: string;
  archived: boolean;
  createdAt: Date;
}

interface RawClass {
  id: string;
  name: string;
  archived_at: Date | null;
  created_at: Date;
}
const mapClass = (r: RawClass): ClassRow => ({
  id: Number(r.id),
  name: r.name,
  archived: r.archived_at !== null,
  createdAt: r.created_at,
});

export async function getClass(db: Db, id: number): Promise<ClassRow | null> {
  const { rows } = await db.query<RawClass>(
    `SELECT id, name, archived_at, created_at FROM classes WHERE id = $1`,
    [id],
  );
  return rows[0] ? mapClass(rows[0]) : null;
}

export interface ClassListItem extends ClassRow {
  memberCount: number;
  leaderNames: string[];
}

/** 班級列表；ids 給定時只列這些班（班長），否則全部（站主，含已封存）。 */
export async function listClassesForAdmin(db: Db, ids?: number[]): Promise<ClassListItem[]> {
  const { rows } = await db.query<RawClass & { n: string; leaders: string[] | null }>(
    `SELECT c.id, c.name, c.archived_at, c.created_at,
            (SELECT count(*) FROM class_members m WHERE m.class_id = c.id) AS n,
            (SELECT array_agg(u.display_name ORDER BY u.id) FROM class_members m
               JOIN users u ON u.id = m.user_id
              WHERE m.class_id = c.id AND m.role = 'leader') AS leaders
       FROM classes c
      WHERE ($1::bigint[] IS NULL OR c.id = ANY($1::bigint[]))
      ORDER BY (c.archived_at IS NOT NULL), c.id`,
    [ids ?? null],
  );
  return rows.map((r) => ({
    ...mapClass(r),
    memberCount: Number(r.n),
    leaderNames: r.leaders ?? [],
  }));
}

export interface MemberRow {
  userId: number;
  email: string;
  displayName: string;
  role: 'member' | 'leader';
  status: 'active' | 'disabled';
  addedAt: Date;
}

export async function listMembers(db: Db, classId: number): Promise<MemberRow[]> {
  const { rows } = await db.query<{
    id: string;
    email: string;
    display_name: string;
    role: 'member' | 'leader';
    status: 'active' | 'disabled';
    added_at: Date;
  }>(
    `SELECT u.id, u.email::text AS email, u.display_name, m.role, u.status, m.added_at
       FROM class_members m JOIN users u ON u.id = m.user_id
      WHERE m.class_id = $1
      ORDER BY (m.role = 'leader') DESC, m.added_at, u.id`,
    [classId],
  );
  return rows.map((r) => ({
    userId: Number(r.id),
    email: r.email,
    displayName: r.display_name,
    role: r.role,
    status: r.status,
    addedAt: r.added_at,
  }));
}

export interface BookChoice {
  scriptureId: number;
  code: string;
  title: string;
  isPublic: boolean;
  selected: boolean;
  layers: Array<{ id: number; code: string; label: string; kind: string; selected: boolean }>;
}

/** 站主的「研讀書本」表單資料：所有經典與其層，標出該班目前的勾選。 */
export async function listBookChoices(db: Db, classId: number): Promise<BookChoice[]> {
  const [sc, ly, cs, cl] = await Promise.all([
    db.query<{ id: string; code: string; title: string; is_public: boolean }>(
      `SELECT id, code, title, is_public FROM scriptures ORDER BY sort_order, id`,
    ),
    db.query<{ id: string; scripture_id: string; code: string; label: string; kind: string }>(
      `SELECT id, scripture_id, code, label, kind FROM layers ORDER BY sort_order, id`,
    ),
    db.query<{ scripture_id: string }>(
      `SELECT scripture_id FROM class_scriptures WHERE class_id = $1`,
      [classId],
    ),
    db.query<{ layer_id: string }>(`SELECT layer_id FROM class_layers WHERE class_id = $1`, [
      classId,
    ]),
  ]);
  const chosenSc = new Set(cs.rows.map((r) => Number(r.scripture_id)));
  const chosenLy = new Set(cl.rows.map((r) => Number(r.layer_id)));
  return sc.rows.map((s) => ({
    scriptureId: Number(s.id),
    code: s.code,
    title: s.title,
    isPublic: s.is_public,
    selected: chosenSc.has(Number(s.id)),
    layers: ly.rows
      .filter((l) => Number(l.scripture_id) === Number(s.id))
      .map((l) => ({
        id: Number(l.id),
        code: l.code,
        label: l.label,
        kind: l.kind,
        selected: chosenLy.has(Number(l.id)),
      })),
  }));
}

/** 班級研讀的經典（代號與名稱）與各自目前的本週研討範圍。 */
export async function listClassScriptureWeekly(
  db: Db,
  classId: number,
): Promise<Array<{ code: string; title: string; weekly: WeeklyRange | null }>> {
  const { rows } = await db.query<{ code: string; title: string }>(
    `SELECT s.code, s.title
       FROM class_scriptures cs JOIN scriptures s ON s.id = cs.scripture_id
      WHERE cs.class_id = $1
      ORDER BY s.sort_order, s.id`,
    [classId],
  );
  const weekly = new Map((await listWeeklyOfClass(db, classId)).map((w) => [w.scriptureCode, w]));
  return rows.map((r) => ({ code: r.code, title: r.title, weekly: weekly.get(r.code) ?? null }));
}

export interface AuditRow {
  id: number;
  at: Date;
  actorLabel: string;
  action: string;
  targetType: string;
  targetId: string | null;
  classId: number | null;
  className: string | null;
  detail: unknown;
}

export interface AuditFilter {
  classId?: number | undefined;
  actorId?: number | undefined;
  limit: number;
  offset: number;
}

export async function listAudit(db: Db, f: AuditFilter): Promise<AuditRow[]> {
  const { rows } = await db.query<{
    id: string;
    at: Date;
    actor_label: string;
    action: string;
    target_type: string;
    target_id: string | null;
    class_id: string | null;
    class_name: string | null;
    detail: unknown;
  }>(
    `SELECT a.id, a.at, a.actor_label, a.action, a.target_type, a.target_id, a.class_id,
            c.name AS class_name, a.detail
       FROM audit_log a LEFT JOIN classes c ON c.id = a.class_id
      WHERE ($1::bigint IS NULL OR a.class_id = $1) AND ($2::bigint IS NULL OR a.actor_id = $2)
      ORDER BY a.at DESC, a.id DESC
      LIMIT $3 OFFSET $4`,
    [f.classId ?? null, f.actorId ?? null, f.limit, f.offset],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    at: r.at,
    actorLabel: r.actor_label,
    action: r.action,
    targetType: r.target_type,
    targetId: r.target_id,
    classId: r.class_id === null ? null : Number(r.class_id),
    className: r.class_name,
    detail: r.detail,
  }));
}

/** 篩選用：曾經留下紀錄的操作者。 */
export async function listAuditActors(db: Db): Promise<Array<{ id: number; label: string }>> {
  const { rows } = await db.query<{ id: string; label: string }>(
    `SELECT a.actor_id AS id, u.display_name || '（' || u.email::text || '）' AS label
       FROM (SELECT DISTINCT actor_id FROM audit_log WHERE actor_id IS NOT NULL) a
       JOIN users u ON u.id = a.actor_id ORDER BY a.actor_id`,
  );
  return rows.map((r) => ({ id: Number(r.id), label: r.label }));
}

export interface BookAdminLayer {
  id: number;
  code: string;
  kind: string;
  label: string;
  sortOrder: number;
  isEnabled: boolean;
  isPublicDefault: boolean;
  adminEdited: boolean;
  sourceTitle: string | null;
  itemCount: number;
}
export interface BookAdminRow {
  id: number;
  code: string;
  title: string;
  shortTitle: string | null;
  sortOrder: number;
  isPublic: boolean;
  adminEdited: boolean;
  importedAt: Date | null;
  segmentCount: number;
  layers: BookAdminLayer[];
}

/** 站主「經書」頁：每部經典與其層，附段數與各層內容筆數。 */
export async function listBooksForAdmin(db: Db): Promise<BookAdminRow[]> {
  const [sc, ly] = await Promise.all([
    db.query<{
      id: string;
      code: string;
      title: string;
      short_title: string | null;
      sort_order: number;
      is_public: boolean;
      admin_edited: boolean;
      imported_at: Date | null;
      segs: string;
    }>(
      `SELECT s.id, s.code, s.title, s.short_title, s.sort_order, s.is_public, s.admin_edited, s.imported_at,
              (SELECT count(*) FROM segments g WHERE g.scripture_id = s.id) AS segs
         FROM scriptures s ORDER BY s.sort_order, s.id`,
    ),
    db.query<{
      id: string;
      scripture_id: string;
      code: string;
      kind: string;
      label: string;
      sort_order: number;
      is_enabled: boolean;
      is_public_default: boolean;
      admin_edited: boolean;
      source_title: string | null;
      items: string;
    }>(
      `SELECT l.id, l.scripture_id, l.code, l.kind, l.label, l.sort_order, l.is_enabled,
              l.is_public_default, l.admin_edited, l.source_title,
              (SELECT count(*) FROM segment_layer_content c WHERE c.layer_id = l.id) AS items
         FROM layers l ORDER BY l.sort_order, l.id`,
    ),
  ]);
  return sc.rows.map((s) => ({
    id: Number(s.id),
    code: s.code,
    title: s.title,
    shortTitle: s.short_title,
    sortOrder: s.sort_order,
    isPublic: s.is_public,
    adminEdited: s.admin_edited,
    importedAt: s.imported_at,
    segmentCount: Number(s.segs),
    layers: ly.rows
      .filter((l) => Number(l.scripture_id) === Number(s.id))
      .map((l) => ({
        id: Number(l.id),
        code: l.code,
        kind: l.kind,
        label: l.label,
        sortOrder: l.sort_order,
        isEnabled: l.is_enabled,
        isPublicDefault: l.is_public_default,
        adminEdited: l.admin_edited,
        sourceTitle: l.source_title,
        itemCount: Number(l.items),
      })),
  }));
}
