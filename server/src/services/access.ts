import type { FastifyRequest } from 'fastify';
import type pg from 'pg';
import { listLayers, type LayerRow } from '../db/queries/books.js';

type Db = Pick<pg.Pool, 'query'>;

/** 登入者（M4 起才會有值）。M3 只有訪客。 */
export interface Viewer {
  id: number;
  displayName: string;
  isOwner: boolean;
  /** 至少是一個未封存班級的班長（後台入口） */
  isLeader: boolean;
  /** 表單與 fetch 用的 CSRF 權杖 */
  csrfToken?: string;
}

export type GetViewer = (req: FastifyRequest) => Promise<Viewer | null>;

/**
 * 取得目前使用者。M3 尚無登入，一律為訪客（null）。
 * M4 會以 session 取代這個預設實作；路由與畫面只依賴 GetViewer，不必修改。
 */
export const getViewer: GetViewer = async () => null;

/** 經典是否可被此人閱讀（架構 §5.2；M3 只需處理「公開」與站主）。 */
export function canReadScripture(scripture: { isPublic: boolean }, viewer: Viewer | null): boolean {
  return scripture.isPublic || viewer?.isOwner === true;
}

export interface VisibleLayers {
  /** 原文層（左欄）；永遠顯示，不受可見設定影響 */
  yuanwen: LayerRow | null;
  /** 右欄分頁的層，依 sort_order */
  others: LayerRow[];
}

/**
 * 此人在某經典看得到哪些層（架構 §5.2）。
 * - 訪客：啟用且 is_public_default 的層。
 * - 站主：全部啟用的層。
 * - 登入成員依班級設定（M6）：目前尚無班級設定，先同訪客預設。
 */
export async function visibleLayers(
  db: Db,
  scriptureId: number,
  viewer: Viewer | null,
): Promise<VisibleLayers> {
  const all = await listLayers(db, scriptureId);
  const yuanwen = all.find((l) => l.kind === 'yuanwen') ?? null;
  const others = all.filter(
    (l) => l.kind !== 'yuanwen' && l.isEnabled && (viewer?.isOwner === true || l.isPublicDefault),
  );
  return { yuanwen, others };
}
