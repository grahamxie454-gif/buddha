// 右欄分頁（WAI-ARIA tabs）：左右鍵、Home、End 移動並啟用；切換不重新載入頁面。
// 延後載入的層（面板有 data-src）在第一次顯示時取得 HTML 片段。
import { parseHash, setHash } from './hashstate.js';

const STORE_KEY = 'buddha:layer';

function loadPanel(panel) {
  const src = panel.dataset.src;
  if (!src || panel.dataset.loaded === '1' || panel.dataset.loading === '1') return;
  panel.dataset.loading = '1';
  panel.setAttribute('aria-busy', 'true');
  fetch(`${src}?fragment=1`, { headers: { Accept: 'text/html' }, credentials: 'same-origin' })
    .then((res) => {
      if (!res.ok) throw new Error(String(res.status));
      return res.text();
    })
    .then((text) => {
      panel.innerHTML = text;
      panel.dataset.loaded = '1';
      // 逐句對應等功能在片段載入後接手
      panel.dispatchEvent(new CustomEvent('layerloaded', { bubbles: true }));
    })
    .catch(() => {
      panel.textContent = '';
      const p = document.createElement('p');
      p.setAttribute('role', 'alert');
      p.textContent = '這一層暫時載入失敗。';
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-small';
      b.textContent = '重試';
      b.addEventListener('click', () => {
        panel.textContent = '載入中…';
        loadPanel(panel);
      });
      panel.append(p, b);
    })
    .finally(() => {
      delete panel.dataset.loading;
      panel.removeAttribute('aria-busy');
    });
}

/**
 * @param {string} defaultLayer 伺服器預設分頁
 * @param {string} [syncLayer] 逐句對應的層（網址只有 s= 時開這一層）
 */
export function initTabs(defaultLayer, syncLayer) {
  const tablist = document.querySelector('[role="tablist"]');
  if (!tablist) return null;
  const tabs = [...tablist.querySelectorAll('[role="tab"]')];
  const panels = new Map(
    [...document.querySelectorAll('[role="tabpanel"]')].map((p) => [p.dataset.layer, p]),
  );
  const scroller = document.getElementById('right-scroll');
  const scrollPos = new Map();
  let current = tabs.find((t) => t.getAttribute('aria-selected') === 'true')?.dataset.layer ?? null;

  function select(code, { focus = false, hash = true, store = true } = {}) {
    const tab = tabs.find((t) => t.dataset.layer === code);
    if (!tab) return;
    if (current && scroller) scrollPos.set(current, scroller.scrollTop);
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    }
    for (const [c, p] of panels) p.hidden = c !== code;
    current = code;
    document.dispatchEvent(new CustomEvent('layerchange', { detail: { layer: code } }));
    const panel = panels.get(code);
    if (panel) loadPanel(panel);
    if (scroller) scroller.scrollTop = scrollPos.get(code) ?? 0;
    if (hash) setHash({ layer: code });
    if (store) {
      try {
        localStorage.setItem(STORE_KEY, code);
      } catch {
        // 略過
      }
    }
    if (focus) tab.focus();
  }

  tablist.addEventListener('click', (e) => {
    const tab = e.target instanceof Element ? e.target.closest('[role="tab"]') : null;
    if (tab) select(tab.dataset.layer);
  });
  tablist.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    let j = null;
    if (e.key === 'ArrowRight') j = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = tabs.length - 1;
    if (j === null) return;
    e.preventDefault();
    select(tabs[j].dataset.layer, { focus: true });
  });

  // 起始分頁：網址 #layer=… > 上次所選（該段有內容才採用）> 伺服器預設
  const hs = parseHash();
  const fromHash = hs.layer ?? (hs.s && syncLayer ? syncLayer : null);
  let stored = null;
  try {
    stored = localStorage.getItem(STORE_KEY);
  } catch {
    // 略過
  }
  const usable = (c) => tabs.some((t) => t.dataset.layer === c);
  const hasContent = (c) => !tabs.find((t) => t.dataset.layer === c)?.classList.contains('is-empty');
  let start = defaultLayer;
  if (fromHash && usable(fromHash)) start = fromHash;
  // 「留言」不當作預設分頁（否則點過一次後每段都先開留言）
  else if (stored && stored !== 'comments' && usable(stored) && hasContent(stored)) start = stored;
  if (start && usable(start)) select(start, { hash: Boolean(fromHash), store: false });
  else if (current) loadPanel(panels.get(current));

  addEventListener('hashchange', () => {
    const c = parseHash().layer;
    if (c && usable(c) && c !== current) select(c, { hash: false });
  });

  return {
    select,
    current: () => current,
    usable,
    panel: (code) => panels.get(code) ?? null,
    label: (code) => tabs.find((t) => t.dataset.layer === code)?.firstChild?.textContent?.trim() ?? '',
  };
}
