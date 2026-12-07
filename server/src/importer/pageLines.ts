import type { LUnit, SentLoc } from './alignSentences.js';

/**
 * 原文每句的書本頁行（ADR 0045）。
 *
 * 原文 HTML 有準確的頁碼標記（〔P.7〕），但沒有行數；每頁固定 13 行、每行約 36 字。
 * 這裡把全經典的原文串成一條字串流，依「換段落換行、每行排滿即折」的簡單排版模擬估出每個字在第幾行，
 * 再用講記的「廣論段落：P6-L7 ~ P6-LL5 起首……結尾」當定點：
 *   - 起首用語剛好是某一句的句首 → 該句頁行精確（approx=false）；
 *   - 同一頁有定點 → 用來校正該頁的每行字數；
 *   - 其餘為估算（approx=true）。
 * 文中頁碼與段的頁範圍不符的段（止觀的原文取自另一版本）改以段的起訖頁內插，全部為估算。
 * 純函式，不碰資料庫；結果只與輸入有關（冪等）。
 */

export const LINES_PER_PAGE = 13;
/**
 * 例外頁：第 1 頁是書名頁，全頁只有 9 行（頁首標題不在行內，LL1＝第 9 行，由講記頁行驗證）；
 * P.175、230、285、290 標題較多，原書排了 14 行（由原書 PDF 排版得知，ADR 0064）。
 */
export const PAGE_LINES: Readonly<Record<number, number>> = {
  1: 9,
  175: 14,
  230: 14,
  285: 14,
  290: 14,
};
export const linesOnPage = (page: number) => PAGE_LINES[page] ?? LINES_PER_PAGE;
/** 這些頁的標題（h1–h6）不占行 */
const HEADING_FREE_PAGES = new Set([1]);
/** 每行字數（預設值，每頁可由定點校正） */
export const CHARS_PER_LINE = 36;
/** 段落首行縮排（占的格數） */
export const INDENT = 1;
/** 每頁校正行寬時嘗試的範圍 */
const C_MIN = 33;
const C_MAX = 40;
const C_STEP = 0.5;
/** 內插用：每頁平均占格數（在有頁碼標記的段實測中位數 442） */
export const RANGE_DENSITY = 440;

// ───────────────────────── 講記的「廣論段落」 ─────────────────────────

export interface LineRef {
  page: number;
  /** 1–13（少數頁 14），由頁首算起 */
  line: number;
}

/** `P6-L7`＝第 6 頁由上數第 7 行；`P6-LL5`＝由下數第 5 行（LL1＝最後一行）。 */
export function parseLineRef(s: string): LineRef | null {
  const m = /^P(\d+)-(LL?)(\d+)$/.exec(s.trim());
  if (!m) return null;
  const page = Number(m[1]);
  const k = Number(m[3]);
  if (page < 1 || k < 1) return null;
  const n = linesOnPage(page);
  if (k > n) return null;
  return { page, line: m[2] === 'L' ? k : n + 1 - k };
}

export interface RangeAnchor {
  start: LineRef;
  end: LineRef | null;
  /** 起首用語（引文開頭）；可含標點，比對時只看漢字 */
  startPhrase: string;
  endPhrase: string;
}

/** 解析 range 欄位裡的「廣論段落：…」；手抄頁/行等其他欄位不採用。 */
export function parseRangeAnchor(range: string | null | undefined): RangeAnchor | null {
  if (!range) return null;
  const m =
    /廣論段落[：:]\s*(?:廣論段落\s*)?(P\d+-LL?\d+)(?:\s*~\s*(P\d+-LL?\d+))?\s*([^；;]*)/.exec(
      range,
    );
  if (!m) return null;
  const start = parseLineRef(m[1]!);
  if (!start) return null;
  const end = m[2] ? parseLineRef(m[2]) : null;
  const phrase = (m[3] ?? '').trim();
  const parts = phrase.split(/…+|⋯+|\.{3,}/);
  return {
    start,
    end,
    startPhrase: (parts[0] ?? '').trim(),
    endPhrase: parts.length > 1 ? parts.slice(1).join('').trim() : '',
  };
}

