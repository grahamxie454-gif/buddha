const MAX_NEXT_LENGTH = 2000;

/**
 * 登入後要回到的位置。只接受站內絕對路徑；外部網址、協定相對網址（//host）、
 * 反斜線、控制字元、過長、指向 /auth/ 的值一律改回 `/`（防開放轉址）。
 */
export function safeNext(raw: unknown): string {
  if (typeof raw !== 'string' || raw === '' || raw.length > MAX_NEXT_LENGTH) return '/';
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/';
  // 反斜線：部分瀏覽器會把 /\ 當成 //；控制字元與空白可用於標頭注入或繞過
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f\s]/.test(raw)) return '/';
  let url: URL;
  try {
    url = new URL(raw, 'http://site.invalid');
  } catch {
    return '/';
  }
  if (url.origin !== 'http://site.invalid') return '/';
  // 解碼後仍不得變成協定相對路徑（/%2f%2fevil.com 被某些伺服器或瀏覽器還原）
  let decoded: string;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    return '/';
  }
  if (decoded.startsWith('//') || decoded.includes('\\')) return '/';
  if (url.pathname === '/auth' || url.pathname.startsWith('/auth/')) return '/';
  // 回傳正規化（百分比編碼）後的值，避免非 Latin-1 字元讓 Location 標頭丟例外
  return url.pathname + url.search + url.hash;
}

/** 到登入頁的連結；`next` 為登入後要回到的站內路徑。 */
export function loginHref(next: string): string {
  return `/auth/login?next=${encodeURIComponent(next)}`;
}
