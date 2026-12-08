// 逐句對應（ADR 0029、0043）：點左欄原文一句，右欄切到四家合註、捲到對應處並標亮整段。
// 伺服器匯入時已在原文每句包上 span.sent[data-s]、在合註加上 span.hz-anchor[data-s]；
// 沒對到的句子沒有 .sent，所以沒有可點的效果。選取寫進網址 #layer=hezhu&s=N。
import { parseHash, setHash } from './hashstate.js';

const HL_NAME = 'hz-sel';
const hasHighlightApi = () =>
  typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
const smooth = () =>
  matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

/**
 * @param {{select: Function, current: () => string|null, usable: (c:string)=>boolean,
 *   panel: (c:string)=>HTMLElement|null, label: (c:string)=>string} | null} tabs
 * @param {string} syncLayer 合註的層代號
 * @param {string} [jumpLayer] 點原文一句預設跳到的層（日常講記）；沒有講記對應的句子才改跳合註
 */
export function initSync(tabs, syncLayer, jumpLayer) {
  const left = document.getElementById('yuanwen-content');
  const live = document.getElementById('sync-live');
  if (!tabs || !syncLayer || !tabs.usable(syncLayer) || !left) return;
  const sents = [...left.querySelectorAll('.sent[data-s]')];
  if (sents.length === 0) return;

  left.classList.add('sync-on');
  /** 每一句的片段（跨行內標記時可能有數段） */
  const bySent = new Map();
  for (const el of sents) {
    const n = Number(el.dataset.s);
    if (!bySent.has(n)) bySent.set(n, []);
    bySent.get(n).push(el);
  }
  for (const frags of bySent.values()) {
    const first = frags[0];
    first.setAttribute('role', 'button');
    first.tabIndex = 0;
    first.setAttribute('aria-pressed', 'false');
  }

  let selected = null;
  let lastTarget = null; // 退回方案：被標示的區塊

  function say(text) {
    if (live) live.textContent = text;
  }

  function clearRight() {
    if (hasHighlightApi()) CSS.highlights.delete(HL_NAME);
    lastTarget?.classList.remove('is-sync-target');
    lastTarget = null;
  }

  /** 這一句所屬的「單位」（同一次讀誦到下一次讀誦前）涵蓋的句子範圍；沒有講記單位時只有它自己。 */
  function unitRange(n) {
    const el = left.querySelector(`.sn[data-n="${n}"][data-j]`);
    if (!el) return [n, n];
    const ns = [...left.querySelectorAll('.sn[data-j]:not([data-outline])')]
      .filter((e) => e.dataset.j === el.dataset.j)
      .map((e) => Number(e.dataset.n));
    return [Math.min(n, ...ns), Math.max(n, ...ns)];
  }

  /** 標亮右欄：整個單位——從單位第一個標記，到單位最後一句之後的下一個標記之前。回傳起點標記或 null。 */
  function paintRight(n) {
    clearRight();
    const panel = tabs.panel(syncLayer);
    const own = panel?.querySelector(`.hz-anchor[data-s="${n}"]`);
    if (!panel || !own) return null;
    const container = own.closest('.content') ?? panel;
    const all = [...container.querySelectorAll('.hz-anchor')];
    const [lo, hi] = unitRange(n);
    const anchor = all.find((a) => Number(a.dataset.s) >= lo && Number(a.dataset.s) <= hi) ?? own;
    const next = all.find((a) => Number(a.dataset.s) > hi);
    if (hasHighlightApi()) {
      const r = document.createRange();
      r.setStartAfter(anchor);
      if (next) r.setEndBefore(next);
      else r.setEnd(container, container.childNodes.length);
      CSS.highlights.set(HL_NAME, new Highlight(r));
    } else {
      const block = anchor.closest('p, li, div, td, h1, h2, h3, h4, h5, h6') ?? anchor;
      block.classList.add('is-sync-target');
      lastTarget = block;
    }
    return anchor;
  }

  function markLeft(n) {
    for (const [k, frags] of bySent) {
      for (const el of frags) el.classList.toggle('is-selected', k === n);
      frags[0].setAttribute('aria-pressed', k === n ? 'true' : 'false');
    }
  }

  function scrollTo(el, { center = false, behavior }) {
    el.scrollIntoView({ block: center ? 'center' : 'start', inline: 'nearest', behavior });
  }

  /** 右欄套用目前選取（分頁切換、片段載入後都會呼叫）。 */
  function applyRight({ scroll = true, behavior = smooth() } = {}) {
    if (selected === null) return;
    const anchor = paintRight(selected);
    if (anchor && scroll) scrollTo(anchor, { behavior });
  }

  function select(n, { fromHash = false, switchTab = !fromHash } = {}) {
    if (!bySent.has(n)) return;
    selected = n;
    markLeft(n);
    // 預設跳到日常講記的對應處（那一句沒有講記對應時才跳合註）；窄螢幕也一樣，點完就顯示。
    // （網址還原時尊重網址指定的分頁，不強制切換）
    // （正在看講記類分頁時不搶走：各講記由 lecture.js 標亮，合註在背景一併標好）
    // （正在看「留言」分頁時也不離開：要在那裡針對這一句寫留言）
    // （正在看合註時也不離開：那是使用者自己選的）
    const hasLecture = jumpLayer && tabs.usable(jumpLayer) && left.querySelector(`.sn[data-n="${n}"][data-j]`);
    const jump = hasLecture ? jumpLayer : syncLayer;
    const stay =
      ['lect-bar', 'gm-lect-bar', 'zr-lect-bar', 'fs-lect-bar'].some(
        (id) => document.getElementById(id)?.dataset.layer === tabs.current(),
      ) ||
      tabs.current() === 'comments' ||
      tabs.current() === syncLayer;
    if (switchTab && !stay && tabs.current() !== jump) tabs.select(jump, { hash: true });
    const panel = tabs.panel(syncLayer);
    if (fromHash) scrollTo(bySent.get(n)[0], { center: true, behavior: 'auto' });
    // 延後載入的層還沒載入：先不畫，載入完成後由 layerloaded 接手
    if (panel && panel.dataset.src && panel.dataset.loaded !== '1') clearRight();
    else applyRight({ behavior: fromHash ? 'auto' : smooth() });
    setHash(fromHash || stay ? { s: n } : { layer: jump, s: n });
    if (!fromHash && !stay) say(`已對應到${tabs.label(jump) || '四家合註'}`);
  }

  function clear({ announce = true, hash = true } = {}) {
    if (selected === null) return;
    selected = null;
    markLeft(null);
    clearRight();
    if (hash) setHash({ s: null });
    if (announce) say('已取消對應');
  }
  document.addEventListener('headingselect', () => clear({ announce: false, hash: false }));

  left.addEventListener('click', (e) => {
    // 講記「修正對應」模式：點句子只是選修正範圍，不跳合註
    if (document.documentElement.classList.contains('lect-fix')) return;
    const el = e.target instanceof Element ? e.target.closest('.sent[data-s]') : null;
    if (!el || !left.contains(el)) return;
    // 正在選取文字（要複製）時不當作點選
    const sel = getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim() !== '') return;
    const n = Number(el.dataset.s);
    if (n === selected) clear();
    else select(n);
  });
  left.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (document.documentElement.classList.contains('lect-fix')) return;
    const el = e.target instanceof Element ? e.target.closest('.sent[data-s]') : null;
    if (!el || e.target !== el) return;
    e.preventDefault();
    const n = Number(el.dataset.s);
    if (n === selected) clear();
    else select(n);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || selected === null) return;
    if (document.querySelector('dialog[open]')) return;
    const t = e.target;
    if (t instanceof Element && t.closest('input, textarea, select, [contenteditable="true"]')) return;
    clear();
  });

  // 延後載入的合註片段載入後，補上標亮與捲動
  document.addEventListener('layerloaded', (e) => {
    const panel = e.target instanceof Element ? e.target.closest('[role="tabpanel"]') : null;
    if (panel && panel.dataset.layer === syncLayer && selected !== null) {
      applyRight({ behavior: 'auto' });
    }
  });

  // 網址被改（上一頁、手動編輯）時跟著更新
  addEventListener('hashchange', () => {
    const { layer, s } = parseHash();
    if (s === null || !bySent.has(s)) clear({ announce: false });
    else if (s !== selected || !layer) select(s, { fromHash: true, switchTab: !layer });
  });

  // 起始：網址帶 s= 時還原選取
  const initial = parseHash().s;
  if (initial !== null && bySent.has(initial)) select(initial, { fromHash: true });
  else if (initial !== null && !left.querySelector(`.sn[data-n="${initial}"][data-j]`)) {
    setHash({ s: null }); // 講記（lecture.js）可能接手這一句，其餘才清掉
  }
}