// ───────────────────────── 輸入與輸出 ─────────────────────────

export interface SegInput {
  segId: string;
  startPage: number | null;
  endPage: number | null;
  units: LUnit[];
  /** 每句第一個漢字在 units 的位置（句序號＝索引＋1） */
  sentStarts: number[];
  /** 福智版每行起點（ADR 0064，由原書 PDF 排版得來）；有的話優先於估算 */
  lineMarks?: { u: number; page: number; line: number }[];
}

export interface PageLineResult {
  /** 每段每句的頁行（頁碼不明者為 null） */
  bySeg: Map<string, (SentLoc | null)[]>;
  stats: PageLineStats;
}

export interface PageLineStats {
  sentences: number;
  /** 精確（講記定點）的句數 */
  exact: number;
  /** 有頁行（含估算）的句數 */
  located: number;
  /** 頁碼取自文中標記／取自段起訖頁內插的句數 */
  byMarker: number;
  byRange: number;
  /** 頁行直接取自福智版 PDF 行標記的句數（ADR 0064） */
  lineMarked: number;
  /** 行標記句中同時有講記定點者：頁行一致／不一致的句數 */
  anchorAgree: number;
  anchorDisagree: number;
  /** 解析並定位成功的講記定點數 */
  anchorsLocated: number;
  anchorsTotal: number;
}

// ───────────────────────── 字串流 ─────────────────────────

type Mode = 'marker' | 'range' | 'none';

interface Stream {
  n: number;
  ch: string[];
  para: Int32Array;
  han: Uint8Array;
  outline: Uint8Array;
  head: Uint8Array;
  /** 頁碼標記單位（本身不是字） */
  marker: Int32Array;
  seg: Int32Array;
  mode: Mode[];
  /** 有標記的段：每個單位所在頁（-1＝無）；內插的段：內插頁 */
  page: Int32Array;
  /** 內插的段的預設行（其餘由排版模擬） */
  rangeLine: Uint8Array;
  /** 連續同頁的單位範圍（只含 marker 模式） */
  pages: PageGroup[];
  /** 只有科判標籤（沒有正文漢字）的段落序號：不另起一行，接在上一段行尾 */
  outlineOnly: Set<number>;
}

interface PageGroup {
  page: number;
  from: number;
  /** 不含 */
  to: number;
  /** 頁首之前最後一個文字單位的段落序號（判斷頁碼是否切在段落中間） */
  prevPara: number;
}

/** 字占的格數：頓點與空白控制字元不占格，其餘（含標點、科判標籤的字）都占 1 格。 */
const weightOf = (ch: string) => (ch === '‧' || ch === '\n' || ch === '\r' || ch === '\t' ? 0 : 1);

function modeOf(seg: SegInput, prev: Mode): Mode {
  const markers = seg.units.filter((u) => u.marker !== null).map((u) => u.marker!);
  const { startPage: sp, endPage: ep } = seg;
  if (markers.length > 0) {
    const ok = markers.every((m) => (sp === null || m >= sp) && (ep === null || m <= ep));
    if (ok) return 'marker';
    return sp !== null && ep !== null ? 'range' : 'none';
  }
  // 沒有任何頁碼標記：前一段是有標記的、且本段只在一頁內 → 接續前一段的頁
  if (sp !== null && ep === sp && prev === 'marker') return 'marker';
  return sp !== null && ep !== null ? 'range' : 'none';
}

