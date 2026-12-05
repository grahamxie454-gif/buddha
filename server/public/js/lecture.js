// 原文逐句 → 日常老和尚講記音檔（ADR 0046）。
// 伺服器匯入時在原文每句加 span.sn[data-j="講次.區塊"][data-ja="0|1"]，並在播放列的 data-tracks 帶每講的音檔與時間區塊。
// 點一句原文：播放列定位到該區塊的起點（不自動播放）、講記分頁標亮對應段落；按「播放」才開始，到區塊結尾自動暫停。
// 「連續播放」開啟時不在區塊結尾暫停，標亮跟著播放位置走。
import { parseHash, setHash } from './hashstate.js';

const HL_NAME = 'lect-sel';
const hasHighlightApi = () =>
  typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
const smooth = () =>
  matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

function fmt(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** @param {{select: Function, current: () => string|null, usable: (c:string)=>boolean, panel: (c:string)=>HTMLElement|null} | null} tabs */
export function initLecture(tabs) {
  const bar = document.getElementById('lect-bar');
  const left = document.getElementById('yuanwen-content');
  if (!bar || !left || !tabs) return;
  const layer = bar.dataset.layer;
  /** @type {{ord:number,title:string|null,audioUrl:string|null,blocks:[number,number|null,number][]}[]} */
  let tracks;
  try {
    tracks = JSON.parse(bar.dataset.tracks || '[]');
  } catch {
    return;
  }
  const byOrd = new Map(tracks.map((t) => [t.ord, t]));
  const audio = /** @type {HTMLAudioElement} */ (document.getElementById('lect-audio'));
  const $ = (id) => document.getElementById(id);
  const label = $('lb-label');
  const live = $('lb-live');
  const playBtn = $('lb-play');
  const seek = /** @type {HTMLInputElement} */ ($('lb-seek'));
  const curEl = $('lb-cur');
  const endEl = $('lb-end');
  const contEl = /** @type {HTMLInputElement} */ ($('lb-cont'));
  const rateEl = /** @type {HTMLSelectElement} */ ($('lb-rate'));

  // 句子
  const frags = new Map(); // n → [.sn 片段]
  for (const el of left.querySelectorAll('.sn[data-n]')) {
    const n = Number(el.dataset.n);
    if (!frags.has(n)) frags.set(n, []);
    frags.get(n).push(el);
  }
  for (const list of frags.values()) {
    const first = list[0];
    if (!first.dataset.j) continue;
    // 沒有「合註」可跳的句子（沒有 .sent）由這裡負責鍵盤操作
    if (!first.querySelector('.sent[data-s]') && !first.closest('.sent[data-s]')) {
      first.setAttribute('role', 'button');
      first.tabIndex = 0;
    }
  }

  // 目前位置：講次、區塊、是否為約略
  let cur = null; // { ord, block, approx, n }
  let pending = null; // 等 metadata 載入後要跳的秒數
  let raf = 0;
  let lastTarget = null;

  const settings = {
    get cont() {
      return contEl.checked;
    },
  };
  try {
    contEl.checked = localStorage.getItem('buddha:lect-cont') === '1';
    const r = localStorage.getItem('buddha:lect-rate');
    if (r && [...rateEl.options].some((o) => o.value === r)) rateEl.value = r;
  } catch {
    // 略過
  }
  audio.playbackRate = Number(rateEl.value) || 1;

  const say = (t) => {
    if (live) live.textContent = t;
  };

  function blocksOf(ord) {
    return byOrd.get(ord)?.blocks ?? [];
  }
  function blockRange(ord, block) {
    const b = blocksOf(ord)[block];
    if (!b) return null;
    const dur = Number.isFinite(audio.duration) && byOrd.get(ord)?.audioUrl === currentSrc ? audio.duration : null;
    return { start: b[0], end: b[1] ?? dur };
  }
  let currentSrc = null;

  /** 有文字的區塊序號（上一段／下一段只在這些之間移動）。 */
  function textBlocks(ord) {
    return blocksOf(ord)
      .map((b, i) => (b[2] ? i : -1))
      .filter((i) => i >= 0);
  }

  function render() {
    if (!cur) return;
    const t = byOrd.get(cur.ord);
    const r = blockRange(cur.ord, cur.block);
    const tb = textBlocks(cur.ord);
    const idx = tb.indexOf(cur.block);
    label.textContent =
      `講記 ${t?.title ?? ''}\u3000${fmt(r?.start ?? 0)} – ${r?.end !== null && r?.end !== undefined ? fmt(r.end) : '結尾'}` +
      (tb.length > 0 ? `\u3000（第 ${idx + 1}／${tb.length} 段${cur.approx ? '，解說中，位置約略' : ''}）` : '');
    $('lb-prev').disabled = idx <= 0;
    $('lb-next').disabled = idx < 0 || idx >= tb.length - 1;
    updateProgress();
  }

  function updateProgress() {
    if (!cur) return;
    const r = blockRange(cur.ord, cur.block);
    if (!r) return;
    const end = r.end ?? (Number.isFinite(audio.duration) ? audio.duration : r.start + 1);
    seek.min = String(r.start);
    seek.max = String(end);
    const t = Math.min(Math.max(audio.currentTime, r.start), end);
    seek.value = String(t);
    seek.setAttribute('aria-valuetext', `${fmt(t - r.start)}／${fmt(end - r.start)}`);
    curEl.textContent = fmt(t - r.start);
    endEl.textContent = fmt(end - r.start);
  }

  function setPlayingUi(on) {
    playBtn.textContent = on ? '暫停' : '播放';
    playBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  function seekTo(sec) {
    if (audio.readyState >= 1) {
      audio.currentTime = sec;
      pending = null;
      updateProgress();
    } else {
      pending = sec;
      audio.preload = 'metadata';
      if (audio.networkState === HTMLMediaElement.NETWORK_EMPTY) audio.load();
    }
  }

  function loadTrack(ord) {
    const t = byOrd.get(ord);
    if (!t?.audioUrl) return false;
    if (currentSrc !== t.audioUrl) {
      audio.pause();
      currentSrc = t.audioUrl;
      audio.src = t.audioUrl;
      audio.preload = 'metadata';
      audio.load();
    }
    return true;
  }

  // ───── 講記分頁的標亮 ─────
  function panelEl() {
    return tabs.panel(layer);
  }
  function itemEl(ord) {
    return panelEl()?.querySelector(`details.lect[data-ord="${ord}"]`) ?? null;
  }
  function clearHl() {
    if (hasHighlightApi()) CSS.highlights.delete(HL_NAME);
    for (const el of lastTarget ?? []) el.classList.remove('is-sync-target');
    lastTarget = null;
  }
  function paintHl({ scroll }) {
    clearHl();
    if (!cur) return;
    const item = itemEl(cur.ord);
    const body = item?.querySelector('.content');
    if (!item || !body) return;
    const marks = [...body.querySelectorAll('span.tc')];
    const j = cur.block;
    if (marks.length === 0) return;
    const range = document.createRange();
    if (j === 0) range.setStart(body, 0);
    else if (marks[j - 1]) range.setStartAfter(marks[j - 1]);
    else return;
    if (marks[j]) range.setEndBefore(marks[j]);
    else range.setEnd(body, body.childNodes.length);
    item.open = true;
    const els = [...body.querySelectorAll('p, blockquote')].filter(
      (e) => range.intersectsNode(e) && e.textContent.trim() !== '',
    );
    if (hasHighlightApi()) {
      CSS.highlights.set(HL_NAME, new Highlight(range));
    } else {
      for (const e of els) e.classList.add('is-sync-target');
      lastTarget = els;
    }
    if (scroll && tabs.current() === layer && els[0]) {
      els[0].scrollIntoView({ block: 'start', behavior: smooth() });
    }
  }

  function markLeft(n) {
    for (const [k, list] of frags) {
      for (const el of list) el.classList.toggle('is-lect-sel', k === n);
    }
  }

  /** 定位到某講某區塊（不播放）。 */
  function setPos(ord, block, { approx = false, n = null, scroll = true, announce = true } = {}) {
    if (!loadTrack(ord)) return;
    cur = { ord, block, approx, n };
    const r = blockRange(ord, block);
    audio.pause();
    seekTo(r?.start ?? 0);
    render();
    paintHl({ scroll });
    if (n !== null) markLeft(n);
    if (announce) say(`講記音檔已定位到 ${fmt(r?.start ?? 0)}，按播放開始`);
  }

  // ───── 播放與區塊結尾暫停 ─────
  function tick() {
    raf = 0;
    if (!cur || audio.paused) return;
    const r = blockRange(cur.ord, cur.block);
    const t = audio.currentTime;
    if (settings.cont) {
      // 連續播放：標亮跟著位置走
      const blocks = blocksOf(cur.ord);
      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        const end = b[1] ?? Infinity;
        if (t >= b[0] && t < end) {
          if (i !== cur.block && b[2]) {
            cur = { ...cur, block: i, approx: false };
            render();
            paintHl({ scroll: true });
          }
          break;
        }
      }
    } else if (r && r.end !== null && t >= r.end - 0.03) {
      audio.pause();
      audio.currentTime = r.end;
      say('本段講記播完，已暫停');
      updateProgress();
      return;
    }
    updateProgress();
    raf = requestAnimationFrame(tick);
  }

  function startLoop() {
    if (!raf) raf = requestAnimationFrame(tick);
  }

  function play() {
    if (!cur) return;
    // 片段已播完停在結尾：接著聽下一段
    const r = blockRange(cur.ord, cur.block);
    if (r && r.end !== null && audio.currentTime >= r.end - 0.05 && !settings.cont) {
      const tb = textBlocks(cur.ord);
      const next = tb[tb.indexOf(cur.block) + 1];
      if (next !== undefined) {
        cur = { ...cur, block: next, approx: false };
        render();
        paintHl({ scroll: true });
      }
    }
    for (const a of document.querySelectorAll('audio.lect-audio')) a.pause();
    const p = audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        say('音檔暫時無法播放');
        setPlayingUi(false);
      });
    }
  }

  function toggle() {
    if (!cur) return;
    if (audio.paused) play();
    else audio.pause();
  }

  audio.addEventListener('play', () => {
    setPlayingUi(true);
    startLoop();
  });
  audio.addEventListener('pause', () => setPlayingUi(false));
  audio.addEventListener('ended', () => setPlayingUi(false));
  audio.addEventListener('loadedmetadata', () => {
    if (pending !== null) {
      audio.currentTime = pending;
      pending = null;
    }
    render();
  });
  audio.addEventListener('error', () => {
    label.textContent = '講記音檔載入失敗，請稍後再試。';
    setPlayingUi(false);
  });
  audio.addEventListener('timeupdate', updateProgress);
  // 其他播放器（講記分頁內各則的音檔）開始時，本播放列暫停
  document.addEventListener(
    'play',
    (e) => {
      if (e.target instanceof Element && e.target.matches('audio.lect-audio')) audio.pause();
    },
    true,
  );

  playBtn.addEventListener('click', toggle);
  $('lb-back').addEventListener('click', () => step(-10));
  $('lb-fwd').addEventListener('click', () => step(10));
  function step(d) {
    if (!cur) return;
    const r = blockRange(cur.ord, cur.block);
    const max = r?.end ?? (Number.isFinite(audio.duration) ? audio.duration : Infinity);
    const t = Math.min(Math.max(audio.currentTime + d, r?.start ?? 0), max);
    seekTo(t);
  }
  $('lb-replay').addEventListener('click', () => {
    if (!cur) return;
    const r = blockRange(cur.ord, cur.block);
    seekTo(r?.start ?? 0);
    play();
  });
  function move(dir) {
    if (!cur) return;
    const tb = textBlocks(cur.ord);
    const next = tb[tb.indexOf(cur.block) + dir];
    if (next === undefined) return;
    const wasPlaying = !audio.paused;
    cur = { ...cur, block: next, approx: false };
    const r = blockRange(cur.ord, next);
    seekTo(r?.start ?? 0);
    render();
    paintHl({ scroll: true });
    if (wasPlaying) play();
  }
  $('lb-prev').addEventListener('click', () => move(-1));
  $('lb-next').addEventListener('click', () => move(1));
  seek.addEventListener('input', () => {
    if (!cur) return;
    seekTo(Number(seek.value));
  });
  contEl.addEventListener('change', () => {
    try {
      localStorage.setItem('buddha:lect-cont', contEl.checked ? '1' : '0');
    } catch {
      // 略過
    }
    say(contEl.checked ? '連續播放已開啟' : '連續播放已關閉，每段結尾會暫停');
  });
  rateEl.addEventListener('change', () => {
    audio.playbackRate = Number(rateEl.value) || 1;
    try {
      localStorage.setItem('buddha:lect-rate', rateEl.value);
    } catch {
      // 略過
    }
  });
  $('lb-see').addEventListener('click', () => {
    if (tabs.usable(layer)) tabs.select(layer, { hash: true });
    paintHl({ scroll: true });
  });

  // 講記分頁延後載入完成：補上標亮
  document.addEventListener('layerloaded', (e) => {
    const p = e.target instanceof Element ? e.target.closest('[role="tabpanel"]') : null;
    if (p && p.dataset.layer === layer && cur) paintHl({ scroll: false });
  });
  // 分頁切換到講記：標亮並捲到對應段落（用 hashchange 以外的點擊事件偵測）
  document.addEventListener('click', (e) => {
    const tab = e.target instanceof Element ? e.target.closest('[role="tab"]') : null;
    if (tab && tab.dataset.layer === layer && cur) setTimeout(() => paintHl({ scroll: true }), 0);
  });

  // ───── 點原文一句 ─────
  function pick(el) {
    const n = Number(el.dataset.n);
    const ref = el.dataset.j;
    if (!ref) {
      label.textContent = '這一句沒有對到講記音檔。';
      markLeft(null);
      return;
    }
    const [ord, block] = ref.split('.').map(Number);
    setPos(ord, block, { approx: el.dataset.ja === '1', n, scroll: true });
    // 沒有「合註」可跳的句子：自己切到講記分頁（有合註的句子由 sync.js 處理）
    const hasSent = el.querySelector('.sent[data-s]') || el.closest('.sent[data-s]');
    if (!hasSent) setHash({ s: n });
    const here = tabs.current();
    if (!hasSent && here !== layer && here !== 'hezhu' && tabs.usable(layer)) {
      tabs.select(layer, { hash: true });
      paintHl({ scroll: true });
    }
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
    if (!el || e.target !== el) return;
    e.preventDefault();
    pick(el);
  });

  // 起始：網址帶 s= 時，把播放列定位到該句（不捲動、不播放）
  const s0 = parseHash().s;
  const first = s0 !== null ? frags.get(s0)?.[0] : null;
  if (first?.dataset.j) {
    const [ord, block] = first.dataset.j.split('.').map(Number);
    setPos(ord, block, { approx: first.dataset.ja === '1', n: s0, scroll: false, announce: false });
  }
  addEventListener('hashchange', () => {
    const s = parseHash().s;
    const el = s !== null ? frags.get(s)?.[0] : null;
    if (!el?.dataset.j || (cur && cur.n === s)) return;
    const [ord, block] = el.dataset.j.split('.').map(Number);
    setPos(ord, block, { approx: el.dataset.ja === '1', n: s, scroll: false, announce: false });
  });
  setPlayingUi(false);
}
