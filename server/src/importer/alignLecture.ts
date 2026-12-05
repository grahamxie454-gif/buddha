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
  /** 區塊最後一個字不是句末標點（語句在區塊結尾還沒說完，例如 A 面結尾接 B 面開頭） */
  openEnd: boolean;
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
/** 句末標點（含右引號、右括號）。 */
const SENTENCE_END = /[。！？!?…」』）)”’]/;

/** 只留漢字。 */
export function hanOnly(s: string): string {
  let out = '';
  for (const ch of s) if (HAN.test(ch)) out += ch;
  return out;
}

/** 解析一講的 HTML：時間區塊與引文。 */
export function parseLecture(html: string, durationSec: number | null): LectureParse {
  const times: number[] = [];
  const blockText: boolean[] = [false];
  const blockLast: string[] = [''];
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
            blockLast.push('');
          }
          return;
        }
        if (name === 'blockquote') {
          if (quoteDepth === 0) {
            quoteBuf = '';
            quoteBlock = times.length;
          }
          quoteDepth++;
        }
      },
      ontext(text) {
        if (HAN.test(text)) blockText[blockText.length - 1] = true;
        const trimmed = text.trim();
        if (trimmed !== '') blockLast[blockLast.length - 1] = trimmed.slice(-1);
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
    openEnd: hasText && !SENTENCE_END.test(blockLast[j] ?? ''),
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
): (LectureRef | null)[] {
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
    const parsed = parseLecture(lec.html, lec.durationSec);
    let cursor = 0;
    for (const q of parsed.quotes) {
      const frags = q.text
        .split(/[…⋯]+/u)
        .map(hanOnly)
        .filter((f) => f.length >= MIN_FRAGMENT);
      if (frags.length === 0) continue;
      let p = full.indexOf(frags[0]!, cursor);
      if (p < 0) {
        // 順序不符：只在原文中恰有一處時採用
        const first = full.indexOf(frags[0]!);
        if (first >= 0 && full.indexOf(frags[0]!, first + 1) < 0) p = first;
      }
      if (p < 0) continue;
      let end = p + frags[0]!.length;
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
      anchors.push({ start: sentOf(p), end: sentOf(end - 1), ord: lec.ord, block: q.block });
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

/** 在已加好 .sn 的原文 HTML 上，為每句加 `data-j="講次.區塊"` 與 `data-ja="0|1"`（只加屬性，不改文字）。 */
export function tagLectureRefs(
  yuanwenHtml: string,
  refs: ReadonlyArray<LectureRef | null>,
): string {
  return yuanwenHtml.replace(/<span class="sn" data-n="(\d+)"/g, (m, n: string) => {
    const r = refs[Number(n) - 1];
    if (!r) return m;
    return `<span class="sn" data-n="${n}" data-j="${r.ord}.${r.block}" data-ja="${r.approx ? 1 : 0}"`;
  });
}