function buildStream(segs: SegInput[], forceRange = false): Stream {
  let total = 0;
  for (const s of segs) total += s.units.length;
  const st: Stream = {
    n: total,
    ch: new Array<string>(total),
    para: new Int32Array(total),
    han: new Uint8Array(total),
    outline: new Uint8Array(total),
    head: new Uint8Array(total),
    marker: new Int32Array(total).fill(-1),
    seg: new Int32Array(total),
    mode: [],
    page: new Int32Array(total).fill(-1),
    rangeLine: new Uint8Array(total),
    pages: [],
    outlineOnly: new Set(),
  };
  let g = 0;
  let paraBase = 0;
  let prevMode: Mode = 'none';
  let cur: number | null = null; // 目前頁（marker 模式）
  let group: PageGroup | null = null;
  let lastTextPara = -1;
  let t: number | null = null; // 內插模式的絕對頁座標（頁＋小數）
  for (const [si, seg] of segs.entries()) {
    const mode: Mode =
      forceRange && seg.startPage !== null && seg.endPage !== null
        ? 'range'
        : modeOf(seg, prevMode);
    st.mode.push(mode);
    let maxPara = 0;
    const base = g;
    for (const u of seg.units) {
      st.ch[g] = u.ch;
      st.para[g] = paraBase + u.para;
      maxPara = Math.max(maxPara, u.para);
      st.han[g] = u.han ? 1 : 0;
      st.outline[g] = u.outline ? 1 : 0;
      st.head[g] = u.head ? 1 : 0;
      st.marker[g] = u.marker ?? -1;
      st.seg[g] = si;
      g++;
    }
    paraBase += maxPara + 2;
    const hasBody = new Set<number>();
    const seen = new Set<number>();
    for (let i = base; i < g; i++) {
      seen.add(st.para[i]!);
      if (st.han[i] && !st.outline[i]) hasBody.add(st.para[i]!);
    }
    for (const p of seen) if (!hasBody.has(p)) st.outlineOnly.add(p);

    if (mode === 'marker') {
      // 頁碼遺失：本段起頁大於目前頁 → 段首換頁
      const first = seg.units.find((u) => u.marker !== null || u.ch !== '');
      const sp = seg.startPage;
      if (sp !== null && (cur === null || sp > cur) && (first?.marker ?? null) === null) {
        cur = sp;
        group = { page: cur, from: base, to: base, prevPara: lastTextPara };
        st.pages.push(group);
      }
      for (let i = base; i < g; i++) {
        if (st.marker[i]! >= 0) {
          cur = st.marker[i]!;
          group = { page: cur, from: i, to: i, prevPara: lastTextPara };
          st.pages.push(group);
          st.page[i] = cur;
          continue;
        }
        if (cur === null) continue; // 第一個頁碼之前：頁不明
        if (!group) {
          group = { page: cur, from: i, to: i, prevPara: lastTextPara };
          st.pages.push(group);
        }
        st.page[i] = cur;
        lastTextPara = st.para[i]!;
        group.to = i + 1;
      }
      // 本段結束時 group.to 已含最後一個字；marker 單位自己也算在群組內
      t = null;
    } else if (mode === 'range') {
      // 以段的起訖頁內插：從前一段的結尾位置（同一頁時）接續，至少到達 endPage
      const sp = seg.startPage!;
      const ep = seg.endPage!;
      let w = 0;
      for (let i = base; i < g; i++) w += weightOf(st.ch[i]!);
      let ts = sp;
      if (t !== null && t >= sp) ts = Math.min(t, sp + 0.999);
      let te = ts + w / RANGE_DENSITY;
      te = Math.min(Math.max(te, ep), ep + 0.999);
      if (te < ts) te = ts;
      let acc = 0;
      for (let i = base; i < g; i++) {
        const x = w > 0 ? ts + ((te - ts) * acc) / w : ts;
        acc += weightOf(st.ch[i]!);
        const p = Math.floor(x + 1e-9);
        st.page[i] = p;
        st.rangeLine[i] = Math.min(LINES_PER_PAGE, Math.floor((x - p) * LINES_PER_PAGE + 1e-9) + 1);
      }
      t = te;
      cur = null;
      group = null;
    } else {
      t = null;
      cur = null;
      group = null;
    }
    prevMode = mode;
  }
  return st;
}

