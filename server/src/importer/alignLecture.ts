import { Parser } from 'htmlparser2';

/**
 * 原文逐句 → 講記音檔時間點（ADR 0046）。
 *
 * 講記每一講（一個音檔）的 HTML 內有 `<span class="tc" data-t="秒">` 標記：標記放在一個段落的結尾，
 * 表示「這裡是下一段開始的時間」；整講第一個標記在最前面（講課開始）。所以
 *   區塊 j（0 起算）＝第 j 個標記之後、第 j+1 個標記之前的內容；
 *   起點＝第 j 個標記的秒數（j=0 為 0），終點＝第 j+1 個標記的秒數（最後一個區塊為音檔長度，不明則無）。
 *
 * 逐句對應：講記在講每段廣論前會先引一段原文（blockquote）。把引文比對到本段原文的句子，
 *  - 引文涵蓋的句子 → 該引文所在區塊（精確，approx=false）；
 *  - 引文之後、下一個引文之前的句子 → 前一個引文所在區塊（講解中，approx=true）。
 * 多講之間以「引文起始句」排序，合併成一條時間軸；第一個引文之前的句子不對應。
 * 比對只看漢字；引文中的「……」把引文分成幾個片段，依序都要找到。
 */

export interface LectureBlock {
  /** 區塊起點（秒） */
  start: number;
  /** 區塊終點（秒）；最後一個區塊在不知道音檔長度時為 null（播到結束） */
  end: number | null;
  /** 區塊內是否有文字 */
  hasText: boolean;
  /** 區塊內有引文（老和尚讀誦原文）。一個「單位」從讀誦開始，到下一次讀誦之前（ADR 0049）。 */
  hasQuote: boolean;
  /** 區塊只有引文、沒有講解（連續讀誦的中間段） */
  pureQuote: boolean;
}

export interface LectureQuote {
  block: number;
  text: string;
}

export interface LectureParse {
  blocks: LectureBlock[];
  quotes: LectureQuote[];
  /** 標記數 */
  markers: number;
}

const HAN = /\p{Script=Han}/u;

/** 原文與講稿用字不同的異體字（比對前先統一）。 */
const VARIANT: Record<string, string> = {
  毘: '毗',
  説: '說',
  衆: '眾',
  着: '著',
  爲: '為',
  裏: '裡',
};

/** 只留漢字（異體字統一）。 */
export function hanOnly(s: string): string {
  let out = '';
  for (const ch of s) if (HAN.test(ch)) out += VARIANT[ch] ?? ch;
  return out;
}

/**
 * 一個區塊所屬「單位」在這一講裡的起點區塊（ADR 0049）：
 * 引文區塊 → 往前連到同一次讀誦的第一個引文區塊（前面的區塊只有引文、沒有講解，才算同一次）；
 * 講解區塊 → 往前找到最近一次讀誦的起點；這一講裡前面沒有讀誦（接續上一面）就維持原區塊。
 * 沒有文字的區塊不打斷連續讀誦。
 */
export function unitStartBlock(
  blocks: ReadonlyArray<{ hasText: boolean; hasQuote: boolean; pureQuote: boolean }>,
  block: number,
): number {
  const b = blocks[block];
  if (!b) return block;
  let i = block;
  if (!b.hasQuote) {
    // 講解：往前找最近的引文區塊
    while (i >= 0 && !blocks[i]!.hasQuote) i--;
    if (i < 0) return block;
  }
  // 引文：往前連到同一次讀誦的起點（前面是純引文才算同一次）
  let start = i;
  for (let k = i - 1; k >= 0; k--) {
    const x = blocks[k]!;
    if (!x.hasText) continue;
    if (x.pureQuote) start = k;
    else break;
  }
  return start;
}

