import type { Viewer } from '../services/access.js';
import { SITE_NAME } from '../services/format.js';
import { footer } from './components/footer.js';
import { loginHref } from '../auth/next.js';
import { html, raw, type Raw } from './html.js';

export { SITE_NAME };

export interface PageOptions {
  title: string;
  body: Raw;
  description?: string;
  /** 目前登入者；訪客為 null */
  viewer?: Viewer | null;
  /** 目前頁面路徑（登入後要回來的位置） */
  path?: string;
  /** 額外放進 <head> 的已安全標籤（og、canonical…） */
  head?: Raw;
  /** 本頁的 ES module（/static/js/ 下的檔名） */
  scripts?: string[];
  /** 除了 site.css 之外的樣式表（/static/css/ 下的檔名） */
  styles?: string[];
  /** 加在 <body> 的 class（版面變化用） */
  bodyClass?: string;
  /** 主內容區是否撐滿寬度（段落頁） */
  wide?: boolean;
}

function accountNav(viewer: Viewer | null, path: string): Raw {
  if (!viewer) {
    return html`<a class="btn btn-gold" href="${loginHref(path)}">登入</a>`;
  }
  return html`<span class="who">${viewer.displayName}</span>
    <a href="/me/comments">我的留言</a>
    ${viewer.isOwner || viewer.isLeader ? html`<a href="/admin">後台</a>` : ''}
    <form class="inline" method="post" action="/auth/logout">
      ${viewer.csrfToken ? html`<input type="hidden" name="_csrf" value="${viewer.csrfToken}" />` : ''}
      <button class="btn" type="submit">登出</button>
    </form>`;
}

/** 共用版面：略過連結、頁首、主內容、頁尾。所有 HTML 頁面都經過這裡，確保頁尾聲明不會漏。 */
export function renderPage({
  title,
  body,
  description,
  viewer = null,
  path = '/',
  head,
  scripts = [],
  styles = [],
  bodyClass,
  wide = false,
}: PageOptions): string {
  const fullTitle = title === SITE_NAME ? SITE_NAME : `${title}｜${SITE_NAME}`;
  return (
    '<!DOCTYPE html>\n' +
    html`<html lang="zh-Hant">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${fullTitle}</title>
        ${description ? html`<meta name="description" content="${description}" />` : ''}
        ${viewer?.csrfToken ? html`<meta name="csrf-token" content="${viewer.csrfToken}" />` : ''}
        <meta name="color-scheme" content="light dark" />
        <meta name="theme-color" content="#0a0f2e" />
        <link rel="icon" href="/static/icons/icon.svg" type="image/svg+xml" />
        <link rel="icon" href="/static/icons/favicon-32.png" sizes="32x32" type="image/png" />
        <link rel="apple-touch-icon" href="/static/icons/apple-touch-icon.png" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="stylesheet" href="/static/css/site.css" />
        ${styles.map((s) => html`<link rel="stylesheet" href="/static/css/${s}" />`)} ${head ?? ''}
        ${['pwa.js', ...scripts].map((s) => html`<script type="module" src="/static/js/${s}"></script>`)}
      </head>
      <body class="${bodyClass ?? ''}">
        <a class="skip-link" href="#main">跳到主要內容</a>
        <header class="site-header">
          <a class="brand" href="/"
            ><img
              class="brand-logo"
              src="/static/icons/icon.svg"
              alt=""
              width="30"
              height="30"
            />${SITE_NAME}</a
          >
          <span class="sub">逐段對讀・自學研討</span>
          <nav class="site-nav" aria-label="網站">
            <a href="/heartsutra/">心經</a>
            ${accountNav(viewer, path)}
          </nav>
        </header>
        <main id="main" tabindex="-1" class="site-main${wide ? ' site-main--wide' : ''}">
          ${body}
        </main>
        ${footer()}
      </body>
    </html> `.value
  );
}

export { raw };
