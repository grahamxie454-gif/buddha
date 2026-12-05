import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMAILS, startAdminEnv, type AdminEnv } from '../helpers/adminEnv.js';

/** 邀請連結權杖不可寫進 app 日誌（ADR 0051）。 */
let h: AdminEnv;
const logs: string[] = [];

beforeAll(async () => {
  h = await startAdminEnv({ logStream: { write: (m: string) => void logs.push(m) } });
});
afterAll(async () => {
  await h.close();
});

describe('日誌遮蔽', () => {
  it('請求 /join/<權杖> 時日誌只留 /join/:token，不含權杖', async () => {
    const token = 'SECRETTOKENabcdefghijklmnopqrstuvwxyz0123456';
    logs.length = 0;
    const s = await h.login(EMAILS.leaderA);
    logs.length = 0;
    const res = await s.get(`/join/${token}`);
    expect(res.statusCode).toBe(410);
    const joined = logs.join('\n');
    expect(joined).toContain('/join/:token');
    expect(joined).not.toContain(token);
  });
});
