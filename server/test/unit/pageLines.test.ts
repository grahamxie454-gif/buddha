import { describe, expect, it } from 'vitest';
import { parseLineRef, parseRangeAnchor } from '../../src/importer/pageLines.js';

describe('頁行標示解析（講記的「廣論段落」）', () => {
  it('Lk 是由頁首數的第 k 行；LLk 是由頁尾數的第 k 行（每頁 13 行，LL1＝第 13 行）', () => {
    expect(parseLineRef('P6-L7')).toEqual({ page: 6, line: 7 });
    expect(parseLineRef('P6-LL5')).toEqual({ page: 6, line: 9 });
    expect(parseLineRef('P2-LL1')).toEqual({ page: 2, line: 13 });
    expect(parseLineRef('P12-L13')).toEqual({ page: 12, line: 13 });
    expect(parseLineRef('P12-LL13')).toEqual({ page: 12, line: 1 });
  });

  it('第 1 頁是書名頁，只有 9 行（講記的 P1-L6 與 P1-LL4 指同一處）', () => {
    expect(parseLineRef('P1-L6')).toEqual({ page: 1, line: 6 });
    expect(parseLineRef('P1-LL4')).toEqual({ page: 1, line: 6 });
    expect(parseLineRef('P1-LL1')).toEqual({ page: 1, line: 9 });
    expect(parseLineRef('P1-L10')).toBeNull();
  });

  it('超出 1–13 行或格式不對 → null', () => {
    expect(parseLineRef('P6-L0')).toBeNull();
    expect(parseLineRef('P6-L14')).toBeNull();
    expect(parseLineRef('P6-LL14')).toBeNull();
    expect(parseLineRef('6-7')).toBeNull();
    expect(parseLineRef('P0-L3')).toBeNull();
  });

  it('範圍：起訖頁行與起訖用語（……分隔）', () => {
    const a = parseRangeAnchor('廣論段落：P6-L7 ~ P6-LL5 藏中所作事理者……而興教法。');
    expect(a).toEqual({
      start: { page: 6, line: 7 },
      end: { page: 6, line: 9 },
      startPhrase: '藏中所作事理者',
      endPhrase: '而興教法。',
    });
  });

  it('範圍前後可有其他欄位（科判、音檔、手抄頁/行）；手抄稿的頁行不是廣論頁行，不可混入', () => {
    const a = parseRangeAnchor(
      '音檔：5A 01:32 ~ 03:59；廣論段落：P7-L4 ~ P7-L5 如是造論……未斷修持彼義扼要教授；手抄頁/行：第1冊 P132-L3 ~ P133-L1',
    );
    expect(a?.start).toEqual({ page: 7, line: 4 });
    expect(a?.end).toEqual({ page: 7, line: 5 });
    expect(a?.endPhrase).toBe('未斷修持彼義扼要教授');
    const b = parseRangeAnchor(
      '科判：下士道 深信業果；廣論段落：P149-LL5 ~ P150-LL6 設雖少說……佛眷屬故。',
    );
    expect(b?.start).toEqual({ page: 149, line: 9 });
    expect(b?.end).toEqual({ page: 150, line: 8 });
  });

  it('只有單一頁行、或「未標段落」前綴與重複的「廣論段落」字樣', () => {
    const a = parseRangeAnchor('廣論段落：P2-L1 故離智者歡喜道……故我心意遍勇喜');
    expect(a?.start).toEqual({ page: 2, line: 1 });
    expect(a?.end).toBeNull();
    expect(a?.endPhrase).toBe('故我心意遍勇喜');
    const b = parseRangeAnchor(
      '（未標段落，依前一講次歸入本段）廣論段落：廣論段落 P2-L13 ~ P3-L4 其殊勝分三……即現至尊師。」',
    );
    expect(b?.start).toEqual({ page: 2, line: 13 });
    expect(b?.end).toEqual({ page: 3, line: 4 });
  });

  it('分隔符號可以是 ASCII 點或⋯；沒有「廣論段落」或沒有頁行的一律 null', () => {
    expect(parseRangeAnchor('廣論段落：P3-L1 ~ P3-L2 此中總攝......是謂此中')?.startPhrase).toBe(
      '此中總攝',
    );
    expect(parseRangeAnchor('廣論段落：P3-L1 ~ P3-L2 此說學處⋯⋯無錯為要。')?.endPhrase).toBe(
      '無錯為要。',
    );
    expect(parseRangeAnchor(null)).toBeNull();
    expect(parseRangeAnchor('音檔：1A 00:00 ~ 02:34')).toBeNull();
    expect(
      parseRangeAnchor('廣論段落：( 南無本師釋迦牟尼佛、開經偈 )；手抄頁/行：第1冊 P3-L1'),
    ).toBeNull();
  });
});

import { layoutSentences } from '../../src/importer/alignSentences.js';
import { computePageLines, type RangeAnchor, type SegInput } from '../../src/importer/pageLines.js';

