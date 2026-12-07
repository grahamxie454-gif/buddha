import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MEDIA_HOSTS } from './services/format.js';

const sha256 = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;

/** 全站預設 CSP：不允許任何行內 script、事件屬性、eval。 */
export const DEFAULT_CSP_DIRECTIVES: Record<string, string[]> = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'style-src': ["'self'"],
  'img-src': ["'self'", 'data:'],
  'font-src': ["'self'"],
  // 講記音檔來自月光藏 CDN；不開放其他主機
  'media-src': ["'self'", ...MEDIA_HOSTS.map((h) => `https://${h}`)],
  'connect-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"],
};

export function serializeCsp(directives: Record<string, string[]>): string {
  return Object.entries(directives)
    .map(([k, v]) => `${k} ${v.join(' ')}`)
    .join('; ');
}

/**
 * 既有的心經頁（原樣提供，不修改）自帶一段行內 script 與 style，並向 Google Fonts 取字體。
 * 為了不對它放寬全站 CSP（不用 unsafe-inline script），改為只對 /heartsutra/ 以內容雜湊放行
 * 該頁「自己」的行內區塊；其行內 style 屬性（僅樣式）另以 style-src-attr 放行。
 */
export async function heartsutraCsp(dir: string): Promise<string> {
  const page = await readFile(join(dir, 'index.html'), 'utf8');
  const hashes = (tag: 'script' | 'style') =>
    [...page.matchAll(new RegExp(`<${tag}(?![^>]*\\bsrc=)[^>]*>([\\s\\S]*?)</${tag}>`, 'gi'))].map(
      (m) => sha256(m[1]!),
    );
  const styleHashes = hashes('style');
  return serializeCsp({
    ...DEFAULT_CSP_DIRECTIVES,
    'script-src': ["'self'", ...hashes('script')],
    'style-src': ["'self'", ...styleHashes, 'https://fonts.googleapis.com'],
    'style-src-elem': ["'self'", ...styleHashes, 'https://fonts.googleapis.com'],
    'style-src-attr': ["'unsafe-inline'"],
    'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:'],
  });
}
