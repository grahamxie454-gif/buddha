import { html } from './html.js';
import { renderPage, SITE_NAME } from './layout.js';

/** 入口頁（M1 暫為空白入口；書本列表於後續里程碑加入）。 */
export function homePage(): string {
  return renderPage({
    title: SITE_NAME,
    description: '福智研討班自學用網站',
    body: html`<h1>${SITE_NAME}</h1>
      <p class="lead">歡迎。書本與研討功能正在建置中。</p>
      <section class="card-list" aria-label="目前可閱讀">
        <a class="card" href="/heartsutra/">
          <strong>心經二百六十字</strong>
          <span>以卷軸方式閱讀心經</span>
        </a>
      </section>`,
  });
}
