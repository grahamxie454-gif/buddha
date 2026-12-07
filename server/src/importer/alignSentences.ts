import { Parser } from 'htmlparser2';

/**
 * 逐句對應（ADR 0029、0043）：匯入時把「原文」切句，並在「四家合註」找出每一句引文開始的位置。
 *
 * - 原文：每句包成 `<span class="sent" data-s="N">`（N 從 1 起算；句子橫跨行內標記時分成多段，同一個 N）。
 * - 合註：在 N 句引文開始處插入 `<span class="hz-anchor" data-s="N"></span>`（空的、不佔版面）。
 * - 對不到的句子：原文不包裝、合註不放標記（畫面上就沒有可點的效果）。
 * - 只插入標記，不改動任何文字；輸入若已有這些標記，先移除再重算（冪等）。
 *
 * 切句規則：以「。」切句，緊接其後的右引號／右括號跟著前一句（「。」」整體屬於前一句）；
 * 「」『』內的「。」不切開引文，引文在其結尾的「。」」才算句尾；引文累積超過 QUOTE_MAX_HAN 個漢字時，
 * 其中的「。」也可切（避免整段長引文變成一句）；段落（區塊元素）邊界一定換句，引號層級不因換段重置。
 * 科判標記（scripture-outline）與頁碼（pg）不算句子文字。
 *
 * 頁行（ADR 0045）：另可傳入每句的頁行（locs），所有句子（不只對到合註者）各包一層
 * `<span class="sn" data-n="N" data-p="頁" data-l="行" data-a="1 或 0">`（只有句子的第一段帶 data-p/l/a）；
 * 能跳到合註的句子，`sent` 包在 `sn` 裡面，所以 `.sent[data-s]` 的意義不變。
 *
 * 對齊：兩邊都只留漢字，合註排除夾註與科判文字，做「錨點＋最長共同子序列」的字元對齊
 * （容許用字不同、漏字、多字），再把每句第一個對到的字轉成合註裡的文字位置。
 */

export interface AlignResult {
  yuanwen: string;
  hezhu: string;
  /** 句子總數（有漢字者） */
  total: number;
  matched: number;
  unmatched: { n: number; text: string }[];
}

export interface SentenceInfo {
  n: number;
  text: string;
}

// ───────────────────────── 掃描 HTML：文字單位與位置 ─────────────────────────

interface Unit {
  /** 這個單位的原始碼位置（含實體整個）與結尾 */
  at: number;
  end: number;
  /** 解碼後的字元 */
  ch: string;
  /** 所在文字區段（事件序號） */
  ev: number;
  /** 所在區塊序號（段落邊界遞增） */
  block: number;
  /** 在科判標籤、頁碼內（不算原文） */
  outline: boolean;
  /** 在頁碼標記（pg）內 */
  pg: boolean;
  /** 在標題（h1–h6）內 */
  head: boolean;
  /** 在合註夾註內 */
  annot: boolean;
  /** 在科判標籤內時，最外層標籤的開啟事件序號 */
  oev: number;
}

interface Ev {
  kind: 'open' | 'close' | 'text';
  start: number;
  /** 不含 end 的結尾位置 */
  end: number;
  /** 該元素是科判標籤 */
  outline?: boolean;
  /** 關閉事件對應的開啟事件序號 */
  open?: number;
  name?: string;
  classes?: string;
}

/** 福智版每一行的起點標記（`<span class="lm" data-p data-l>`，ADR 0064）：u＝緊接其後的單位索引。 */
interface LineMark {
  u: number;
  page: number;
  line: number;
}

interface Scan {
  src: string;
  units: Unit[];
  evs: Ev[];
  lms: LineMark[];
}

const BLOCK_TAGS = new Set([
  ...['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'br', 'hr'],
  ...['ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'figure', 'figcaption'],
]);
const VOID_TAGS = new Set(['br', 'hr', 'img']);

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntity(e: string): string {
  const m = /^&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));$/i.exec(e);
  if (!m) return e;
  try {
    if (m[1]) return String.fromCodePoint(Number(m[1]));
    if (m[2]) return String.fromCodePoint(parseInt(m[2], 16));
  } catch {
    return e;
  }
  return NAMED[m[3]!.toLowerCase()] ?? e;
}

