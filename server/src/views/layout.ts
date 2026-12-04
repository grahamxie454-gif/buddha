import { footer } from './components/footer.js';
import { html, type Raw } from './html.js';

export interface PageOptions {
  title: string;
  body: Raw;
  description?: string;
}

export const SITE_NAME = '福智研討班';

/** 共用版面：頁首、主內容、頁尾。所有 HTML 頁面都經過這裡，確保頁尾聲明不會漏。 */
export function renderPage({ title, body, description }: PageOptions): string {
  const fullTitle = title === SITE_NAME ? SITE_NAME : `${title}｜${SITE_NAME}`;
  return (
    '<!DOCTYPE html>\n' +
    html`<html lang="zh-Hant">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${fullTitle}</title>
        ${description ? html`<meta name="description" content="${description}" />` : ''}
        <meta name="color-scheme" content="light dark" />
        <link rel="stylesheet" href="/static/css/site.css" />
      </head>
      <body>
        <header class="site-header">
          <a class="brand" href="/">${SITE_NAME}</a>
          <span class="sub">逐段對讀・自學研討</span>
        </header>
        <main class="site-main">${body}</main>
        ${footer()}
      </body>
    </html> `.value
  );
}
