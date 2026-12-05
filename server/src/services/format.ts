import { plainText } from '../importer/sanitize.js';

export const SITE_NAME = '福智研討班';

/** 頁碼文字：P.12 或 P.12–P.15；無頁碼回空字串。 */
export function pageLabel(start: number | null, end: number | null): string {
  if (start === null) return '';
  return end !== null && end !== start ? `P.${start}–P.${end}` : `P.${start}`;
}

/** 段落頁 <title> 的前段（renderPage 會再附「｜福智研討班」）。 */
export function segmentTitle(opts: {
  title: string;
  sectionTitle: string;
  startPage: number | null;
  scriptureTitle: string;
}): string {
  const page = opts.startPage === null ? '' : `・P.${opts.startPage}`;
  return `${opts.title}｜${opts.sectionTitle}${page}｜${opts.scriptureTitle}`;
}

/** 分享預覽用的描述：原文開頭約 100 字的純文字（去標記、去頁碼記號、空白合併）。 */
export function descriptionFromHtml(html: string, max = 100): string {
  const text = plainText(html)
    .replace(/〔P\.\d+〕/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = [...text];
  return chars.length > max ? chars.slice(0, max).join('') + '…' : text;
}

/** 只放行 http(s) 網址（出處連結來自資料庫，仍不信任）。 */
export function safeHttpUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export interface SourceInfo {
  title: string | null;
  work: string | null;
  volume: string | null;
  version: string | null;
  updated: string | null;
  url: string | null;
}

/** 把內容的 source JSON 整理成顯示用欄位（著作名、編號、卷次、版本、更新日、月光藏連結）。 */
export function parseSource(source: Record<string, unknown>): SourceInfo {
  const str = (v: unknown) =>
    typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null;
  const ts = str(source.timestamp);
  return {
    title: str(source.title),
    work: str(source.work),
    volume: str(source.volume),
    version: str(source.version),
    updated: ts ? ts.slice(0, 10) : null,
    url: safeHttpUrl(source.url),
  };
}

/** 音檔網址只信任月光藏 CDN（與 CSP media-src 一致）；其餘（如 YouTube）改為連結。 */
export const MEDIA_HOSTS = ['cdn.amec.amrtf.org'] as const;

export type MediaKind = { kind: 'audio'; url: string } | { kind: 'link'; url: string } | null;

export function classifyMedia(url: string | null): MediaKind {
  const safe = safeHttpUrl(url);
  if (!safe) return null;
  const host = new URL(safe).host;
  if ((MEDIA_HOSTS as readonly string[]).includes(host) && safe.startsWith('https:')) {
    return { kind: 'audio', url: safe };
  }
  return { kind: 'link', url: safe };
}