function scan(src: string): Scan {
  const units: Unit[] = [];
  const evs: Ev[] = [];
  const lms: LineMark[] = [];
  // 開啟中的元素：事件序號與是否為科判／夾註
  const stack: { name: string; ev: number; outline: boolean; annot: boolean; pg: boolean }[] = [];
  let outlineDepth = 0;
  let pgDepth = 0;
  let headDepth = 0;
  let outlineEv = -1;
  let annotDepth = 0;
  let block = 0;
  const parser = new Parser(
    {
      onopentag(name, attrs) {
        const classes = attrs['class'] ?? '';
        const outline = /\b(scripture-outline|pg)\b/.test(classes);
        const annot = /\bsupannotation-/.test(classes);
        const isPg = /\bpg\b/.test(classes);
        if (name === 'span' && /\blm\b/.test(classes)) {
          const page = Number(attrs['data-p']);
          const line = Number(attrs['data-l']);
          if (Number.isInteger(page) && Number.isInteger(line))
            lms.push({ u: units.length, page, line });
        }
        if (BLOCK_TAGS.has(name)) block++;
        evs.push({
          kind: 'open',
          start: parser.startIndex,
          end: parser.endIndex + 1,
          outline,
          name,
          classes,
        });
        if (VOID_TAGS.has(name)) return;
        stack.push({ name, ev: evs.length - 1, outline, annot, pg: isPg });
        if (/^h[1-6]$/.test(name)) headDepth++;
        if (isPg) pgDepth++;
        if (outline && outlineDepth++ === 0) outlineEv = evs.length - 1;
        if (annot) annotDepth++;
      },
      onclosetag(name, implied) {
        if (VOID_TAGS.has(name)) return;
        const top = stack.pop();
        if (!top) return;
        if (top.outline) outlineDepth--;
        if (top.pg) pgDepth--;
        if (/^h[1-6]$/.test(name)) headDepth--;
        if (top.annot) annotDepth--;
        if (BLOCK_TAGS.has(name)) block++;
        evs.push({
          kind: 'close',
          start: parser.startIndex,
          end: implied ? parser.startIndex : parser.endIndex + 1,
          outline: top.outline,
          open: top.ev,
          name,
        });
      },
      ontext(text) {
        const start = parser.startIndex;
        const ev = evs.length;
        evs.push({ kind: 'text', start, end: start + text.length });
        let i = 0;
        while (i < text.length) {
          let ch = String.fromCodePoint(text.codePointAt(i)!);
          let len = ch.length;
          if (ch === '&') {
            const m = /^&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.exec(text.slice(i, i + 12));
            if (m) {
              ch = decodeEntity(m[0]);
              len = m[0].length;
            }
          }
          units.push({
            at: start + i,
            end: start + i + len,
            ch,
            ev,
            block,
            outline: outlineDepth > 0,
            pg: pgDepth > 0,
            head: headDepth > 0,
            annot: annotDepth > 0,
            oev: outlineDepth > 0 ? outlineEv : -1,
          });
          i += len;
        }
      },
    },
    { decodeEntities: false },
  );
  parser.write(src);
  parser.end();
  return { src, units, evs, lms };
}

// ───────────────────────── 移除既有標記（冪等） ─────────────────────────

const OWN = /\b(sent|sn|hz-anchor)\b/;

/** 移除先前加上的 .sent 包裝與 .hz-anchor 標記，還原成原來的 HTML。 */
export function stripSync(html: string): string {
  if (
    !html.includes('class="sent"') &&
    !html.includes('class="sn"') &&
    !html.includes('class="hz-anchor"')
  ) {
    return html;
  }
  const s = scan(html);
  const cuts: [number, number][] = [];
  for (const [i, e] of s.evs.entries()) {
    if (e.kind === 'open' && e.name === 'span' && e.classes && OWN.test(e.classes)) {
      cuts.push([e.start, e.end]);
      const close = s.evs.find((c) => c.kind === 'close' && c.open === i);
      if (close) cuts.push([close.start, close.end]);
    }
  }
  cuts.sort((a, b) => b[0] - a[0]);
  let out = html;
  for (const [a, b] of cuts) out = out.slice(0, a) + out.slice(b);
  return out;
}

