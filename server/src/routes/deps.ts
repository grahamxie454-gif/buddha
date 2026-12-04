import type pg from 'pg';
import type { CatalogStore } from '../services/catalogStore.js';
import type { GetViewer } from '../services/access.js';

/** 路由共用的相依：資料庫、經典目錄快取、取得目前使用者、對外網址。 */
export interface RouteDeps {
  pool: Pick<pg.Pool, 'query' | 'connect'>;
  catalog: CatalogStore;
  getViewer: GetViewer;
  /** BASE_URL（無結尾斜線） */
  baseUrl: string;
}
