// 選一句原文後，逐句對應的層（四家合註、講記）若這一句沒有對應，該頁籤淡化變灰並標「無對應」。
// 位置不動、仍可點開看全文；沒有逐句對應的層（法尊原譯）不受影響。
// 廣海明月（data-g）、止觀初探（data-z）也一樣（ADR 0055）。
// 被選的句子：帶 .is-selected（合註）或 .is-lect-sel（講記）；兩層都沒有對應的句子沒有這些標記，
// 所以另外記下最後點的那一句（再點同一句、Esc、網址沒有 s= 時取消）。

/** @param {string|undefined} syncLayer 合註層代號 */
export function initNoMatch(syncLayer) {
  const left = document.getElementById('yuanwen-content');
  // 逐句對應的講記類層：日常講記（data-j）、廣海明月（data-g）、止觀初探（data-z）
  const lectLayers = [
    ['lect-bar', 'j'],
    ['gm-lect-bar', 'g'],
    ['zr-lect-bar', 'z'],
    ['fs-lect-bar', 'f'],
  ]
    .map(([id, attr]) => [document.getElementById(id)?.dataset.layer, attr])
    .filter(([layer]) => Boolean(layer));
  if (!left || (!syncLayer && lectLayers.length === 0)) return;

  const tabOf = (code) => (code ? document.querySelector(`[role="tab"][data-layer="${code}"]`) : null);

  function domSelectedN() {
    const el = left.querySelector('.sent.is-selected, .sn.is-lect-sel');
    if (!el) return null;
    const n = el.dataset.s ?? el.dataset.n;
    return n ? Number(n) : null;
  }
  /** 最後點的那一句（沒有對應的句子也算）。 */
  let clicked = null;
  function selectedN() {
    return domSelectedN() ?? clicked;
  }

  function apply() {
    const n = selectedN();
    // 讓「回原文」（backtotext.js）知道目前選的是哪一句
    document.dispatchEvent(new CustomEvent('sentenceselect', { detail: { n } }));
    const mark = (code, matched) => {
      const tab = tabOf(code);
      if (!tab) return;
      const off = n !== null && !matched;
      tab.classList.toggle('is-nomatch', off);
      if (off) tab.setAttribute('title', '這一句在此層沒有對應');
      else tab.removeAttribute('title');
    };
    if (syncLayer) mark(syncLayer, n !== null && left.querySelector(`.sent[data-s="${n}"]`) !== null);
    for (const [layer, attr] of lectLayers) {
      mark(layer, n !== null && Boolean(left.querySelector(`.sn[data-n="${n}"]`)?.dataset[attr]));
    }
  }

  // 其他模組處理完點擊後再判斷
  const later = () => setTimeout(apply, 0);
  function track(e) {
    const el = e.target instanceof Element ? e.target.closest('.sn[data-n]') : null;
    const sel = getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim() !== '') return; // 反白文字不算點選
    const prev = clicked;
    setTimeout(() => {
      if (!el) {
        clicked = null;
      } else {
        const n = Number(el.dataset.n);
        // 再點同一句：其他模組取消了標記，這裡也取消
        clicked = domSelectedN() === null && prev === n ? null : n;
      }
      apply();
    }, 0);
  }
  left.addEventListener('click', track);
  left.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') track(e);
    else later();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') clicked = null; // 取消選取
    later();
  });
  addEventListener('hashchange', () => {
    if (!/[#&]s=\d+/.test(location.hash)) clicked = null;
    later();
  });
  document.addEventListener('layerloaded', later);
  later();
}