// ───────────────────────── 切句 ─────────────────────────

const isHan = (ch: string) => /^\p{Script=Han}$/u.test(ch);
const CLOSERS = new Set(['」', '』', '”', '’', '）', ')']);

interface Sent {
  /** 屬於這一句的單位（索引到 scan.units，不含科判／頁碼） */
  u: number[];
}

const OPENERS = new Set(['「', '『']);
const DEPTH_CLOSERS = new Set(['」', '』']);
/** 引文中的句子累積到這麼多漢字才允許在引文內的「。」切開（避免整段長引文變成一句） */
const QUOTE_MAX_HAN = 120;

function cut(units: Unit[]): Sent[] {
  const out: Sent[] = [];
  let cur: number[] = [];
  let han = 0;
  let lastBlock = -1;
  let depth = 0;
  let pending = false; // 句子已結束，只等右引號收尾
  let quoteStop = false; // 引文內剛出現「。」，若緊接右引號把引文關閉，句子就在那裡結束
  const flush = () => {
    if (cur.length > 0) out.push({ u: cur });
    cur = [];
    han = 0;
    pending = false;
    quoteStop = false;
  };
  for (const [i, u] of units.entries()) {
    if (u.outline) continue;
    if (lastBlock !== -1 && u.block !== lastBlock) flush();
    lastBlock = u.block;
    const closer = CLOSERS.has(u.ch);
    if (pending && !closer) flush();
    cur.push(i);
    if (isHan(u.ch)) han++;
    if (OPENERS.has(u.ch)) depth++;
    else if (DEPTH_CLOSERS.has(u.ch)) {
      depth = Math.max(0, depth - 1);
      if (quoteStop && depth === 0) pending = true;
    } else if (closer) {
      // 其他右括號、右引號：跟著前一句，不影響引文層級
    } else if (u.ch === '。') {
      if (depth === 0 || han >= QUOTE_MAX_HAN) pending = true;
      else quoteStop = true;
    } else quoteStop = false;
  }
  flush();
  return out;
}

const hanOf = (units: Unit[], s: Sent) => s.u.filter((i) => isHan(units[i]!.ch));
const textOf = (units: Unit[], s: Sent) => s.u.map((i) => units[i]!.ch).join('');

/** 原文切句（只回傳含漢字的句子；n 為 1 起算）。 */
export function splitSentences(html: string): SentenceInfo[] {
  const sc = scan(stripSync(html));
  return cut(sc.units)
    .filter((s) => hanOf(sc.units, s).length > 0)
    .map((s, i) => ({ n: i + 1, text: textOf(sc.units, s).trim() }));
}

/** 排版估算用的單位（pageLines.ts）：一個字、頁碼標記，或段落歸屬。 */
export interface LUnit {
  ch: string;
  /** 所在區塊序號（同一段落相同；換段落遞增） */
  para: number;
  han: boolean;
  /** 在科判標籤內（原書排在行文中，要占格） */
  outline: boolean;
  /** 在標題（h1–h6）內 */
  head: boolean;
  /** 頁碼標記（〔P.7〕）：此單位本身不是字，只表示從這裡起是第 N 頁 */
  marker: number | null;
}

export interface SentenceLayout {
  units: LUnit[];
  /** 每一句（n＝索引＋1）第一個漢字在 units 中的位置 */
  sentStarts: number[];
  /** 每一句的文字（去頭尾空白） */
  texts: string[];
  /** 福智版每行起點（u＝緊接其後的 units 索引）；沒有行標記的資料為空陣列 */
  lineMarks: { u: number; page: number; line: number }[];
}

