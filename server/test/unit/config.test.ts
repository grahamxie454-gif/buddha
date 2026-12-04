import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config.js';

const valid = {
  DATABASE_URL: 'postgres://u:p@db:5432/buddha',
  BASE_URL: 'http://localhost:3000',
  SESSION_SECRET: 'a'.repeat(32),
};

describe('loadConfig（M1-3）', () => {
  it('必要變數齊全時回傳含預設值的設定', () => {
    const c = loadConfig({ ...valid });
    expect(c.PORT).toBe(3000);
    expect(c.NODE_ENV).toBe('development');
    expect(c.TEST_LOGIN_ENABLED).toBe(false);
    expect(c.SESSION_TTL_DAYS).toBe(30);
    expect(c.DATA_DIR).toBe('/data');
  });

  it.each(['DATABASE_URL', 'BASE_URL', 'SESSION_SECRET'] as const)(
    '缺少 %s 時失敗並指出變數名稱',
    (name) => {
      const env: Record<string, string | undefined> = { ...valid };
      delete env[name];
      expect(() => loadConfig(env)).toThrowError(ConfigError);
      expect(() => loadConfig(env)).toThrowError(new RegExp(name));
    },
  );

  it('空字串視同未設定', () => {
    expect(() => loadConfig({ ...valid, SESSION_SECRET: '' })).toThrowError(/SESSION_SECRET/);
  });

  it('同時缺少多個時一次列出全部', () => {
    const msg = (() => {
      try {
        loadConfig({});
      } catch (e) {
        return (e as Error).message;
      }
      return '';
    })();
    for (const name of ['DATABASE_URL', 'BASE_URL', 'SESSION_SECRET']) expect(msg).toContain(name);
  });

  it('SESSION_SECRET 少於 32 字元失敗', () => {
    expect(() => loadConfig({ ...valid, SESSION_SECRET: 'short' })).toThrowError(/SESSION_SECRET/);
  });

  it('production 且 TEST_LOGIN_ENABLED=1 時失敗', () => {
    const env = {
      ...valid,
      NODE_ENV: 'production',
      BASE_URL: 'https://example.ts.net',
      TEST_LOGIN_ENABLED: '1',
    };
    expect(() => loadConfig(env)).toThrowError(/TEST_LOGIN_ENABLED/);
  });

  it('非 production 可啟用 TEST_LOGIN_ENABLED', () => {
    const c = loadConfig({ ...valid, NODE_ENV: 'test', TEST_LOGIN_ENABLED: '1' });
    expect(c.TEST_LOGIN_ENABLED).toBe(true);
  });

  it('production 且 BASE_URL 不是 https 時失敗', () => {
    expect(() => loadConfig({ ...valid, NODE_ENV: 'production' })).toThrowError(/BASE_URL/);
  });

  it('production 且 https 的 BASE_URL 通過，並正規化掉結尾斜線', () => {
    const c = loadConfig({ ...valid, NODE_ENV: 'production', BASE_URL: 'https://a.ts.net/' });
    expect(c.BASE_URL).toBe('https://a.ts.net');
  });

  it('DATABASE_URL 不是 postgres 網址時失敗', () => {
    expect(() => loadConfig({ ...valid, DATABASE_URL: 'mysql://x' })).toThrowError(/DATABASE_URL/);
  });

  it('TEST_LOGIN_ENABLED 只接受 0 或 1', () => {
    expect(() => loadConfig({ ...valid, TEST_LOGIN_ENABLED: 'yes' })).toThrowError(
      /TEST_LOGIN_ENABLED/,
    );
  });

  it('錯誤訊息不含祕密值', () => {
    const secret = 'short-secret';
    const dbPassword = 'my-db-password-xyz';
    try {
      loadConfig({
        ...valid,
        SESSION_SECRET: secret,
        DATABASE_URL: `not-a-url-with-${dbPassword}`,
      });
      expect.unreachable();
    } catch (e) {
      const msg = String((e as Error).message);
      expect(msg).toMatch(/SESSION_SECRET/);
      expect(msg).not.toContain(secret);
      expect(msg).not.toContain(dbPassword);
    }
  });

  it('未明確設定 NODE_ENV 時不得啟用測試登入', () => {
    expect(() => loadConfig({ ...valid, TEST_LOGIN_ENABLED: '1' })).toThrowError(/NODE_ENV/);
    expect(() => loadConfig({ ...valid, TEST_LOGIN_ENABLED: '1', NODE_ENV: 'test' })).not.toThrow();
  });
});
