import { html } from './html.js';
import { renderPage } from './layout.js';

export function notFoundPage(opts: { backHref?: string; backLabel?: string } = {}): string {
  return renderPage({
    title: '找不到頁面',
    body: html`<h1>找不到這個頁面</h1>
      <p>網址可能打錯了，或這個頁面不存在。</p>
      <p><a href="${opts.backHref ?? '/'}">${opts.backLabel ?? '回到首頁'}</a></p>`,
  });
}

export function errorPage(status: number, message: string): string {
  return renderPage({
    title: status >= 500 ? '發生錯誤' : '請求有誤',
    body: html`<h1>${status >= 500 ? '發生錯誤' : '請求有誤'}</h1>
      <p>${message}</p>
      <p><a href="/">回到首頁</a></p>`,
  });
}