/** 把原文 HTML 攤成排版估算用的單位序列與切句結果（句序號與 alignSentences 的 n 相同）。 */
export function layoutSentences(html: string): SentenceLayout {
  const sc = scan(stripSync(html));
  const units: LUnit[] = [];
  const at = new Int32Array(sc.units.length).fill(-1); // scan 單位 → units 索引
  for (let i = 0; i < sc.units.length; i++) {
    const u = sc.units[i]!;
    if (u.pg) {
      // 頁碼標記整個併成一個單位（在第一個字的位置）
      if (i > 0 && sc.units[i - 1]!.pg && sc.units[i - 1]!.ev === u.ev) continue;
      let text = '';
      for (let j = i; j < sc.units.length && sc.units[j]!.pg && sc.units[j]!.ev === u.ev; j++) {
        text += sc.units[j]!.ch;
      }
      const m = /P\.?\s*(\d+)/.exec(text);
      at[i] = units.length;
      units.push({
        ch: '',
        para: u.block,
        han: false,
        outline: false,
        head: false,
        marker: m ? Number(m[1]) : null,
      });
      continue;
    }
    at[i] = units.length;
    units.push({
      ch: u.ch,
      para: u.block,
      han: isHan(u.ch),
      outline: u.outline,
      head: u.head,
      marker: null,
    });
  }
  const sentStarts: number[] = [];
  const texts: string[] = [];
  for (const s of cut(sc.units)) {
    const first = s.u.find((i) => isHan(sc.units[i]!.ch));
    if (first === undefined) continue;
    sentStarts.push(at[first]!);
    texts.push(textOf(sc.units, s).trim());
  }
  const lineMarks = sc.lms.map((m) => {
    let j = m.u;
    while (j < sc.units.length && at[j]! < 0) j++;
    return { u: j < sc.units.length ? at[j]! : units.length, page: m.page, line: m.line };
  });
  return { units, sentStarts, texts, lineMarks };
}

// ───────────────────────── 字元對齊 ─────────────────────────

/** DP 格數上限（約 600×600） */
const DP_MAX = 400_000;

function lcsDp(
  y: string[],
  h: string[],
  y0: number,
  y1: number,
  h0: number,
  h1: number,
  map: Int32Array,
) {
  const n = y1 - y0;
  const m = h1 - h0;
  const w = m + 1;
  const t = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      t[i * w + j] =
        y[y0 + i] === h[h0 + j]
          ? t[(i + 1) * w + j + 1]! + 1
          : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (y[y0 + i] === h[h0 + j]) {
      map[y0 + i] = h0 + j;
      i++;
      j++;
    } else if (t[(i + 1) * w + j]! >= t[i * w + j + 1]!) i++;
    else j++;
  }
}

/** 最長嚴格遞增子序列（回傳元素索引）。 */
function lis(vals: number[]): number[] {
  const tails: number[] = [];
  const prev: number[] = new Array<number>(vals.length).fill(-1);
  for (let i = 0; i < vals.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (vals[tails[mid]!]! < vals[i]!) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1]!;
    tails[lo] = i;
  }
  const out: number[] = [];
  let k = tails.length > 0 ? tails[tails.length - 1]! : -1;
  while (k >= 0) {
    out.push(k);
    k = prev[k]!;
  }
  return out.reverse();
}