const han = (n: number, ch = '甲') => ch.repeat(n);
/** n 個字的句子（最後一字是「。」） */
const sent = (n: number, ch = '甲') => `${han(n - 1, ch)}。`;
const seg = (
  segId: string,
  html: string,
  startPage: number | null,
  endPage: number | null,
): SegInput => ({ segId, startPage, endPage, ...layoutSentences(html) });
const pg = (n: number) => `<span class="pg">〔P.${n}〕</span>`;
const rows = (m: ReturnType<typeof computePageLines>, id: string) =>
  m.bySeg.get(id)!.map((l) => (l ? `${l.page}-${l.line}${l.approx ? '~' : ''}` : null));

describe('頁行估算（每行 36 字、段首縮 1 字、‧ 不占位、換段換行）', () => {
  it('一段內連續的句子依字數排進行；一行裝得下 35 字加縮排', () => {
    // 縮排 1 + 5 句 × 10 字：第 4 句第一字在第 1 行第 31 格，第 5 句在第 2 行
    const s = seg(
      'a',
      `<p>${pg(5)}${sent(10)}${sent(10)}${sent(10)}${sent(10)}${sent(10)}</p>`,
      5,
      5,
    );
    expect(rows(computePageLines([s], []), 'a')).toEqual(['5-1~', '5-1~', '5-1~', '5-1~', '5-2~']);
  });

  it('換段落一定換行（上一段不滿一行也是）', () => {
    const s = seg('a', `<p>${pg(5)}${sent(10)}</p><p>${sent(10)}</p><p>${sent(10)}</p>`, 5, 5);
    expect(rows(computePageLines([s], []), 'a')).toEqual(['5-1~', '5-2~', '5-3~']);
  });

  it('頓點「‧」不占格；科判標籤的字占格；頁碼標記本身不算字', () => {
    // 20 個「甲‧」只占 20 格，所以第二句仍在第 1 行
    const dots = '甲‧'.repeat(19) + '甲。';
    const s = seg('a', `<p>${pg(5)}${dots}${sent(10)}</p>`, 5, 5);
    expect(rows(computePageLines([s], []), 'a')).toEqual(['5-1~', '5-1~']);
    // 科判標籤 30 字占格（縮排 1 + 30 = 31 格）：第 1 句 10 字排到第 1 行末再折行，第 2 句落在第 2 行
    const o = seg(
      'b',
      `<p>${pg(6)}<span class="scripture-outline">${han(30, '乙')}</span>${sent(10)}${sent(10)}</p>`,
      6,
      6,
    );
    expect(rows(computePageLines([o], []), 'b')).toEqual(['6-1~', '6-2~']);
  });

  it('遇到頁碼標記換頁、從第 1 行重算；之後的句子屬於新的一頁', () => {
    const s = seg('a', `<p>${pg(5)}${sent(10)}${pg(6)}${sent(10)}</p><p>${sent(10)}</p>`, 5, 6);
    expect(rows(computePageLines([s], []), 'a')).toEqual(['5-1~', '6-1~', '6-2~']);
  });

  it('頁碼標記整段遺失時，段首頁碼大於目前頁碼就視為在段首換頁', () => {
    const a = seg('a', `<p>${pg(5)}${sent(10)}</p>`, 5, 5);
    const b = seg('b', `<p>${sent(10)}</p>`, 6, 6);
    const m = computePageLines([a, b], []);
    expect(rows(m, 'b')).toEqual(['6-1~']);
  });

  it('同一頁跨段：後段接在前段之後（不重新從第 1 行起算）', () => {
    const a = seg('a', `<p>${pg(5)}${sent(30)}</p>`, 5, 5);
    const b = seg('b', `<p>${sent(30)}</p>`, 5, 5);
    const m = computePageLines([a, b], []);
    expect(rows(m, 'a')).toEqual(['5-1~']);
    expect(rows(m, 'b')).toEqual(['5-2~']);
  });

  it('行數不超過 13', () => {
    const many = Array.from({ length: 20 }, () => `<p>${sent(10)}</p>`).join('');
    const s = seg('a', `${pg(5)}${many}`, 5, 5);
    const lines = computePageLines([s], [])
      .bySeg.get('a')!
      .map((l) => l!.line);
    expect(Math.max(...lines)).toBe(13);
  });

  it('沒有漢字的段落沒有句子', () => {
    const s = seg('a', `<p>${pg(5)}（——）</p>`, 5, 5);
    expect(computePageLines([s], []).bySeg.get('a')).toEqual([]);
  });
});