/** 解析一講的 HTML：時間區塊與引文。 */
export function parseLecture(html: string, durationSec: number | null): LectureParse {
  const times: number[] = [];
  const blockText: boolean[] = [false];
  const blockQuote: boolean[] = [false];
  const blockOther: boolean[] = [false]; // 引文以外的漢字
  const quotes: LectureQuote[] = [];
  let quoteDepth = 0;
  let quoteBuf = '';
  let quoteBlock = 0;
  const parser = new Parser(
    {
      onopentag(name, attrs) {
        if (name === 'span' && (attrs.class ?? '').split(/\s+/).includes('tc')) {
          const t = Number(attrs['data-t']);
          if (Number.isFinite(t) && t >= 0) {
            times.push(t);
            blockText.push(false);
            blockQuote.push(false);
            blockOther.push(false);
          }
          return;
        }
        if (name === 'blockquote') {
          if (quoteDepth === 0) {
            blockQuote[blockQuote.length - 1] = true;
            quoteBuf = '';
            quoteBlock = times.length;
          }
          quoteDepth++;
        }
      },
      ontext(text) {
        if (HAN.test(text)) {
          blockText[blockText.length - 1] = true;
          if (quoteDepth === 0) blockOther[blockOther.length - 1] = true;
        }
        if (quoteDepth > 0) quoteBuf += text;
      },
      onclosetag(name) {
        if (name === 'blockquote' && quoteDepth > 0) {
          quoteDepth--;
          if (quoteDepth === 0 && quoteBuf.trim())
            quotes.push({ block: quoteBlock, text: quoteBuf });
        }
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();

  const blocks: LectureBlock[] = blockText.map((hasText, j) => ({
    start: j === 0 ? 0 : times[j - 1]!,
    end: j < times.length ? times[j]! : durationSec,
    hasText,
    hasQuote: blockQuote[j] ?? false,
    pureQuote: (blockQuote[j] ?? false) && !(blockOther[j] ?? false),
  }));
  return { blocks, quotes, markers: times.length };
}

export interface LectureRef {
  /** 講記項目在該段的順序（segment_layer_content.ord） */
  ord: number;
  /** 區塊序號（0 起算，與 parseLecture 的 blocks 相同） */
  block: number;
  /** 解說中（非引文本身） */
  approx: boolean;
}

export interface LectureInput {
  ord: number;
  html: string;
  durationSec: number | null;
}

const MIN_FRAGMENT = 5;
/** 廣海明月、止觀初探的楷體引文常是短語，片段至少要這麼長才採用（避免誤配）。 */
export const KAI_MIN_FRAGMENT = 8;

/** 引文跨段時，這一段原文與引文至少要重疊這麼多漢字才採用。 */
export const EDGE_MIN_OVERLAP = 10;

/**
 * 引文 frag 找不到完整出現在 full 裡時，看它是否「橫跨段界」：
 *  - full 整段都在引文裡（引文頭尾各在前後段）；
 *  - 引文的結尾 = 這一段的開頭（引文從前一段開始）；
 *  - 引文的開頭 = 這一段的結尾（引文延伸到下一段）。
 * 回傳 full 中對應的 [start,end)；找不到為 null。
 */
export function edgeOverlap(full: string, frag: string): { start: number; end: number } | null {
  const min = EDGE_MIN_OVERLAP;
  if (full.length >= min && frag.includes(full)) return { start: 0, end: full.length };
  const max = Math.min(full.length, frag.length);
  for (let k = max; k >= min; k--) {
    if (frag.endsWith(full.slice(0, k))) return { start: 0, end: k };
    if (frag.startsWith(full.slice(full.length - k)))
      return { start: full.length - k, end: full.length };
  }
  return null;
}

export interface AlignOptions {
  /** 解析一講（預設：日常講記，引文＝blockquote） */
  parse?: (html: string, durationSec: number | null) => LectureParse;
  /** 引文片段最少漢字數 */
  minFragment?: number;
}

interface Anchor {
  start: number;
  end: number;
  ord: number;
  block: number;
}

/**
 * 回傳每一句（索引＋1＝句序號）對應的講記區塊；對不到者為 null。
 * sentences 是原文各句的純文字。
 */
export function alignLecture(
  sentences: ReadonlyArray<string>,
  lectures: ReadonlyArray<LectureInput>,
  opts: AlignOptions = {},
): (LectureRef | null)[] {
  const parse = opts.parse ?? parseLecture;
  const minFragment = opts.minFragment ?? MIN_FRAGMENT;
  const out: (LectureRef | null)[] = sentences.map(() => null);
  if (sentences.length === 0 || lectures.length === 0) return out;

  // 原文漢字串與每句的起點
  let full = '';
  const starts: number[] = [];
  for (const s of sentences) {
    starts.push(full.length);
    full += hanOnly(s);
  }
  const sentOf = (pos: number): number => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  const anchors: Anchor[] = [];
  for (const lec of lectures) {
    const parsed = parse(lec.html, lec.durationSec);
    let cursor = 0;
    for (const q of parsed.quotes) {
      const frags = q.text
        .split(/[…⋯]+/u)
        .map(hanOnly)
        .filter((f) => f.length >= minFragment);
      if (frags.length === 0) continue;
      let p = full.indexOf(frags[0]!, cursor);
      if (p < 0) {
        // 順序不符：只在原文中恰有一處時採用
        const first = full.indexOf(frags[0]!);
        if (first >= 0 && full.indexOf(frags[0]!, first + 1) < 0) p = first;
      }
      let edgeEnd = -1;
      if (p < 0 && frags.length === 1) {
        // 引文橫跨相鄰兩段（這一段只有它的頭或尾）：用重疊的部分對應
        const e = edgeOverlap(full, frags[0]!);
        if (e && e.start >= cursor) {
          p = e.start;
          edgeEnd = e.end;
        }
      }
      if (p < 0) continue;
      let end = edgeEnd >= 0 ? edgeEnd : p + frags[0]!.length;
      let ok = true;
      for (const f of frags.slice(1)) {
        const x = full.indexOf(f, end);
        // 片段之間不應差太遠（避免誤配到後面很遠的同字串）
        if (x < 0 || x - end > 400) {
          ok = false;
          break;
        }
        end = x + f.length;
      }
      if (!ok) continue;
      anchors.push({
        start: sentOf(p),
        end: sentOf(end - 1),
        ord: lec.ord,
        block: unitStartBlock(parsed.blocks, q.block),
      });
      cursor = end;
    }
  }
  if (anchors.length === 0) return out;

  anchors.sort((a, b) => a.start - b.start || a.ord - b.ord || a.block - b.block);
  let k = 0;
  let cur: Anchor | null = null;
  for (let i = 0; i < sentences.length; i++) {
    while (k < anchors.length && anchors[k]!.start <= i) {
      cur = anchors[k]!;
      k++;
    }
    if (!cur) continue;
    out[i] = { ord: cur.ord, block: cur.block, approx: i > cur.end };
  }
  return out;
}

/** 原文句子上的屬性：日常講記 data-j／data-ja，廣海明月 data-g／data-ga，止觀初探 data-z／data-za。 */
export type RefAttr = 'j' | 'g' | 'z' | 'f';

/** 在已加好 .sn 的原文 HTML 上，為每句加 `data-j="講次.區塊"` 與 `data-ja="0|1"`（只加屬性，不改文字）。 */
export function tagLectureRefs(
  yuanwenHtml: string,
  refs: ReadonlyArray<LectureRef | null>,
  attr: RefAttr = 'j',
): string {
  return yuanwenHtml.replace(/<span class="sn" data-n="(\d+)"/g, (m, n: string) => {
    const r = refs[Number(n) - 1];
    if (!r) return m;
    return `${m} data-${attr}="${r.ord}.${r.block}" data-${attr}a="${r.approx ? 1 : 0}"`;
  });
}

/**
 * 廣海明月、止觀初探：講稿裡用楷體（span.scripture-kai）引原文；夾註（supannotation）不算引文。
 * 時間區塊與日常講記相同（span.tc）。「引文」＝連續的楷體片段；一個區塊只要有引文就算有引文，
 * 區塊內另有其他漢字就不是純引文。單位因此從引到原文的那一段開始，到下一次引原文之前。
 */
export function parseKaiLecture(html: string, durationSec: number | null): LectureParse {
  const times: number[] = [];
  const blockText: boolean[] = [false];
  const blockQuote: boolean[] = [false];
  const blockOther: boolean[] = [false];
  const quotes: LectureQuote[] = [];
  const stack: { kai: boolean; annot: boolean }[] = [];
  let buf = '';
  let bufBlock = 0;
  const flush = () => {
    if (hanOnly(buf).length >= KAI_MIN_FRAGMENT) {
      quotes.push({ block: bufBlock, text: buf });
      blockQuote[bufBlock] = true;
    }
    buf = '';
  };
  const parser = new Parser(
    {
      onopentag(name, attrs) {
        const cls = (attrs.class ?? '').split(/\s+/);
        const parent = stack[stack.length - 1];
        if (name === 'span' && cls.includes('tc')) {
          const t = Number(attrs['data-t']);
          if (Number.isFinite(t) && t >= 0) {
            flush();
            times.push(t);
            blockText.push(false);
            blockQuote.push(false);
            blockOther.push(false);
          }
          stack.push({ kai: false, annot: parent?.annot ?? false });
          return;
        }
        stack.push({
          kai: cls.includes('scripture-kai') || (parent?.kai ?? false),
          annot:
            cls.some((c) => c.startsWith('scripture-supannotation')) || (parent?.annot ?? false),
        });
      },
      ontext(text) {
        if (!HAN.test(text)) return;
        blockText[blockText.length - 1] = true;
        const top = stack[stack.length - 1];
        if (top?.kai && !top.annot) {
          if (buf === '') bufBlock = times.length;
          buf += text;
        } else {
          // 夾註不打斷引文；其他漢字打斷
          if (!top?.annot) {
            flush();
            blockOther[blockOther.length - 1] = true;
          }
        }
      },
      onclosetag() {
        stack.pop();
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();
  flush();
  const blocks: LectureBlock[] = blockText.map((hasText, j) => ({
    start: j === 0 ? 0 : times[j - 1]!,
    end: j < times.length ? times[j]! : durationSec,
    hasText,
    hasQuote: blockQuote[j] ?? false,
    pureQuote: (blockQuote[j] ?? false) && !(blockOther[j] ?? false),
  }));
  return { blocks, quotes, markers: times.length };
}
