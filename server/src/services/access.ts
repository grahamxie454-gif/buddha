import type { FastifyRequest } from 'fastify';
import type pg from 'pg';
import { listLayers, type LayerRow } from '../db/queries/books.js';
import { listClassLayerIds, type PortalClass } from '../db/queries/portal.js';

type Db = Pick<pg.Pool, 'query'>;

/** 登入者；訪客為 null。 */
export interface Viewer {
  id: number;
  email?: string;
  displayName: string;
  isOwner: boolean;
  /** 至少是一個未封存班級的班長（後台入口） */
  isLeader: boolean;
  /** 表單與 fetch 用的 CSRF 權杖 */
  csrfToken?: string;
  /** 所屬、未封存的班級與角色（/api/me 與後台守衛使用） */
  classes?: PortalClass[];
  /** 所屬、未封存班級研讀的經典 id（可讀非公開經典的依據） */
  classScriptureIds?: number[];
}

export type GetViewer = (req: FastifyRequest) => Promise<Viewer | null>;

/** 經典是否可被此人閱讀（架構 §5.2）：公開、站主，或所屬班級研讀它。 */
export function canReadScripture(
  scripture: { id?: number; isPublic: boolean },
  viewer: Viewer | null,
): boolean {
  if (scripture.isPublic || viewer?.isOwner === true) return true;
  return scripture.id !== undefined && viewer?.classScriptureIds?.includes(scripture.id) === true;
}

export interface VisibleLayers {
  /** 原文層（左欄）；永遠顯示，不受可見設定影響 */
  yuanwen: LayerRow | null;
  /** 右欄分頁的層，依 sort_order */
  others: LayerRow[];
}

/**
 * 此人在某經典看得到哪些層（架構 §5.2、ADR 0035）。
 * - 訪客：啟用且 is_public_default 的層。
 * - 站主：全部啟用的層（不受班級設定影響）。
 * - 登入成員：目前選定班級在 class_layers 勾選的層（仍須啟用）；該班對此經典沒有任何勾選，
 *   或沒有班級 → 同訪客預設。
 * 未被允許的層不會出現在回傳值，呼叫端因此不會把它的內容放進 HTML。
 */
export async function visibleLayers(
  db: Db,
  scriptureId: number,
  viewer: Viewer | null,
  classId: number | null = null,
): Promise<VisibleLayers> {
  const all = await listLayers(db, scriptureId);
  const yuanwen = all.find((l) => l.kind === 'yuanwen') ?? null;
  const enabledOthers = all.filter((l) => l.kind !== 'yuanwen' && l.isEnabled);
  if (viewer?.isOwner === true) return { yuanwen, others: enabledOthers };
  if (viewer && classId !== null) {
    const chosen = await listClassLayerIds(db, classId, scriptureId);
    if (chosen.length > 0) {
      const set = new Set(chosen);
      return { yuanwen, others: enabledOthers.filter((l) => set.has(l.id)) };
    }
  }
  return { yuanwen, others: enabledOthers.filter((l) => l.isPublicDefault) };
}
