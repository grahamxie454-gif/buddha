import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** server/ 目錄。src/db 與 dist/db 的相對位置相同，所以兩種執行方式都適用。 */
export const SERVER_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const MIGRATIONS_DIR = resolve(SERVER_ROOT, 'migrations');
export const PUBLIC_DIR = resolve(SERVER_ROOT, 'public');
/** 既有的心經靜態頁（repo 根目錄的 heartsutra/；容器內為 /app/heartsutra）。 */
export const HEARTSUTRA_DIR = resolve(SERVER_ROOT, '..', 'heartsutra');