// ───────────────────────── 排版模擬 ─────────────────────────

/**
 * 一頁的排版：把該頁每個單位（from..to）所在行（1 起算，最多 13）寫進 out[i - base]。
 * base 傳 0 則 out 以全域位置索引；傳 pg.from 則 out 只需容納這一頁。
 */
function simulatePage(st: Stream, pg: PageGroup, c: number, out: Uint8Array, base: number): void {
  let line = 1;
  let col = 0;
  let lastPara = pg.prevPara;
  for (let i = pg.from; i < pg.to; i++) {
    if (st.marker[i]! >= 0) {
      out[i - base] = 1;
      continue;
    }
    if (st.head[i] && HEADING_FREE_PAGES.has(pg.page)) {
      out[i - base] = 1;
      continue;
    }
    const p = st.para[i]!;
    if (p !== lastPara) {
      // 只有科判標籤的段落（如「今初」）接在上一段行尾，不另起一行
      if (!(st.outlineOnly.has(p) && col > 0)) {
        if (col > 0) line++;
        col = INDENT;
      }
      lastPara = p;
    }
    const w = weightOf(st.ch[i]!);
    if (col + w > c + 1e-9 && col > 0) {
      line++;
      col = 0;
    }
    out[i - base] = Math.min(linesOnPage(pg.page), line);
    col += w;
  }
}

// ───────────────────────── 定點 ─────────────────────────

export interface AnchorInput {
  /** 這則講記所在的段（同頁出現多處時，優先採用此段內的那一處） */
  segId: string;
  anchor: RangeAnchor;
}

interface Point {
  pos: number;
  line: number;
  anchor: number;
  kind: 's' | 'e';
}

/**
 * 比對用的單字編碼：補充平面的漢字（如 𠵽）在 JS 字串占兩個單位，會使索引與單位位置錯開，
 * 所以每個字都換成恰好一個 UTF-16 單位（補充平面字對應到私用區）。
 */
function makeEncoder() {
  const extra = new Map<string, string>();
  const enc = (ch: string) => {
    if (ch.length === 1) return ch;
    let v = extra.get(ch);
    if (!v) {
      v = String.fromCharCode(0xe000 + extra.size);
      extra.set(ch, v);
    }
    return v;
  };
  const phrase = (s: string) =>
    [...s]
      .filter((ch) => /^\p{Script=Han}$/u.test(ch))
      .map(enc)
      .join('');
  return { enc, phrase };
}

function locatePoints(st: Stream, segs: SegInput[], anchors: AnchorInput[]): Point[] {
  const { enc, phrase: hanOnly } = makeEncoder();
  const idx: number[] = [];
  let hs = '';
  for (let i = 0; i < st.n; i++) {
    if (st.han[i] && st.mode[st.seg[i]!] === 'marker' && st.page[i]! >= 0) {
      idx.push(i);
      hs += enc(st.ch[i]!);
    }
  }
  const segIndex = new Map(segs.map((s, i) => [s.segId, i]));
  const hits = (phrase: string, page: number, atEnd: boolean): number[] => {
    const out: number[] = [];
    if (phrase.length < 2) return out;
    for (let j = hs.indexOf(phrase); j >= 0; j = hs.indexOf(phrase, j + 1)) {
      // 同一個比對必須在原文中連續（不跨過頁碼標記以外的間隔）：以位置差檢查
      const a = idx[j]!;
      const b = idx[j + phrase.length - 1]!;
      if (b - a > phrase.length * 4 + 40) continue;
      const pos = atEnd ? b : a;
      if (st.page[pos] === page) out.push(pos);
    }
    return out;
  };
  const pick = (found: number[], segId: string): number | null => {
    if (found.length === 1) return found[0]!;
    if (found.length === 0) return null;
    const si = segIndex.get(segId);
    const inSeg = found.filter((p) => st.seg[p] === si);
    return inSeg.length === 1 ? inSeg[0]! : null;
  };
  const points: Point[] = [];
  for (const [ai, a] of anchors.entries()) {
    const s = pick(hits(hanOnly(a.anchor.startPhrase), a.anchor.start.page, false), a.segId);
    if (s !== null) points.push({ pos: s, line: a.anchor.start.line, anchor: ai, kind: 's' });
    if (a.anchor.end && a.anchor.endPhrase) {
      const e = pick(hits(hanOnly(a.anchor.endPhrase), a.anchor.end.page, true), a.segId);
      if (e !== null) points.push({ pos: e, line: a.anchor.end.line, anchor: ai, kind: 'e' });
    }
  }
  return points;
}

