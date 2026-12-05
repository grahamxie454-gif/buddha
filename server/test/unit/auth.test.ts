import { describe, expect, it } from 'vitest';
import { loginHref, safeNext } from '../../src/auth/next.js';
import { callbackUrl } from '../../src/auth/oidc.js';
import { hashToken, newToken, sessionCookieName } from '../../src/auth/tokens.js';

describe('callbackUrl（M4-1）', () => {
  it('回呼網址 = BASE_URL + /auth/callback，隨 BASE_URL 改變', () => {
    expect(callbackUrl('https://a.example.ts.net')).toBe('https://a.example.ts.net/auth/callback');
    expect(callbackUrl('https://b.example.com')).toBe('https://b.example.com/auth/callback');
    expect(callbackUrl('http://localhost:3000')).toBe('http://localhost:3000/auth/callback');
  });
});

describe('safeNext：登入後回到的站內路徑（M4-6）', () => {
  it.each([
    ['/', '/'],
    ['/lamrim/', '/lamrim/'],
    ['/lamrim/1.1/?x=1#layer=hezhu', '/lamrim/1.1/?x=1#layer=hezhu'],
    ['/admin', '/admin'],
    // 非 Latin-1 字元要百分比編碼，否則 Location 標頭會丟例外
    ['/中文', '/%E4%B8%AD%E6%96%87'],
    ['/lamrim/?q=廣論', '/lamrim/?q=%E5%BB%A3%E8%AB%96'],
  ])('接受站內路徑 %s', (input, out) => {
    expect(safeNext(input)).toBe(out);
  });

  it.each([
    'https://evil.com',
    'http://evil.com/x',
    '//evil.com',
    '//evil.com/path',
    '/\\evil.com',
    '\\\\evil.com',
    '/\\/evil.com',
    'javascript:alert(1)',
    'evil.com',
    '',
    '/a\nb',
    '/a\r\nLocation: https://evil.com',
    '/%2f%2fevil.com',
    '/auth/login',
    '/auth/logout',
    `/${'a'.repeat(3000)}`,
  ])('拒絕 %j，改回 /', (input) => {
    expect(safeNext(input)).toBe('/');
  });

  it('非字串（陣列、未提供）改回 /', () => {
    expect(safeNext(undefined)).toBe('/');
    expect(safeNext(['/a', '/b'] as unknown as string)).toBe('/');
    expect(safeNext(42 as unknown as string)).toBe('/');
  });

  it('loginHref 將路徑放進 next 參數', () => {
    expect(loginHref('/lamrim/Z1/')).toBe('/auth/login?next=%2Flamrim%2FZ1%2F');
    expect(new URL(loginHref('/admin'), 'http://x').searchParams.get('next')).toBe('/admin');
  });
});

describe('權杖與 cookie 名稱（M4-7）', () => {
  it('隨機權杖 32 位元組（base64url 43 字元），每次不同', () => {
    const a = newToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newToken()).not.toBe(a);
  });

  it('hashToken 為 SHA-256（32 位元組），且不等於明文', () => {
    const h = hashToken('abc');
    expect(h).toBeInstanceOf(Buffer);
    expect(h.toString('hex')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('BASE_URL 為 https 時 cookie 名稱帶 __Host- 前綴，否則不帶', () => {
    expect(sessionCookieName('https://x.ts.net')).toBe('__Host-sid');
    expect(sessionCookieName('http://localhost:3000')).toBe('sid');
  });
});
