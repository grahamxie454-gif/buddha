// 原文逐句 → 止觀初探（ADR 0055）。伺服器匯入時在原文每句加 span.sn[data-z="講次.區塊"][data-za="0|1"]，
// 並在 #zr-data 的 data-tracks 帶每講的時間區塊。止觀初探的音檔是 YouTube，沒有播放列，只做標亮：
// 點一句原文 → 止觀初探分頁把「引到這一句的那一段」（到下一次引原文之前）標亮，分頁在前景時捲到那裡；
// 原文裡同一段的其他句也一起標。
import { buildUnits, unitResolver } from './lectureUnits.js';
import { initFix } from './lectfix.js';
import { parseHash } from './hashstate.js';
import { scrollRangeToTop } from './scrollto.js';

const HL_NAME = 'lect-sel-z';
const hasHighlightApi = () =>
  typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
const smooth = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

/** @param {{select: Function, current: () => string|null, usable: (c:string)=>boolean, panel: (c:string)=>HTMLElement|null} | null} tabs */
export function initQuoteHighlight(tabs) {
  const data = document.getElementById('zr-data');
  const left = document.getElementById('yuanwen-content');
  if (!data || !left || !tabs) return;
  const layer = data.dataset.layer;
  let tracks;
  try {
    tracks = JSON.parse(data.dataset.tracks || '[]');
  } catch {
    return;
  }
  const { units, byBlock } = buildUnits(tracks, { perTrack: true });

  const frags = new Map(); // n → [.sn 片段]
  for (const el of left.querySelectorAll('.sn[data-n]')) {
    const n = Number(el.dataset.n);
    if (!frags.has(n)) frags.set(n, []);
    frags.get(n).push(el);
  }
  const unitForRef = unitResolver(tracks, units, byBlock);
  // 句子對到的單位（含站主、班長指定的起迄段，ADR 0050、0061）
  const unitOf = (n) => unitForRef(frags.get(n)?.[0]?.dataset.z)?.unit ?? null;

  let cur = null; // { unit, n }
  let lastTarget = null;

  const panelEl = () => tabs.panel(layer);
  function clearHl() {
    if (hasHighlightApi()) CSS.highlights.delete(HL_NAME);
    for (const el of lastTarget ?? []) el.classList.remove('is-sync-target');
    lastTarget = null;
  }
  function rangeOf(part) {
    const item = panelEl()?.querySelector(`details.lect[data-ord="${part.ord}"]`);
    const body = item?.querySelector('.content');
    if (!item || !body) return null;
    const marks = [...body.querySelectorAll('span.tc')];
    if (marks.length === 0) return null;
    const range = document.createRange();
    if (part.from === 0) range.setStart(body, 0);
    else if (marks[part.from - 1]) range.setStartAfter(marks[part.from - 1]);
    else return null;
    if (marks[part.to - 1]) range.setEndBefore(marks[part.to - 1]);
    else range.setEnd(body, body.childNodes.length);
    item.open = true;
    const els = [...body.querySelectorAll('p, blockquote, table')].filter(
      (e) => range.intersectsNode(e) && e.textContent.trim() !== '',
    );
    return { range, els };
  }
  function paint({ scroll }) {
    clearHl();
    if (!cur) return;
    const parts = cur.unit.parts.map(rangeOf).filter(Boolean);
    if (parts.length === 0) return;
    if (hasHighlightApi()) {
      CSS.highlights.set(HL_NAME, new Highlight(...parts.map((p) => p.range)));
    } else {
      const els = parts.flatMap((p) => p.els);
      for (const e of els) e.classList.add('is-sync-target');
      lastTarget = els;
    }
    if (scroll && tabs.current() === layer) {
      scrollRangeToTop(parts[0].range, panelEl() ?? document.body, smooth());
    }
  }
  function markLeft() {
    for (const [k, list] of frags) {
      const inUnit = cur !== null && unitOf(k) === cur.unit;
      for (const el of list) {
        el.classList.toggle('is-z-sel', cur !== null && k === cur.n);
        el.classList.toggle('is-z-unit', inUnit && k !== cur?.n);
      }
    }
  }
  function setN(n, { scroll }) {
    const unit = unitOf(n);
    cur = unit === null ? null : { unit, n };
    markLeft();
    paint({ scroll });
  }

  // 對應修正與回報（站主、班長／一般登入者；分頁頂端的工具列，ADR 0061）
  const fixbar = document.getElementById('zr-fixbar');
  const fixer = fixbar
    ? initFix({
        P: 'zr-',
        layer,
        attr: 'z',
        name: '止觀初探',
        tabs,
        frags,
        tracks,
        unitKey: (ord, block) => {
          const u = byBlock.get(`${ord}.${block}`);
          const p0 = u === undefined ? null : units[u].parts[0];
          return p0 && p0.ord === ord ? `${p0.ord}.${p0.from}` : `${ord}.${block}`;
        },
        say: (t) => {
          const live = document.getElementById('zr-lb-live');
          if (live) live.textContent = t;
        },
        messageEl: document.getElementById('zr-lb-label'),
        showTarget: (ref) => {
          const r = unitForRef(ref);
          cur = r ? { unit: r.unit, n: -1 } : null;
          markLeft();
          paint({ scroll: false });
        },
      })
    : null;
  const syncFixbar = () => {
    if (!fixbar) return;
    const here = tabs.current() === layer;
    fixbar.hidden = !here;
    if (!here) fixer?.exit();
  };
  syncFixbar();

  function pick(el) {
    const n = Number(el.dataset.n);
    fixer?.noteSentence(n);
    if (fixer?.active) {
      fixer.pickSentence(n);
      return;
    }
    setN(n, { scroll: true });
  }
  left.addEventListener('click', (e) => {
    const el = e.target instanceof Element ? e.target.closest('.sn[data-n]') : null;
    if (!el || !left.contains(el)) return;
    const sel = getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim() !== '') return;
    pick(el);
  });
  left.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target instanceof Element ? e.target.closest('.sn[data-n]') : null;
    if (el && e.target === el) pick(el);
  });
  // 切到止觀初探分頁：標亮並捲到對應段落
  document.addEventListener('layerchange', (e) => {
    syncFixbar();
    if (e.detail?.layer === layer && cur) setTimeout(() => paint({ scroll: true }), 0);
  });
  // 延後載入的分頁載入完成：補上標亮
  document.addEventListener('layerloaded', (e) => {
    const p = e.target instanceof Element ? e.target.closest('[role="tabpanel"]') : null;
    if (p && p.dataset.layer === layer) fixer?.onLayerLoaded();
    if (p && p.dataset.layer === layer && cur) paint({ scroll: false });
  });
  addEventListener('hashchange', () => {
    const s = parseHash().s;
    if (s === null) {
      if (cur) setN(-1, { scroll: false });
    } else if (!cur || cur.n !== s) setN(s, { scroll: false });
  });
  const s0 = parseHash().s;
  if (s0 !== null) setN(s0, { scroll: false });
}
