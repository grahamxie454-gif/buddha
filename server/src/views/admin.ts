import type { Viewer } from '../services/access.js';
import { html } from './html.js';
import { renderPage } from './layout.js';

/** 後台首頁（空殼；內容於第 6 里程碑）。 */
export function adminHomePage(viewer: Viewer): string {
  return renderPage({
    title: '後台',
    viewer,
    path: '/admin',
    body: html`<h1>後台</h1>
      <p>${viewer.isOwner ? '站主' : '班長'}，您好。後台功能將在後續版本開放。</p>`,
  });
}