describe('講記的頁行當作定點校正', () => {
  const anchor = (
    startPhrase: string,
    endPhrase: string,
    start: [number, number],
    end: [number, number] | null,
  ): RangeAnchor => ({
    start: { page: start[0], line: start[1] },
    end: end ? { page: end[0], line: end[1] } : null,
    startPhrase,
    endPhrase,
  });
  // 20 個句子，各 10 字（9 個互不相同的字加「。」）：第 k 句第一字距段首 1 + 10k 格（k 從 0 起）
  const word = (k: number, a: number, b: number) =>
    Array.from({ length: b - a }, (_, i) => String.fromCodePoint(0x4e00 + k * 10 + a + i)).join('');
  const text = (k: number) => `${word(k, 0, 9)}。`;
  const html = `<p>${pg(7)}${Array.from({ length: 20 }, (_, k) => text(k)).join('')}</p>`;
  const A = (k: number, line: number, end?: [number, number]) =>
    anchor(word(k, 0, 4), word(k, 5, 9), [7, line], end ?? null);

  it('起首用語落在句首：該句的頁行精確（approx=false），其餘仍是估算', () => {
    const s = seg('a', html, 7, 7);
    const m = computePageLines([s], [{ segId: 'a', anchor: A(2, 1) }]);
    expect(rows(m, 'a')[2]).toBe('7-1');
    expect(rows(m, 'a')[0]).toMatch(/~$/);
    expect(rows(m, 'a')[19]).toMatch(/~$/);
  });

  it('無定點時以每行 36 字估算；同一頁有定點時用來校正行寬（其他句子跟著調整）', () => {
    const s = seg('a', html, 7, 7);
    // 第 15 句第一字在第 141 格：141 ÷ 36 → 第 4 行；若行寬 33 則在第 5 行
    expect(rows(computePageLines([s], []), 'a')[14]).toBe('7-4~');
    // 第 11 句（第 101 格）依 36 字估在第 3 行；講記說它在第 4 行 ⇒ 行寬 ≤ 33.67
    const m = computePageLines([s], [{ segId: 'a', anchor: A(10, 4) }]);
    expect(rows(m, 'a')[10]).toBe('7-4');
    expect(rows(m, 'a')[14]).toBe('7-5~');
  });

  it('用語在該頁出現不只一次、或頁碼對不上時不採用（不亂猜）', () => {
    const dup = `<p>${pg(7)}${text(0)}${text(0)}</p>`; // 同一用語出現兩次
    const s = seg('a', dup, 7, 7);
    const m = computePageLines([s], [{ segId: 'a', anchor: A(0, 9) }]);
    expect(rows(m, 'a').every((r) => r!.endsWith('~'))).toBe(true);
    const s2 = seg('b', html, 7, 7);
    const wrongPage = anchor(word(2, 0, 4), word(2, 5, 9), [8, 9], null);
    const m2 = computePageLines([s2], [{ segId: 'b', anchor: wrongPage }]);
    expect(rows(m2, 'b').every((r) => r!.endsWith('~'))).toBe(true);
  });

  it('起訖兩端都是定點：結尾用語所在行也用來校正', () => {
    const s = seg('a', html, 7, 7);
    // 結尾用語在第 10 句末（第 101 格，依 36 字估在第 3 行）：講記說在第 4 行 ⇒ 行寬 33
    const withEnd = anchor(word(0, 0, 4), word(9, 5, 9), [7, 1], [7, 4]);
    const m = computePageLines([s], [{ segId: 'a', anchor: withEnd }]);
    expect(rows(m, 'a')[0]).toBe('7-1');
    expect(rows(m, 'a')[14]).toBe('7-5~');
  });
});

describe('頁碼不可靠的段（止觀：文中頁碼是另一版本的）', () => {
  it('文中頁碼超出段的頁範圍 → 忽略，改以段的起訖頁內插；全部標為估算，且頁碼在範圍內遞增', () => {
    const a = seg(
      'a',
      `<p>${pg(13)}${sent(200)}${pg(14)}${sent(200)}${pg(15)}${sent(200)}</p>`,
      336,
      338,
    );
    const m = computePageLines([a], []);
    const locs = m.bySeg.get('a')!;
    expect(locs.every((l) => l && l.approx)).toBe(true);
    // 只靠內插（沒有文中頁碼可依）：另標 byRange，介面顯示「約（可能差數行）」
    expect(locs.every((l) => l && l.byRange)).toBe(true);
    const pages = locs.map((l) => l!.page);
    expect(Math.min(...pages)).toBeGreaterThanOrEqual(336);
    expect(Math.max(...pages)).toBeLessThanOrEqual(338);
    expect([...pages].sort((x, y) => x - y)).toEqual(pages);
    expect(pages[0]).toBe(336);
    // 最後一句的句首在最後一頁之前或之內（段尾才到達 endPage）
    expect(pages[pages.length - 1]).toBeGreaterThanOrEqual(337);
  });

  it('單頁、沒有頁碼標記的段：頁碼就是該頁（行為估算）', () => {
    const a = seg('a', `<p>${sent(30)}</p><p>${sent(30)}</p>`, 340, 340);
    const m = computePageLines([a], []);
    expect(m.bySeg.get('a')!.map((l) => l!.page)).toEqual([340, 340]);
    expect(m.bySeg.get('a')!.every((l) => l!.approx)).toBe(true);
    expect(m.bySeg.get('a')!.every((l) => l!.byRange)).toBe(true);
  });

  it('有文中頁碼標記的段與講記定點都不是 byRange（只有內插的才是）', () => {
    const s = seg('a', `<p>${pg(7)}${sent(100)}${sent(100)}</p>`, 7, 7);
    const m = computePageLines([s], []);
    expect(m.bySeg.get('a')!.every((l) => l!.approx && !l!.byRange)).toBe(true);
  });
});
