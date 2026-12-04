import { html, type Raw } from '../html.js';

/** 科判目錄抽屜（ADR 0016）：原生 <dialog>，showModal() 自帶焦點管理與 Esc 關閉。 */
export function tocDrawer(tree: Raw): Raw {
  return html`<dialog id="toc-drawer" class="drawer" aria-labelledby="toc-title">
    <div class="drawer-panel">
      <div class="drawer-head">
        <h2 id="toc-title">科判目錄</h2>
        <button type="button" class="btn" data-drawer-close>關閉</button>
      </div>
      <div class="drawer-body" id="toc-body">${tree}</div>
    </div>
  </dialog>`;
}
