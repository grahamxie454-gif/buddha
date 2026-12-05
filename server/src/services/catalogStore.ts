import type pg from 'pg';
import { loadCatalogRows } from '../db/queries/books.js';
import { buildCatalog, type ScriptureCatalog } from './catalog.js';

/**
 * 經典目錄快取：第一次請求某經典時載入並常駐記憶體（約 180 節點）。
 * 找不到的經典不快取（匯入前後啟動順序不同也能運作）；匯入新版後需重啟 app（架構 §9.4）。
 */
export class CatalogStore {
  private readonly cache = new Map<string, Promise<ScriptureCatalog>>();

  constructor(private readonly db: Pick<pg.Pool, 'query'>) {}

  async get(code: string): Promise<ScriptureCatalog | null> {
    let hit = this.cache.get(code);
    if (!hit) {
      const rows = await loadCatalogRows(this.db, code);
      if (!rows) return null;
      hit = Promise.resolve(buildCatalog(rows));
      this.cache.set(code, hit);
    }
    const cached = await hit;
    // 公開與否可由站主隨時調整，不進快取：每次請求讀一個布林值
    const { rows } = await this.db.query<{ is_public: boolean }>(
      'SELECT is_public FROM scriptures WHERE id = $1',
      [cached.scripture.id],
    );
    if (!rows[0]) {
      this.cache.delete(code);
      return null;
    }
    return { ...cached, scripture: { ...cached.scripture, isPublic: rows[0].is_public } };
  }

  clear(): void {
    this.cache.clear();
  }
}
