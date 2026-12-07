import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startAdminEnv, type AdminEnv } from '../helpers/adminEnv.js';

/** 找不到的網址（含不存在的 /static/ 檔案）回正常的 404 頁，且伺服器日誌沒有錯誤。 */
let h: AdminEnv;
const logs: string[] = [];

beforeAll(async () => {
  h = await startAdminEnv({ logStream: { write: (m: string) => void logs.push(m) } });
});
afterAll(async () => {
  await h.close();
});

describe('404', () => {
  it.each(['/static/js/doesnotexist.js', '/nope/', '/api/nope'])(
    '%s：回 404，日誌沒有錯誤或警告',
    async (url) => {
      logs.length = 0;
      const r = await h.env.browser().get(url);
      expect(r.statusCode).toBe(404);
      const bad = logs.filter((l) => /"level":(40|50)/.test(l));
      expect(bad.join('\n')).toBe('');
    },
  );
});