/** 兩串字元的對齊：回傳 y 每個位置對到的 h 位置（-1 為沒對到）。 */
export function alignChars(y: string[], h: string[]): Int32Array {
  const map = new Int32Array(y.length).fill(-1);
  const rec = (y0: number, y1: number, h0: number, h1: number) => {
    while (y0 < y1 && h0 < h1 && y[y0] === h[h0]) map[y0++] = h0++;
    while (y0 < y1 && h0 < h1 && y[y1 - 1] === h[h1 - 1]) map[--y1] = --h1;
    if (y0 >= y1 || h0 >= h1) return;
    if ((y1 - y0) * (h1 - h0) <= DP_MAX) {
      lcsDp(y, h, y0, y1, h0, h1, map);
      return;
    }
    for (const k of [12, 8, 5, 3]) {
      const cy = new Map<string, number>();
      for (let i = y0; i + k <= y1; i++) {
        const g = y.slice(i, i + k).join('');
        cy.set(g, cy.has(g) ? -1 : i);
      }
      const ch = new Map<string, number>();
      for (let j = h0; j + k <= h1; j++) {
        const g = h.slice(j, j + k).join('');
        ch.set(g, ch.has(g) ? -1 : j);
      }
      const pairs: [number, number][] = [];
      for (const [g, i] of cy) {
        const j = ch.get(g);
        if (i >= 0 && j !== undefined && j >= 0) pairs.push([i, j]);
      }
      if (pairs.length === 0) continue;
      pairs.sort((a, b) => a[0] - b[0]);
      const keep = lis(pairs.map((p) => p[1])).map((i) => pairs[i]!);
      let py = y0;
      let ph = h0;
      const gaps: [number, number, number, number][] = [];
      for (const [ay, ah] of keep) {
        const d = Math.max(py - ay, ph - ah, 0);
        if (d >= k) continue;
        const sy = ay + d;
        const sh = ah + d;
        gaps.push([py, sy, ph, sh]);
        for (let q = 0; q < k - d; q++) map[sy + q] = sh + q;
        py = sy + k - d;
        ph = sh + k - d;
      }
      gaps.push([py, y1, ph, h1]);
      for (const g of gaps) rec(g[0], g[1], g[2], g[3]);
      return;
    }
    // 找不到錨點：放棄這一段（對不到）
  };
  rec(0, y.length, 0, h.length);
  return map;
}

// ───────────────────────── 主流程 ─────────────────────────

interface Edit {
  pos: number;
  text: string;
}

/** 句子至少要有這個比例的字對到（短句要求全部對到） */
const MIN_RATIO = 0.5;
const SHORT_LEN = 6;

/** 一句的頁行（pageLines.ts 算出）。 */
export interface SentLoc {
  page: number;
  line: number;
  /** 估算值（1）／講記頁行定點（0） */
  approx: boolean;
  /** 頁碼只取自段起訖頁的內插（止觀；沒有文中頁碼標記）：只是約略位置，可能差數行（data-a＝2） */
  byRange: boolean;
}

