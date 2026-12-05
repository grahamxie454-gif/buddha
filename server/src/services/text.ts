/** 文字與時間的小工具（純函式，不碰資料庫）。 */

/** 摘要字數。 */
export const EXCERPT_CHARS = 80;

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

/**
 * 留言摘要（ADR 0056）：先去掉 Markdown 標記（粗體、斜體、項目、編號、引用），再照 excerptOf 取摘要。
 * 與 public/js/md.js 的 mdPlain 規則一致；這裡不 import 它，因為伺服器建置不含 public/。
 */
export function commentExcerpt(body: string, max = EXCERPT_CHARS): string {
  const plain = body
    .split(/\r?\n/)
    .map((l) =>
      l
        .replace(/^[ \t\u3000]*(?:[-*\u2022]|\d{1,3}[.)])[ \t]+/, '')
        .replace(/^[ \t]{0,3}>[ \t]?/, '')
        .replace(/\\([*\\])/g, '$1'),
    )
    .join('\n')
    .replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '$1')
    .replace(/\*(\S(?:[^*]*?\S)?)\*/g, '$1');
  return excerptOf(plain, max);
}
