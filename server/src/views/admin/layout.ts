import type { Flash } from '../../auth/flash.js';
import type { Viewer } from '../../services/access.js';
import { html, type Raw } from '../html.js';
import { renderPage } from '../layout.js';

export function csrfField(viewer: Viewer): Raw {
  return viewer.csrfToken
    ? html`<input type="hidden" name="_csrf" value="${viewer.csrfToken}" />`
    : html``;
}

export function flashBox(flash: Flash | null | undefined): Raw {
  if (!flash) return html``;
  return html`<div
    class="flash flash-${flash.kind}"
    role="${flash.kind === 'error' ? 'alert' : 'status'}"
  >
    ${flash.message}
  </div>`;
}

const when = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
export const fmtTime = (d: Date | null): string => (d ? when.format(d) : '—');

export interface AdminPageOptions {
  viewer: Viewer;
  title: string;
  /** 目前所在（導覽標示用）：home | users | classes | audit */
  section: 'home' | 'users' | 'classes' | 'books' | 'comments' | 'audit' | 'reports' | 'placement';
  path: string;
  flash?: Flash | null | undefined;
  scripts?: string[];
  body: Raw;
}

/** 後台共用版面：導覽列＋一次性訊息。班長看不到站主專屬的入口。 */
export function adminPage(o: AdminPageOptions): string {
  const link = (key: AdminPageOptions['section'], href: string, label: string) =>
    html`<li>
      <a href="${href}" ${o.section === key ? html`aria-current="page"` : ''}>${label}</a>
    </li>`;
  return renderPage({
    title: o.title,
    viewer: o.viewer,
    path: o.path,
    scripts: ['admin-toast.js', ...(o.scripts ?? [])],
    styles: ['admin.css'],
    bodyClass: 'page-admin',
    body: html`<div class="admin">
      <nav class="admin-nav" aria-label="後台">
        <ul>
          ${link('home', '/admin', '後台首頁')}
          ${o.viewer.isOwner ? link('users', '/admin/users', '使用者') : ''}
          ${link('classes', '/admin/classes', '班級')}
          ${o.viewer.isOwner ? link('books', '/admin/books', '經書') : ''}
          ${o.viewer.isOwner ? link('placement', '/admin/placement', '講次歸段') : ''}
          ${link('reports', '/admin/lecture-reports', '講記回報')}
          ${link('comments', '/admin/comments', '留言管理')}
          ${o.viewer.isOwner ? link('audit', '/admin/audit', '操作紀錄') : ''}
        </ul>
      </nav>
      ${o.flash?.kind === 'error' ? flashBox(o.flash) : html`<noscript>${flashBox(o.flash)}</noscript>`}
      <div
        class="admin-toast"
        id="admin-toast"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-message="${o.flash?.kind !== 'error' ? (o.flash?.message ?? '') : ''}"
        hidden
      >
        <span data-toast-message></span>
        <button type="button" class="btn btn-small" aria-label="關閉提示">關閉</button>
      </div>
      ${o.body}
    </div>`,
  });
}
