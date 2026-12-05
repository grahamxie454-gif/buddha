// 選一句原文後，逐句對應的層（四家合註、講記）若這一句沒有對應，該頁籤淡化變灰並標「無對應」。
// 位置不動、仍可點開看全文；沒有逐句對應的層（廣海明月、真如老師、法尊原譯）不受影響。
// 依 DOM 狀態判斷：被選的句子帶 .is-selected（合註）或 .is-lect-sel（講記）。

/** @param {string|undefined} syncLayer 合註層代號 */
export function initNoMatch(syncLayer) {
  const left = document.getElementById('yuanwen-content');
  const lectLayer = document.getElementById('lect-bar')?.dataset.layer;
  if (!left || (!syncLayer && !lectLayer)) return;

  const tabOf = (code) => (code ? document.querySelector(`[role="tab"][data-layer="${code}"]`) : null);

  function selectedN() {
    const el = left.querySelector('.sent.is-selected, .sn.is-lect-sel');
    if (!el) return null;
    const n = el.dataset.s ?? el.dataset.n;
    return n ? Number(n) : null;
  }

  function apply() {
    const n = selectedN();
    const mark = (code, matched) => {
      const tab = tabOf(code);
      if (!tab) return;
      const off = n !== null && !matched;
      tab.classList.toggle('is-nomatch', off);
      if (off) tab.setAttribute('title', '這一句在此層沒有對應');
      else tab.removeAttribute('title');
    };
    if (syncLayer) mark(syncLayer, n !== null && left.querySelector(`.sent[data-s="${n}"]`) !== null);
    if (lectLayer) {
      mark(lectLayer, n !== null && Boolean(left.querySelector(`.sn[data-n="${n}"]`)?.dataset.j));
    }
  }

  // 其他模組處理完點擊後再判斷
  const later = () => setTimeout(apply, 0);
  left.addEventListener('click', later);
  left.addEventListener('keydown', later);
  document.addEventListener('keydown', later); // Escape 取消選取
  addEventListener('hashchange', later);
  document.addEventListener('layerloaded', later);
  later();
}
