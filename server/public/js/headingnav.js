// 科判標題可獨立操作；不依賴日常講記是否存在。
import { setHash } from './hashstate.js';

export function initHeadingNavigation(tabs) {
  const left = document.getElementById('yuanwen-content');
  const message = document.getElementById('heading-message');
  if (!left || !tabs) return;
  const seen = new Set();
  for (const el of left.querySelectorAll('.sn[data-n]')) {
    if (seen.has(el.dataset.n)) continue;
    seen.add(el.dataset.n);
    if (!el.querySelector('.sent[data-s]') && !el.closest('.sent[data-s]')) {
      el.setAttribute('role', 'button');
      el.tabIndex = 0;
    }
  }
  const bars = [...document.querySelectorAll('.lect-bar[data-layer][data-attr]')];
  function pick(e) {
    const el = e.target instanceof Element ? e.target.closest('.sn[data-n]') : null;
    if (!el || !left.contains(el) || (!el.dataset.outline && !el.closest('h1,h2,h3,h4,h5,h6'))) return;
    if (e.type === 'keydown') {
      if (!['Enter', ' '].includes(e.key) || e.target !== el) return;
      e.preventDefault();
    }
    if (document.documentElement.classList.contains('lect-fix')) return;
    const sel = getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim()) return;
    document.dispatchEvent(new CustomEvent('headingselect'));
    const own = bars.find((b) => b.dataset.layer === tabs.current());
    const target = (own && el.dataset[own.dataset.attr] ? own : null)
      ?? bars.find((b) => el.dataset[b.dataset.attr]) ?? own ?? bars[0];
    const matched = target && Boolean(el.dataset[target.dataset.attr]);
    if (message) {
      message.hidden = Boolean(matched);
      message.textContent = target
        ? `這個科判尚未建立「${target.dataset.name}」對應；站主或班長可用「修正對應」指定位置。`
        : '本段尚無可對應的講記內容。';
    }
    if (!target) return;
    if (tabs.current() !== target.dataset.layer) tabs.select(target.dataset.layer, { hash: true });
    setHash({ layer: target.dataset.layer, s: Number(el.dataset.n) });
  }
  // 在各講記模組處理點選前先決定分頁，避免已有其他講記對應卻看不到定位結果。
  left.addEventListener('click', pick, true);
  left.addEventListener('keydown', pick, true);
}
