import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** 32 位元組（256 位元）隨機權杖，base64url 編碼。 */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** 資料庫只存 SHA-256；權杖本身是高熵隨機值，不需要加鹽或慢雜湊。 */
export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

/** 常數時間字串比較（長度不同直接回 false）。 */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

const isHttps = (baseUrl: string) => baseUrl.startsWith('https://');

/** 生產（https）用 __Host- 前綴：強制 Secure、Path=/、無 Domain（架構 §5.4）。 */
export function sessionCookieName(baseUrl: string): string {
  return isHttps(baseUrl) ? '__Host-sid' : 'sid';
}

/** OIDC 交易（state、nonce、PKCE）暫存 cookie 名稱。 */
export function txCookieName(baseUrl: string): string {
  return isHttps(baseUrl) ? '__Host-oauth_tx' : 'oauth_tx';
}
