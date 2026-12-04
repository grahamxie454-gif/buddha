/** 筆記的純函式：內容驗證、摘要、時間顯示。不碰資料庫，方便單元測試。 */

/** 每則筆記字數上限（以字元計，與 PostgreSQL length() 一致）。 */
export const NOTE_MAX_CHARS = 20_000;
/** /me/notes 摘要的字數。 */
export const EXCERPT_CHARS = 80;

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export type BodyCheck = { ok: true; body: string } | { ok: false; error: string };

/**
 * 驗證並正規化筆記內容：必須是字串、不全是空白、不超過上限。
 * 換行一律存成 \n（瀏覽器表單可能送 \r\n）；其餘內容原樣保存（純文字，ADR 0017）。
 */
export function checkNoteBody(value: unknown): BodyCheck {
  if (typeof value !== 'string') return { ok: false, error: '請輸入筆記內容。' };
  const body = value.replace(/\r\n?/g, '\n');
  if (body.trim() === '') return { ok: false, error: '筆記內容不能是空白。' };
  // PostgreSQL 的文字欄位不接受 NUL 與不成對的代理字元
  if (body.includes('\u0000') || LONE_SURROGATE.test(body)) {
    return { ok: false, error: '筆記內容含有無法儲存的字元。' };
  }
  const n = countChars(body);
  if (n > NOTE_MAX_CHARS) {
    return {
      ok: false,
      error: `筆記內容不能超過 ${NOTE_MAX_CHARS.toLocaleString('en-US')} 字（目前 ${n.toLocaleString('en-US')} 字）。`,
    };
  }
  return { ok: true, body };
}

/** 以 Unicode 字元（非 UTF-16 單位）計數。 */
export function countChars(s: string): number {
  return Array.from(s).length;
}

/** 摘要：空白（含換行）壓成一個空格，取前 80 字，超過加「…」。 */
export function excerptOf(body: string, max = EXCERPT_CHARS): string {
  const chars = [...body.replace(/\s+/g, ' ').trim()];
  return chars.length > max ? chars.slice(0, max).join('') + '…' : chars.join('');
}

/** 台灣時間（UTC+8，無夏令時間）的 `YYYY-MM-DD HH:mm`。 */
export function formatTaipei(d: Date): string {
  return new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
}