/** 該頁各種行寬下，定點位置的行；選誤差最小者（同分取最接近預設值）。 */
function calibrate(st: Stream, pg: PageGroup, pts: Point[], scratch: Uint8Array): number {
  if (pts.length === 0) return CHARS_PER_LINE;
  let best = CHARS_PER_LINE;
  let bestKey: [number, number] | null = null;
  for (let c = C_MIN; c <= C_MAX + 1e-9; c += C_STEP) {
    simulatePage(st, pg, c, scratch, pg.from);
    let err = 0;
    for (const p of pts) err += Math.abs(scratch[p.pos - pg.from]! - p.line);
    const key: [number, number] = [err, Math.abs(c - CHARS_PER_LINE)];
    if (!bestKey || key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) {
      bestKey = key;
      best = c;
    }
  }
  return best;
}

function groupByPage(st: Stream, points: Point[]): Map<number, Point[]> {
  const m = new Map<number, Point[]>();
  for (const p of points) {
    const page = st.page[p.pos]!;
    const arr = m.get(page);
    if (arr) arr.push(p);
    else m.set(page, [p]);
  }
  return m;
}

/** 全部頁的行（預設行寬；有定點的頁用校正後的行寬）。 */
function layoutAll(st: Stream, points: Point[]): Uint8Array {
  const lines = new Uint8Array(st.n);
  const byPage = groupByPage(st, points);
  const scratch = new Uint8Array(st.n);
  for (const pg of st.pages) {
    const pts = byPage.get(pg.page) ?? [];
    const c = pts.length > 0 ? calibrate(st, pg, pts, scratch) : CHARS_PER_LINE;
    simulatePage(st, pg, c, lines, 0);
  }
  for (let i = 0; i < st.n; i++) {
    if (st.mode[st.seg[i]!] === 'range') lines[i] = st.rangeLine[i]!;
  }
  return lines;
}

// ───────────────────────── 主函式 ─────────────────────────

/** 句首（第一個漢字）所在位置之前緊貼的科判標籤字，也算同一個定點位置。 */
function bodyStartAfter(st: Stream, pos: number): number {
  let i = pos;
  while (i < st.n && (st.outline[i] || !st.han[i]) && i - pos < 60) i++;
  return i;
}

