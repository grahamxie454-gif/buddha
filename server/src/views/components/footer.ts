import { html } from '../html.js';

export const FOOTER_TEXT = '本站為研討班自學用，非福智官方網站';
export const COPYRIGHT_URL = 'https://amec.amrtf.org/copyright';

export function footer() {
  return html`<footer class="site-footer">
    <p>${FOOTER_TEXT}</p>
    <p class="small">
      書本內容取自<a href="https://amec.amrtf.org/" rel="noopener">大慈恩月光藏</a>，依其<a
        href="${COPYRIGHT_URL}"
        rel="noopener"
        >智慧財產權聲明</a
      >作非營利使用。
    </p>
  </footer>`;
}