export function alignSentences(
  yuanwenHtml: string,
  hezhuHtml: string | null,
  locs?: ReadonlyArray<SentLoc | null | undefined>,
): AlignResult {
  const yHtml = stripSync(yuanwenHtml);
  const hHtml = hezhuHtml === null ? '' : stripSync(hezhuHtml);
  const ys = scan(yHtml);
  const hs = scan(hHtml);

  const sentences = cut(ys.units).filter((s) => hanOf(ys.units, s).length > 0);
  const result: AlignResult = {
    yuanwen: yHtml,
    hezhu: hHtml,
    total: sentences.length,
    matched: 0,
    unmatched: [],
  };

  // 原文的漢字序列與每句的範圍
  const yChars: string[] = [];
  const yRange: [number, number][] = [];
  for (const s of sentences) {
    const a = yChars.length;
    for (const i of hanOf(ys.units, s)) yChars.push(ys.units[i]!.ch);
    yRange.push([a, yChars.length]);
  }
  // 合註的漢字序列（排除夾註與科判）→ 單位索引
  const hChars: string[] = [];
  const hUnit: number[] = [];
  for (const [i, u] of hs.units.entries()) {
    if (u.annot || !isHan(u.ch)) continue;
    hChars.push(u.ch);
    hUnit.push(i);
  }
  const map = hChars.length > 0 ? alignChars(yChars, hChars) : new Int32Array(yChars.length);
  if (hChars.length === 0) map.fill(-1);

  const yEdits: Edit[] = [];
  const hEdits: Edit[] = [];
  let prevStart = -1; // 前一個標記的合註漢字索引
  let prevLast = -1;
  for (const [idx, s] of sentences.entries()) {
    const n = idx + 1;
    const [a, b] = yRange[idx]!;
    const len = b - a;
    let q = -1;
    let hits = 0;
    let lastH = -1;
    for (let k = a; k < b; k++) {
      if (map[k]! >= 0 && map[k]! > prevLast) {
        if (q < 0) q = k;
        hits++;
        lastH = map[k]!;
      }
    }
    const firstH = q >= 0 ? map[q]! : -1;
    const ok =
      q >= 0 &&
      (len < SHORT_LEN ? hits === len : hits / len >= MIN_RATIO) &&
      // 對到的範圍不能比句子長太多（避免跨過很遠的雜訊）
      lastH - firstH <= len * 4 + 60;
    // 句首若有幾個字用字不同，往回補到句首的位置
    const lead = q - a;
    let hStart = firstH - (lead <= 4 ? lead : 0);
    if (ok && hStart <= prevLast) hStart = firstH;
    const synced = ok && hStart > prevStart;
    if (!synced) result.unmatched.push({ n, text: textOf(ys.units, s).trim() });
    const loc = locs?.[idx] ?? null;
    if (!synced && !loc) continue;

    // 原文：每個連續文字區段各包一個 span（有頁行者外層 .sn，能跳合註者內層 .sent）
    const mine = s.u.map((i) => ys.units[i]!);
    // 去掉頭尾空白
    while (mine.length > 0 && /^\s$/.test(mine[0]!.ch)) mine.shift();
    while (mine.length > 0 && /^\s$/.test(mine[mine.length - 1]!.ch)) mine.pop();
    let runStart = 0;
    for (let k = 1; k <= mine.length; k++) {
      if (k === mine.length || mine[k]!.ev !== mine[runStart]!.ev) {
        const first = runStart === 0;
        if (loc) {
          const pl = first
            ? ` data-p="${loc.page}" data-l="${loc.line}" data-a="${loc.byRange ? 2 : loc.approx ? 1 : 0}"`
            : '';
          yEdits.push({
            pos: mine[runStart]!.at,
            text: `<span class="sn" data-n="${n}"${pl}>`,
          });
        }
        if (synced) {
          yEdits.push({ pos: mine[runStart]!.at, text: `<span class="sent" data-s="${n}">` });
          yEdits.push({ pos: mine[k - 1]!.end, text: '</span>' });
        }
        if (loc) yEdits.push({ pos: mine[k - 1]!.end, text: '</span>' });
        runStart = k;
      }
    }
    if (!synced) continue;
    prevStart = hStart;
    prevLast = lastH;
    result.matched++;

    // 合註：標記放在引文開始處；緊貼在前面的科判標籤屬於這一句，標記移到標籤之前
    const hu = hs.units[hUnit[hStart]!]!;
    let pos = hu.at;
    let e = hu.ev;
    if (hu.oev >= 0) {
      // 對到的是科判標籤本身：標記放在標籤之前
      e = hu.oev;
      pos = hs.evs[e]!.start;
    }
    if (hu.oev >= 0 || hu.at === hs.evs[hu.ev]!.start) {
      while (e > 0) {
        const p = hs.evs[e - 1]!;
        if (p.kind === 'close' && p.outline && p.open !== undefined) {
          e = p.open;
          pos = hs.evs[e]!.start;
        } else break;
      }
    }
    hEdits.push({ pos, text: `<span class="hz-anchor" data-s="${n}"></span>` });
  }

  if (yEdits.length > 0) result.yuanwen = applyEdits(yHtml, yEdits);
  if (hEdits.length > 0) result.hezhu = applyEdits(hHtml, hEdits);
  return result;
}

/** 在指定位置插入文字（位置相同者保持給定的先後）。 */
function applyEdits(src: string, edits: Edit[]): string {
  const sorted = edits.map((e, i) => ({ ...e, i })).sort((a, b) => a.pos - b.pos || a.i - b.i);
  let out = '';
  let last = 0;
  for (const e of sorted) {
    out += src.slice(last, e.pos) + e.text;
    last = e.pos;
  }
  return out + src.slice(last);
}
