// 原文逐句 → 日常老和尚講記音檔（ADR 0046、0049）。
// 伺服器匯入時在原文每句加 span.sn[data-j="講次.區塊"][data-ja="0|1"]（區塊＝所屬單位的起點），
// 並在播放列的 data-tracks 帶每講的音檔與時間區塊。
// 「單位」：老和尚讀誦一段原文，到下一次讀誦之前；可以跨到下一面錄音帶。
// 點一句原文：播放列定位到該單位的起點（不自動播放）、講記分頁與原文、合註整個單位一起標亮；
// 按「播放」才開始，播到單位結尾自動暫停，單位跨面時自動換面接著播。
// 「連續播放」開啟時單位結尾不暫停，接著播下一個單位。
import { buildUnits } from './lectureUnits.js';
import { parseHash, setHash } from './hashstate.js';
import { scrollRangeToTop } from './scrollto.js';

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
export function initLecture(tabs, barId = 'lect-bar') {
  const bar = document.getElementById(barId);
  const left = document.getElementById('yuanwen-content');
  if (!bar || !left || !tabs) return;
  const layer = bar.dataset.layer;
  // 日常講記是主播放列（id 無前綴、句子屬性 data-j）；廣海明月是第二條（前綴 gm-、data-g），
  // 兩條各管各的音檔與標亮，由分頁決定顯示哪一條（barswitch.js，ADR 0055）。
  const P = bar.dataset.prefix ?? '';
  const attr = bar.dataset.attr ?? 'j';
  const attrA = `${attr}a`;
  const name = bar.dataset.name ?? '講記';
  const primary = attr === 'j';
  const HL_NAME = primary ? 'lect-sel' : `lect-sel-${attr}`;
  const UNIT_CLS = primary ? 'is-lect-unit' : `is-${attr}-unit`;
  /** @type {{ord:number,title:string|null,audioUrl:string|null,blocks:[number,number|null,number][]}[]} */
  let tracks;
  try {
    tracks = JSON.parse(bar.dataset.tracks || '[]');
  } catch {
    return;
  }
  const byOrd = new Map(tracks.map((t) => [t.ord, t]));
  const audio = /** @type {HTMLAudioElement} */ (document.getElementById(`${P}lect-audio`));
  const $ = (id) => document.getElementById(P + id);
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
    if (!primary || !first.dataset[attr]) continue;
    // 沒有「合註」可跳的句子（沒有 .sent）由這裡負責鍵盤操作
    if (!first.querySelector('.sent[data-s]') && !first.closest('.sent[data-s]')) {
      first.setAttribute('role', 'button');
      first.tabIndex = 0;
    }
  }

  // 單位：把這一段所有講次接成一條，再依讀誦切開
  const { units, byBlock } = buildUnits(tracks, { perTrack: !primary });
  /**
   * 句子的 data-j 對到的單位。「講次.區塊」是自動切的單位（含它的區塊）；
   * 「講次.區塊~講次.區塊」是站主、班長指定的起迄段（ADR 0050），可以跨面。
   * 回傳 { unit, idx（自動單位的序號，起迄段取起段所在的單位）, key } 或 null。
   */
  const refCache = new Map();
  function unitForRef(ref) {
    if (!ref) return null;
    if (refCache.has(ref)) return refCache.get(ref);
    let r = null;
    const m = /^(\d+)\.(\d+)~(\d+)\.(\d+)$/.exec(ref);
    if (m) {
      const [o1, b1, o2, b2] = m.slice(1).map(Number);
      const i1 = tracks.findIndex((t) => t.ord === o1);
      const i2 = tracks.findIndex((t) => t.ord === o2);
      const parts = [];
      for (let i = i1; i1 >= 0 && i <= i2; i++) {
        const t = tracks[i];
        const bs = t.blocks ?? [];
        const from = i === i1 ? b1 : bs.findIndex((b) => b[2] === 1);
        const to = i === i2 ? b2 + 1 : bs.length;
        if (from < 0 || from >= to || !bs[from] || !bs[to - 1]) continue;
        parts.push({ ord: t.ord, from, to, t0: Number(bs[from][0]), t1: bs[to - 1][1] ?? null });
      }
      if (parts.length > 0) r = { unit: { parts, custom: true }, idx: byBlock.get(`${o1}.${b1}`) ?? null, key: ref };
    } else {
      const idx = byBlock.get(ref);
      if (idx !== undefined) r = { unit: units[idx], idx, key: ref };
    }
    refCache.set(ref, r);
    return r;
  }
  const sentUnitObj = (n) => unitForRef(frags.get(n)?.[0]?.dataset[attr])?.unit;
  const firstSentOf = (unit) => {
    for (const n of frags.keys()) if (sentUnitObj(n) === unit) return n;
    return null;
  };
  /** 修正儲存後本機更新：改成所屬單位的起點，同一單位的句子才有相同的 data-j */
  const unitKey = (ord, block) => {
    const u = byBlock.get(`${ord}.${block}`);
    const p0 = u === undefined ? null : units[u].parts[0];
    return p0 && p0.ord === ord ? `${p0.ord}.${p0.from}` : `${ord}.${block}`;
  };

  // 目前位置：單位、第幾段音檔（跨面時一個單位有兩段）
  let cur = null; // { unit, u（自動單位序號或 null）, pi, approx, fixed, n }
  let pending = null; // 等 metadata 載入後要跳的秒數
  let playAfterLoad = false; // 換到下一面的音檔後，載入完成就接著播
  let raf = 0;
  let lastTarget = null;
  let currentSrc = null;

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

  const curUnit = () => cur.unit;
  const curPart = () => curUnit().parts[cur.pi];
  function blocksOf(ord) {
    return byOrd.get(ord)?.blocks ?? [];
  }
  /** 一段音檔的起迄秒；終點不明（最後一段）時用音檔長度。 */
  function partRange(part) {
    const dur =
      Number.isFinite(audio.duration) && byOrd.get(part.ord)?.audioUrl === currentSrc
        ? audio.duration
        : null;
    return { start: part.t0, end: part.t1 ?? dur };
  }
  /** 有文字的區塊序號（修正模式顯示「第幾段」用）。 */
  function textBlocks(ord) {
    return blocksOf(ord)
      .map((b, i) => (b[2] ? i : -1))
      .filter((i) => i >= 0);
  }

  function render() {
    if (!cur) return;
    const unit = curUnit();
    const part = curPart();
    const t = byOrd.get(part.ord);
    const r = partRange(part);
    const nextT = unit.parts[cur.pi + 1] ? byOrd.get(unit.parts[cur.pi + 1].ord) : null;
    const prevT = cur.pi > 0 ? byOrd.get(unit.parts[cur.pi - 1].ord) : null;
    label.textContent =
      `${name} ${t?.title ?? ''}\u3000${fmt(r.start)} – ${r.end !== null ? fmt(r.end) : '結尾'}` +
      `\u3000（${cur.unit.custom ? '指定範圍' : `第 ${cur.u + 1}／${units.length} 單位`}${cur.approx ? '，解說中，位置約略' : ''}${cur.fixed ? '，人工修正' : ''}` +
      `${prevT ? `，接續 ${prevT.title ?? '上一面'} 結尾` : ''}` +
      `${nextT ? `，播完會接續 ${nextT.title ?? '下一面'}` : ''}）`;
    $('lb-prev').disabled = cur.u === null || cur.u <= 0;
    $('lb-next').disabled = cur.u === null || cur.u >= units.length - 1;
    updateProgress();
  }

  function updateProgress() {
    if (!cur) return;
    const r = partRange(curPart());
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
    const act = on ? '暫停' : '播放';
    playBtn.setAttribute('aria-label', act);
    playBtn.title = act;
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
  /** 一段音檔（連續幾個區塊）在講記分頁裡的範圍與段落元素。 */
  function rangeOf(part) {
    const item = itemEl(part.ord);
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
    const els = [...body.querySelectorAll('p, blockquote')].filter(
      (e) => range.intersectsNode(e) && e.textContent.trim() !== '',
    );
    return { range, els };
  }
  function paintHl({ scroll }) {
    clearHl();
    if (!cur) return;
    // 單位跨 A、B 兩面時，兩段一起標亮
    const parts = curUnit().parts.map(rangeOf).filter(Boolean);
    if (parts.length === 0) return;
    const els = parts.flatMap((p) => p.els);
    if (hasHighlightApi()) {
      CSS.highlights.set(HL_NAME, new Highlight(...parts.map((p) => p.range)));
    } else {
      for (const e of els) e.classList.add('is-sync-target');
      lastTarget = els;
    }
    if (scroll && tabs.current() === layer && parts[0]) {
      scrollRangeToTop(parts[0].range, panelEl() ?? document.body, smooth());
    }
  }

  /** 原文：點到的那一句 .is-lect-sel；同一單位的其他句 .is-lect-unit（廣海明月為 .is-g-unit）。 */
  function markLeft(n) {
    for (const [k, list] of frags) {
      const inUnit = cur !== null && sentUnitObj(k) === cur.unit;
      for (const el of list) {
        // 點到的那一句只由主播放列標（其他模組以它判斷「目前選了哪一句」）；第二條只標同單位的其他句
        el.classList.toggle(primary ? 'is-lect-sel' : `is-${attr}-sel`, k === n);
        el.classList.toggle(UNIT_CLS, inUnit && k !== n);
      }
    }
  }

  // 第二條播放列（廣海明月）只在它的分頁顯示時才載入音檔、標亮；其他時候先記下位置，切過去再套用
  let pendingPos = null;
  function place(ref, o) {
    if (primary || document.body.dataset.view === layer) setPos(ref, o);
    else pendingPos = { ref, o };
  }
  document.addEventListener('viewchange', (e) => {
    if (primary || e.detail?.layer !== layer || !pendingPos) return;
    const p = pendingPos;
    pendingPos = null;
    setPos(p.ref, { ...p.o, scroll: true, announce: false });
  });

  /** 定位到某單位（不播放）。ref 是原文句子 data-j 的內容。 */
  function setPos(ref, { approx = false, fixed = false, n = null, scroll = true, announce = true } = {}) {
    const r = unitForRef(ref);
    if (!r) {
      label.textContent = `找不到這一句對應的${name}位置。`;
      return;
    }
    const part0 = r.unit.parts[0];
    if (!loadTrack(part0.ord)) return;
    playAfterLoad = false;
    cur = { unit: r.unit, u: r.idx, pi: 0, approx, fixed, n };
    audio.pause();
    seekTo(part0.t0);
    render();
    paintHl({ scroll });
    markLeft(n);
    if (announce) say(`${name}音檔已定位到 ${fmt(part0.t0)}，按播放開始`);
  }

  /** 換到這個單位的第 pi 段音檔（可能是另一面）；wantPlay 時載入完成就播。u 是自動單位序號（指定範圍可為 null）。 */
  function goPart(unit, u, pi, wantPlay, { seekStart = true } = {}) {
    const part = unit.parts[pi];
    const changed = byOrd.get(part.ord)?.audioUrl !== currentSrc;
    if (!loadTrack(part.ord)) return;
    const sameUnit = cur?.unit === unit;
    cur = {
      unit,
      u,
      pi,
      approx: sameUnit ? cur.approx : false,
      fixed: sameUnit ? cur.fixed : false,
      n: sameUnit ? cur.n : firstSentOf(unit),
    };
    if (seekStart) seekTo(part.t0);
    render();
    if (!sameUnit) {
      markLeft(cur.n);
      paintHl({ scroll: true });
    }
    if (wantPlay) {
      if (changed) playAfterLoad = true;
      else play();
    }
  }
  const goUnit = (u, wantPlay, opts) => goPart(units[u], u, 0, wantPlay, opts);

  /** 到了這段音檔的結尾：同一單位還有下一面就換面接著播；連續播放時接著播下一個單位。 */
  function advance() {
    if (!cur || playAfterLoad) return false;
    const unit = curUnit();
    if (cur.pi < unit.parts.length - 1) {
      goPart(cur.unit, cur.u, cur.pi + 1, true);
      say(`已接續播放下一面 ${byOrd.get(curPart().ord)?.title ?? ''}`);
      return true;
    }
    if (settings.cont && cur.u !== null && cur.u < units.length - 1) {
      const next = units[cur.u + 1].parts[0];
      const part = curPart();
      // 同一面緊接著的下一個單位：不用重新定位，聲音不中斷
      const contiguous = next.ord === part.ord && Math.abs(next.t0 - (part.t1 ?? Infinity)) < 0.5;
      goUnit(cur.u + 1, true, { seekStart: !contiguous });
      return true;
    }
    return false;
  }

  /** 這是整段最後一面的結尾：提示可接著聽下一段。 */
  function endHint() {
    if (!cur || cur.u !== units.length - 1 || cur.pi !== curUnit().parts.length - 1) return;
    const a = document.querySelector('a[rel="next"][href]');
    label.textContent = '這一面已播完。';
    if (a) {
      const link = document.createElement('a');
      link.href = a.getAttribute('href');
      link.textContent = '接著聽下一段 ›';
      label.append('接續的內容在下一段：', link);
    }
  }

  // ───── 播放與單位結尾暫停 ─────
  function tick() {
    raf = 0;
    if (!cur || audio.paused) return;
    const r = partRange(curPart());
    const t = audio.currentTime;
    if (r.end !== null && t >= r.end - 0.03) {
      if (advance()) return;
      audio.pause();
      audio.currentTime = r.end;
      say(`本段${name}播完，已暫停`);
      endHint();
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
    // 片段已播完停在結尾：接著聽下一面（或下一個單位）
    const r = partRange(curPart());
    if (r.end !== null && audio.currentTime >= r.end - 0.05 && !settings.cont) {
      if (cur.pi < curUnit().parts.length - 1) {
        goPart(cur.unit, cur.u, cur.pi + 1, true);
        return;
      }
      if (cur.u !== null && cur.u < units.length - 1) {
        goUnit(cur.u + 1, true);
        return;
      }
    }
    for (const a of document.querySelectorAll('audio.lect-audio, audio.lb-audio')) {
      if (a !== audio) a.pause();
    }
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
  audio.addEventListener('ended', () => {
    if (playAfterLoad) return;
    if (advance()) return;
    setPlayingUi(false);
    endHint();
  });
  audio.addEventListener('loadedmetadata', () => {
    if (pending !== null) {
      audio.currentTime = pending;
      pending = null;
    }
    render();
    if (playAfterLoad) {
      playAfterLoad = false;
      play();
    }
  });
  audio.addEventListener('error', () => {
    playAfterLoad = false;
    label.textContent = `${name}音檔載入失敗，請稍後再試。`;
    setPlayingUi(false);
  });
  audio.addEventListener('timeupdate', updateProgress);
  // 其他播放器（講記分頁內各則的音檔）開始時，本播放列暫停
  document.addEventListener(
    'play',
    (e) => {
      if (e.target instanceof Element && e.target !== audio && e.target.matches('audio.lect-audio, audio.lb-audio')) {
        audio.pause();
      }
    },
    true,
  );

  playBtn.addEventListener('click', toggle);
  $('lb-back').addEventListener('click', () => step(-10));
  $('lb-fwd').addEventListener('click', () => step(10));
  function step(d) {
    if (!cur) return;
    const r = partRange(curPart());
    const max = r.end ?? (Number.isFinite(audio.duration) ? audio.duration : Infinity);
    const t = Math.min(Math.max(audio.currentTime + d, r.start), max);
    seekTo(t);
  }
  $('lb-replay').addEventListener('click', () => {
    if (!cur) return;
    goPart(cur.unit, cur.u, 0, true);
  });
  function move(dir) {
    if (!cur || cur.u === null) return;
    const u = cur.u + dir;
    if (u < 0 || u >= units.length) return;
    goUnit(u, !audio.paused);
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
    if (p && p.dataset.layer === layer && fix) openAllItems();
    if (p && p.dataset.layer === layer && cur) paintHl({ scroll: false });
  });
  // 分頁切換到講記：標亮並捲到對應段落（用 hashchange 以外的點擊事件偵測）
  document.addEventListener('click', (e) => {
    const tab = e.target instanceof Element ? e.target.closest('[role="tab"]') : null;
    if (tab && tab.dataset.layer === layer && cur) setTimeout(() => paintHl({ scroll: true }), 0);
  });


  // ───── 修正對應（站主、班長）與回報（一般同學）：ADR 0047 ─────
  const reader = document.querySelector('.reader');
  const scriptureCode = reader?.dataset.scripture ?? '';
  const segCode = reader?.dataset.segId ?? '';
  const csrf = document.querySelector('meta[name="csrf-token"]')?.content ?? '';
  const root = document.documentElement;
  const fixBar = $('lb-fix');
  const fixMsg = $('lb-fix-msg');
  const fixOpen = $('lb-fix-open');
  const reportBtn = $('lb-report');
  /** @type {{from:number|null,to:number|null,awaitEnd:boolean,target:{ord:number,block:number}|null,targetEnd:{ord:number,block:number}|null,awaitTargetEnd:boolean}|null} */
  let fix = null;
  let lastN = null;

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify(body),
    });
    let data = {};
    try {
      data = await res.json();
    } catch {
      // 略過
    }
    return { ok: res.ok, message: data.message ?? data.error ?? '操作失敗，請稍後再試。' };
  }

  function markFixRange() {
    for (const [k, list] of frags) {
      const on = fix && fix.from !== null && k >= fix.from && k <= (fix.to ?? fix.from);
      for (const el of list) el.classList.toggle('is-fix-range', Boolean(on));
    }
  }

  function updateFix() {
    if (!fix) return;
    markFixRange();
    const parts = [];
    if (fix.from === null) parts.push('① 在原文點要修正的起句');
    else if (fix.awaitEnd) parts.push(`已選第 ${fix.from} 句；再點迄句（只修這一句就按下一步）`);
    else parts.push(fix.from === fix.to ? `已選第 ${fix.from} 句` : `已選第 ${fix.from}～${fix.to} 句`);
    if (fix.from !== null) {
      const describe = (x) =>
        `${byOrd.get(x.ord)?.title ?? ''} 第 ${textBlocks(x.ord).indexOf(x.block) + 1} 段`;
      if (!fix.target) parts.push('② 到「講記」分頁點正確的起段');
      else if (fix.awaitTargetEnd) {
        parts.push(`② 已選講記起段 ${describe(fix.target)}；再點迄段（只對一段就直接儲存）`);
      } else if (fix.targetEnd) {
        parts.push(`② 已選講記 ${describe(fix.target)} 到 ${describe(fix.targetEnd)}`);
      } else parts.push(`② 已選講記 ${describe(fix.target)}（含它所屬的整個單位）`);
    }
    fixMsg.textContent = `修正模式：${parts.join('；')}`;
    $('lb-fix-save').disabled = !(fix.from !== null && fix.target);
    $('lb-fix-reset').disabled = fix.from === null;
  }

  /** 修正模式：把講記各則全部展開，才點得到段落。 */
  function openAllItems() {
    for (const d of panelEl()?.querySelectorAll('details.lect') ?? []) d.open = true;
  }

  function setFixMode(on) {
    fix = on
      ? { from: null, to: null, awaitEnd: false, target: null, targetEnd: null, awaitTargetEnd: false }
      : null;
    root.classList.toggle('lect-fix', on);
    if (fixBar) fixBar.hidden = !on;
    fixOpen?.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (!on) markFixRange();
    if (on) {
      openAllItems();
      updateFix();
    }
    say(on ? '已進入修正模式' : '已離開修正模式');
  }

  function fixPickSentence(n) {
    if (!fix) return;
    if (fix.from === null || !fix.awaitEnd) {
      fix.from = n;
      fix.to = n;
      fix.awaitEnd = true;
    } else {
      fix.to = Math.max(fix.from, n);
      fix.from = Math.min(fix.from, n);
      fix.awaitEnd = false;
    }
    updateFix();
  }

  /** 講記分頁裡被點到的段落 → 區塊序號（在它之前的時間標記數）。 */
  function blockOfNode(node) {
    const item = node.closest('details.lect');
    const body = item?.querySelector('.content');
    if (!item || !body || !body.contains(node)) return null;
    const para = node.closest('p, blockquote');
    if (!para || !body.contains(para)) return null;
    let j = 0;
    for (const m of body.querySelectorAll('span.tc')) {
      if (m.compareDocumentPosition(para) & Node.DOCUMENT_POSITION_FOLLOWING) j++;
    }
    return { ord: Number(item.dataset.ord), block: j };
  }

  document.addEventListener('click', (e) => {
    if (!fix || !(e.target instanceof Element)) return;
    const panel = e.target.closest('[role="tabpanel"]');
    if (!panel || panel.dataset.layer !== layer || e.target.closest('summary, button, a, audio')) return;
    const sel = getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim() !== '') return;
    const hit = blockOfNode(e.target);
    if (!hit) return;
    if (!blocksOf(hit.ord)[hit.block]?.[2]) {
      say('這裡沒有文字，請點有講記文字的段落');
      return;
    }
    // 先點起段、再點迄段（和選原文句子一樣）；迄段在起段之前時自動對調
    const order = (x) => tracks.findIndex((t) => t.ord === x.ord) * 100000 + x.block;
    if (!fix.target || !fix.awaitTargetEnd) {
      fix.target = hit;
      fix.targetEnd = null;
      fix.awaitTargetEnd = true;
    } else {
      const [a, b] = order(hit) < order(fix.target) ? [hit, fix.target] : [fix.target, hit];
      fix.target = a;
      fix.targetEnd = order(a) === order(b) ? null : b;
      fix.awaitTargetEnd = false;
    }
    const ref = fix.targetEnd
      ? `${fix.target.ord}.${fix.target.block}~${fix.targetEnd.ord}.${fix.targetEnd.block}`
      : `${fix.target.ord}.${fix.target.block}`;
    setPos(ref, { scroll: false, announce: false });
    updateFix();
  });

  fixOpen?.addEventListener('click', () => setFixMode(!fix));
  $('lb-fix-exit')?.addEventListener('click', () => setFixMode(false));
  $('lb-fix-save')?.addEventListener('click', async () => {
    if (!fix || fix.from === null || !fix.target) return;
    const { from, to, target, targetEnd } = fix;
    const r = await api('PUT', '/api/lecture-fix', {
      scripture: scriptureCode,
      segment: segCode,
      from,
      to,
      item: target.ord,
      block: target.block,
      ...(targetEnd ? { toItem: targetEnd.ord, toBlock: targetEnd.block } : {}),
    });
    if (!r.ok) {
      fixMsg.textContent = `沒有儲存：${r.message}`;
      say(r.message);
      return;
    }
    const key = targetEnd
      ? `${target.ord}.${target.block}~${targetEnd.ord}.${targetEnd.block}`
      : unitKey(target.ord, target.block);
    for (let k = from; k <= to; k++) {
      for (const el of frags.get(k) ?? []) {
        el.dataset[attr] = key;
        el.dataset[attrA] = '2';
      }
    }
    fix.from = null;
    fix.to = null;
    fix.awaitEnd = false;
    fix.target = null;
    fix.targetEnd = null;
    fix.awaitTargetEnd = false;
    updateFix();
    fixMsg.textContent = `${r.message}可繼續修正，或離開修正模式。`;
    say(r.message);
  });
  $('lb-fix-reset')?.addEventListener('click', async () => {
    if (!fix || fix.from === null) return;
    const r = await api('DELETE', '/api/lecture-fix', {
      scripture: scriptureCode,
      segment: segCode,
      from: fix.from,
      to: fix.to,
    });
    if (!r.ok) {
      fixMsg.textContent = `沒有還原：${r.message}`;
      return;
    }
    say(r.message);
    location.reload(); // 重新取得自動對應
  });
  reportBtn?.addEventListener('click', async () => {
    if (lastN === null) return;
    reportBtn.disabled = true;
    const r = await api('POST', '/api/lecture-report', {
      scripture: scriptureCode,
      segment: segCode,
      n: lastN,
    });
    label.textContent = r.message;
    say(r.message);
    reportBtn.disabled = false;
  });

  // ───── 點原文一句 ─────
  function pick(el) {
    const n = Number(el.dataset.n);
    lastN = n;
    if (reportBtn) reportBtn.disabled = false;
    if (fix) {
      fixPickSentence(n);
      return;
    }
    const ref = el.dataset[attr];
    if (!ref) {
      label.textContent = `這一句沒有對到${name}音檔。`;
      pendingPos = null;
      markLeft(null);
      return;
    }
    place(ref, { approx: el.dataset[attrA] === '1', fixed: el.dataset[attrA] === '2', n, scroll: true });
    // 沒有「合註」可跳的句子：自己切到講記分頁（有合註的句子由 sync.js 處理）
    const hasSent = el.querySelector('.sent[data-s]') || el.closest('.sent[data-s]');
    if (!primary) return;
    if (!hasSent) setHash({ s: n });
    const here = tabs.current();
    const stay = ['gm-lect-bar', 'zr-data'].some((id) => document.getElementById(id)?.dataset.layer === here);
    if (!hasSent && here !== layer && here !== 'hezhu' && here !== 'comments' && !stay && tabs.usable(layer)) {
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
  if (first?.dataset[attr]) {
    place(first.dataset[attr], { approx: first.dataset[attrA] === '1', fixed: first.dataset[attrA] === '2', n: s0, scroll: false, announce: false });
  }
  addEventListener('hashchange', () => {
    const s = parseHash().s;
    const el = s !== null ? frags.get(s)?.[0] : null;
    if (!el?.dataset[attr] || (cur && cur.n === s)) return;
    place(el.dataset[attr], { approx: el.dataset[attrA] === '1', fixed: el.dataset[attrA] === '2', n: s, scroll: false, announce: false });
  });
  setPlayingUi(false);
}
