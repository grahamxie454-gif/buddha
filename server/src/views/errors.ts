import type { Viewer } from '../services/access.js';
import { html } from './html.js';
import { renderPage } from './layout.js';

export function notFoundPage(
  opts: { backHref?: string; backLabel?: string; viewer?: Viewer | null } = {},
): string {
  return renderPage({
    title: '找不到頁面',
    viewer: opts.viewer ?? null,
    body: html`<h1>找不到這個頁面</h1>
      <p>網址可能打錯了，或這個頁面不存在。</p>
      <p><a href="${opts.backHref ?? '/'}">${opts.backLabel ?? '回到首頁'}</a></p>`,
  });
}

export function errorPage(status: number, message: string, viewer?: Viewer | null): string {
  return renderPage({
    title: status >= 500 ? '發生錯誤' : '請求有誤',
    viewer: viewer ?? null,
    body: html`<h1>${status >= 500 ? '發生錯誤' : '請求有誤'}</h1>
      <p>${message}</p>
      <p><a href="/">回到首頁</a></p>`,
  });
}
