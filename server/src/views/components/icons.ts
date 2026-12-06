import { html, raw, type Raw } from '../html.js';

/** 內嵌 SVG 圖示（24×24、描邊、跟隨文字色）。純裝飾，一律 aria-hidden；按鈕的名稱用 aria-label／文字。 */
const PATHS = {
  prev: '<path d="M6 5v14M19 5l-9 7 9 7z"/>',
  next: '<path d="M18 5v14M5 5l9 7-9 7z"/>',
  back10:
    '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><text x="12" y="15.5" text-anchor="middle" font-size="7.5" stroke="none" fill="currentColor" font-weight="700">10</text>',
  fwd10:
    '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/><text x="12" y="15.5" text-anchor="middle" font-size="7.5" stroke="none" fill="currentColor" font-weight="700">10</text>',
  play: '<path d="M7 4.5v15l13-7.5z" fill="currentColor"/>',
  pause: '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/>',
  replay: '<path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M4 4v5h5"/>',
  text: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>',
  fix: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  report: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  repeat:
    '<path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.1.9-1.1 1.8M12 17h.01"/>',
  start: '<path d="M6 21V4M6 4l12 4-12 4"/><circle cx="6" cy="21" r="1" fill="currentColor"/>',
  end: '<path d="M6 21V4"/><path d="M6 4h12v9H6"/><path d="M6 8.5h12M10 4v9M14 4v9" opacity=".6"/>',
  clear: '<path d="M6 6l12 12M18 6L6 18"/>',
  toc: '<path d="M4 6h16M4 12h16M4 18h10"/>',
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName): Raw {
  return html`${raw(
    `<svg class="icon icon-${name}" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`,
  )}`;
}