export function computePageLines(segs: SegInput[], anchors: AnchorInput[]): PageLineResult {
  const st = buildStream(segs);
  const points = locatePoints(st, segs, anchors);
  const lines = layoutAll(st, points);

  // 精確：定點的起首位置（略過緊貼的科判標籤）剛好是某句的句首
  const exact = new Map<number, number>();
  for (const p of points) {
    if (p.kind !== 's') continue;
    const at = bodyStartAfter(st, p.pos);
    if (!exact.has(at)) exact.set(at, p.line);
  }

  const stats: PageLineStats = {
    sentences: 0,
    exact: 0,
    located: 0,
    byMarker: 0,
    byRange: 0,
    lineMarked: 0,
    anchorAgree: 0,
    anchorDisagree: 0,
    anchorsLocated: new Set(points.map((p) => p.anchor)).size,
    anchorsTotal: anchors.length,
  };
  const bySeg = new Map<string, (SentLoc | null)[]>();
  let base = 0;
  // 行標記：跨段沿用上一個標記（段首可能落在一行的中間）；頁碼與本段起訖頁差太遠就不採用
  let carry: { page: number; line: number } | null = null;
  for (const [si, seg] of segs.entries()) {
    const out: (SentLoc | null)[] = [];
    const marks = seg.lineMarks ?? [];
    let k = 0;
    for (const u of seg.sentStarts) {
      stats.sentences++;
      while (k < marks.length && marks[k]!.u <= u) carry = marks[k++]!;
      const lo = seg.startPage === null ? null : seg.startPage - 1;
      const hi =
        (seg.endPage ?? seg.startPage) === null ? null : (seg.endPage ?? seg.startPage)! + 1;
      // 原書這一頁沒有行標記（沒有排出行的頁，如 P.1、6、222、243）：文中頁碼比標記新，改用估算
      const here = st.mode[si] === 'marker' ? st.page[base + u]! : -1;
      if (
        carry &&
        (here < 0 || here === carry.page) &&
        (lo === null || carry.page >= lo) &&
        (hi === null || carry.page <= hi)
      ) {
        const ex0 = exact.get(base + u);
        if (ex0 !== undefined) {
          // 講記定點（手抄稿標的頁行）與原書排版對照：用來看講記頁行的可信度
          if (ex0 === carry.line && st.page[base + u] === carry.page) stats.anchorAgree++;
          else stats.anchorDisagree++;
        }
        out.push({ page: carry.page, line: carry.line, approx: false, byRange: false });
        stats.located++;
        stats.exact++;
        stats.lineMarked++;
        continue;
      }
      const g = base + u;
      const page = st.page[g]!;
      if (page < 0) {
        out.push(null);
        continue;
      }
      const ex = exact.get(g);
      const line = ex ?? lines[g]!;
      out.push({
        page,
        line,
        approx: ex === undefined,
        byRange: ex === undefined && st.mode[si] === 'range',
      });
      stats.located++;
      if (ex !== undefined) stats.exact++;
      if (st.mode[si] === 'marker') stats.byMarker++;
      else stats.byRange++;
    }
    bySeg.set(seg.segId, out);
    base += seg.units.length;
  }
  return { bySeg, stats };
}

// ───────────────────────── 準確度評估（ADR 0045、資料測試） ─────────────────────────

export interface Accuracy {
  points: number;
  /** 預設行寬（不用任何定點）：精確／差 ≤1 行的比例 */
  model: { exact: number; within1: number };
  /** 留一法：每則講記輪流抽掉，用其餘定點校正後預測它 */
  leaveOneOut: { exact: number; within1: number };
  /** 預測誤差（預測 − 實際）分布 */
  errors: Record<string, number>;
  /** 逐點明細（除錯與報告用） */
  details: Array<{
    page: number;
    line: number;
    model: number;
    loo: number;
    kind: 's' | 'e';
    text: string;
  }>;
}

/**
 * 以講記的頁行當作標準答案，量測估算的準確度。
 * 「模型」：不用任何定點；「留一法」：每則講記輪流抽掉，其餘定點校正後預測被抽掉者。
 */
