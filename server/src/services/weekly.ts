/**
 * 本週研討範圍（ADR 0045）：以書本頁行定義的起點與終點。純函式：文字、輸入解析、原文標示。
 */

/** 範圍的一個端點：句（n 不為空）或舊式「整段」（n 為空，起點＝段首）。 */
export interface WeeklyPoint {
  segId: string;
  segTitle: string;
  /** 段在經典中的閱讀順序 */
  seq: number;
  n: number | null;
  page: number | null;
  line: number | null;
  approx: boolean | null;
  /** 頁碼只由段起訖頁內插（止觀）：約略位置，可能差數行 */
  byRange: boolean | null;
  /** 句首約 40 字 */
  excerpt: string | null;
}

export interface WeeklyRange {
  scriptureCode: string;
  scriptureTitle: string;
  start: WeeklyPoint;
  end: WeeklyPoint | null;
  /** 範圍涵蓋的段（科判編號，依閱讀順序）；舊式與只有起點的設定只有起點所在段 */
  covered: string[];
  setByName: string | null;
  setOn: string;
}

/** 「約（可能差數行）」：頁碼只靠段起訖頁內插的句子（止觀），比一般估算更不準。 */
export const ROUGH_NOTE = '約（可能差數行）';

export function pointLabel(p: {
  page: number;
  line: number;
  approx: boolean;
  byRange?: boolean;
}): string {
  const mark = p.byRange ? `${ROUGH_NOTE} ` : p.approx ? '約 ' : '';
  return `${mark}P${p.page}-L${p.line}`;
}

const bare = (p: { page: number; line: number }) => `P${p.page}-L${p.line}`;

/** 範圍文字，如「P5-L4 ~ P6-L2（約）」；任一端是估算就在結尾加（約）。 */
export function rangeLabel(r: WeeklyRange): string {
  const s = r.start;
  if (s.n === null || s.page === null || s.line === null) return `〈${s.segTitle}〉整段`;
  const e = r.end;
  const approx = s.approx === true || (e?.approx ?? false) === true;
  const rough = s.byRange === true || (e?.byRange ?? false) === true;
  const mark = rough ? '約；可能差數行' : '約';
  if (!e || e.page === null || e.line === null) {
    return `${bare({ page: s.page, line: s.line })} 起（${approx ? `${mark}；` : ''}尚未設定終點）`;
  }
  return `${bare({ page: s.page, line: s.line })} ~ ${bare({ page: e.page, line: e.line })}${approx ? `（${mark}）` : ''}`;
}

/** 連到起點那一句的網址（舊式整段不帶 hash）。 */
export function startHref(r: WeeklyRange): string {
  const base = `/${r.scriptureCode}/${r.start.segId}/`;
  return r.start.n === null ? base : `${base}#s=${r.start.n}`;
}

/** 後台輸入的「頁-行」（5-4、P5-L4）；行須在 1–13（P.175、230、285、290 為 1–14）。 */
export function parseTypedLine(raw: string): { page: number; line: number } | null {
  const m = /^\s*P?\s*(\d{1,4})\s*[-－–—]\s*L?\s*(\d{1,2})\s*$/i.exec(raw);
  if (!m) return null;
  const page = Number(m[1]);
  const line = Number(m[2]);
  if (page < 1 || line < 1 || line > 14) return null;
  return { page, line };
}

export interface Band {
  /** 範圍在本段的第一句／最後一句（toN 為 null＝到段尾） */
  fromN: number;
  toN: number | null;
  /** 本段就是起點所在段（才加「本週起」標籤） */
  startHere: boolean;
}

/** 此段在範圍中涵蓋的句（舊式整段：全段）。本段不在範圍內回傳 null。 */
export function bandOf(r: WeeklyRange | null, segId: string): Band | null {
  if (!r || !r.covered.includes(segId)) return null;
  const startHere = r.start.segId === segId;
  const endHere = r.end !== null && r.end.segId === segId;
  // 只有起點（尚未設終點）時只標起點那一句；舊式整段（start.n 為空）整段都算
  const onlyStart = startHere && r.end === null && r.start.n !== null;
  return {
    fromN: startHere ? (r.start.n ?? 1) : 1,
    toN: onlyStart ? r.start.n : endHere ? r.end!.n : null,
    startHere: startHere && r.start.n !== null,
  };
}

/**
 * 在原文 HTML 的句子標記（span.sn）上加本週標示：範圍內的加 data-wk（起點那句為 start，另插入「本週起」標籤）。
 * 只加屬性與標籤，不改任何原文文字。
 */
export function markWeeklyBand(html: string, band: Band): string {
  return html.replace(
    /<span class="sn" data-n="(\d+)"([^>]*)>/g,
    (all, ns: string, rest: string) => {
      const n = Number(ns);
      if (n < band.fromN || (band.toN !== null && n > band.toN)) return all;
      const first = rest.includes('data-p=');
      const isStart = band.startHere && n === band.fromN && first;
      const attrs = `${rest} data-wk="${isStart ? 'start' : 'in'}"`;
      return `<span class="sn" data-n="${ns}"${attrs}>${isStart ? '<span class="wk-tag">本週起</span>' : ''}`;
    },
  );
}

/** 科判樹與抽屜的標示：範圍涵蓋的每一段都加（舊式整段只有一段）。 */
export function weeklyBadges(r: WeeklyRange | null): ReadonlyMap<string, string> | undefined {
  return r ? new Map(r.covered.map((id) => [id, '本週研討'])) : undefined;
}

/** 範圍所在的段，如「〈甲〉至〈乙〉」「〈甲〉」；舊式整段（範圍文字已是段名）回傳空字串。 */
export function rangeWhere(r: WeeklyRange): string {
  if (r.start.n === null) return '';
  const a = `〈${r.start.segTitle}〉`;
  return r.end && r.end.segId !== r.start.segId ? `${a}至〈${r.end.segTitle}〉` : a;
}