export function evaluateAccuracy(segs: SegInput[], anchors: AnchorInput[]): Accuracy {
  const st = buildStream(segs);
  const points = locatePoints(st, segs, anchors);
  // 同一位置多筆：保留第一筆
  const seen = new Set<number>();
  const uniq = points.filter((p) => (seen.has(p.pos) ? false : (seen.add(p.pos), true)));
  const byPage = groupByPage(st, points);
  const pageOf = new Map(st.pages.map((p) => [p.page, p]));
  const scratch = new Uint8Array(st.n);
  const cache = new Map<string, Uint8Array>();
  /** 該頁在行寬 c 下 pos 所在行 */
  const lineAt = (pos: number, page: number, c: number) => {
    const pg = pageOf.get(page)!;
    const key = `${page}|${c}`;
    let arr = cache.get(key);
    if (!arr) {
      arr = new Uint8Array(pg.to - pg.from);
      simulatePage(st, pg, c, arr, pg.from);
      cache.set(key, arr);
    }
    return arr[pos - pg.from]!;
  };
  const tally = (errs: number[]) => ({
    exact: errs.filter((e) => e === 0).length / errs.length,
    within1: errs.filter((e) => Math.abs(e) <= 1).length / errs.length,
  });
  const modelErrs: number[] = [];
  const looErrs: number[] = [];
  const details: Accuracy['details'] = [];
  for (const p of uniq) {
    const page = st.page[p.pos]!;
    const model = lineAt(p.pos, page, CHARS_PER_LINE);
    const rest = (byPage.get(page) ?? []).filter((q) => q.anchor !== p.anchor && q.pos !== p.pos);
    const c = calibrate(st, pageOf.get(page)!, rest, scratch);
    const loo = lineAt(p.pos, page, c);
    modelErrs.push(model - p.line);
    looErrs.push(loo - p.line);
    details.push({
      page,
      line: p.line,
      model,
      loo,
      kind: p.kind,
      text: st.ch
        .slice(p.pos - (p.kind === 'e' ? 5 : 0), p.pos + (p.kind === 'e' ? 1 : 6))
        .join(''),
    });
  }
  const errors: Record<string, number> = {};
  for (const e of looErrs) errors[String(e)] = (errors[String(e)] ?? 0) + 1;
  return {
    points: uniq.length,
    model: tally(modelErrs),
    leaveOneOut: tally(looErrs),
    errors,
    details,
  };
}

export interface RangeProxyAccuracy {
  points: number;
  /** 頁碼完全正確的比例 */
  pageExact: number;
  /** 以「頁 × 13 ＋ 行」換成絕對行數後，差 ≤ 1 行／≤ 13 行（約一頁）的比例 */
  within1Line: number;
  withinOnePage: number;
  /** 絕對行數誤差的中位數與 90 百分位 */
  medianAbsError: number;
  p90AbsError: number;
  within3Lines: number;
}

/**
 * 內插法（止觀等頁碼不可靠的段）的準確度代理：把所有段都當成「沒有可信頁碼標記」，只用段的起訖頁內插，
 * 再與講記定點（取自有標記的段）比對。止觀本身沒有定點，只能用這個估計其表現。
 */
export function evaluateRangeProxy(segs: SegInput[], anchors: AnchorInput[]): RangeProxyAccuracy {
  const real = buildStream(segs);
  const points = locatePoints(real, segs, anchors);
  const proxy = buildStream(segs, true);
  const seen = new Set<number>();
  const uniq = points.filter((p) => (seen.has(p.pos) ? false : (seen.add(p.pos), true)));
  let pageOk = 0;
  let w1 = 0;
  let wp = 0;
  let w3 = 0;
  const errs: number[] = [];
  for (const p of uniq) {
    const truePage = real.page[p.pos]!;
    const n = linesOnPage(truePage);
    const predPage = proxy.page[p.pos]!;
    if (predPage === truePage) pageOk++;
    const d = Math.abs(
      predPage * LINES_PER_PAGE +
        proxy.rangeLine[p.pos]! -
        (truePage * LINES_PER_PAGE + Math.min(p.line, n)),
    );
    if (d <= 1) w1++;
    if (d <= LINES_PER_PAGE) wp++;
    if (d <= 3) w3++;
    errs.push(d);
  }
  errs.sort((a, b) => a - b);
  return {
    points: uniq.length,
    pageExact: pageOk / uniq.length,
    within1Line: w1 / uniq.length,
    withinOnePage: wp / uniq.length,
    medianAbsError: errs[Math.floor(errs.length / 2)] ?? 0,
    p90AbsError: errs[Math.floor(errs.length * 0.9)] ?? 0,
    within3Lines: w3 / uniq.length,
  };
}
