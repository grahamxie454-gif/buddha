/**
 * 「如何學習廣論」導讀頁的內容資料（ADR 0066）。
 * 這些是導讀者依科判標題整理的，不是原書內容；頁面上會註明。
 */

export type GuideTag = '教理' | '修法' | '兼' | '修心量';

const L: GuideTag = '教理';
const X: GuideTag = '修法';
const B: GuideTag = '兼';
const M: GuideTag = '修心量';

/**
 * 總覽圖前三層節點的標籤（科判編號 → 標籤）。null＝序、結等，不標。
 * 判斷準則：標題寫「如何修」「…之理」「思惟」等直接教修行的為「修法」；
 * 「…之相」「抉擇」「破執」「殊勝」等說明道理的為「教理」；「…之量」是檢查標準；
 * 下面既有教理又有修法的為「兼」。
 */
export const NODE_TAGS: Readonly<Record<string, GuideTag | null>> = {
  // 道前基礎
  '0': null,
  '1': L,
  '1.1': L,
  '1.2': L,
  '1.2.1': L,
  '1.2.2': L,
  '1.3': L,
  '1.3.1': L,
  '1.3.2': L,
  '2': L,
  '2.1': L,
  '2.2': L,
  '2.3': L,
  '2.4': L,
  '3': X,
  '3.1': X,
  '3.1.1': X,
  '3.1.2': X,
  '3.1.3': X,
  '3.2': X,
  '3.2.1': X,
  '3.2.2': X,
  '3.2.3': X,
  '3.2.4': X,
  '3.3': X,
  '4': B,
  '4.1': B,
  '4.1.1': B,
  '4.1.2': X,
  '4.2': B,
  '4.2.1': B,
  '4.2.2': L,
  // 下士道
  X1: X,
  'X1.1': X,
  'X1.1.1': X,
  'X1.1.2': X,
  'X1.2': B,
  'X1.2.1': X,
  'X1.2.2': B,
  X2: M,
  X3: L,
  // 中士道
  M1: X,
  'M1.1': X,
  'M1.2': X,
  'M1.2.1': X,
  'M1.2.2': X,
  M2: M,
  M3: L,
  M4: L,
  'M4.1': L,
  'M4.2': L,
  'M4.2.1': L,
  'M4.2.2': L,
  'M4.2.3': L,
  // 上士道
  S1: L,
  S2: B,
  'S2.1': L,
  'S2.1.1': L,
  'S2.1.2': L,
  'S2.1.3': L,
  'S2.2': X,
  'S2.2.1': X,
  'S2.2.2': X,
  'S2.3': M,
  'S2.4': X,
  'S2.4.1': X,
  'S2.4.2': X,
  'S2.4.3': X,
  S3: B,
  'S3.1': L,
  'S3.2': L,
  'S3.3': B,
  'S3.3.1': B,
  // 止觀
  Z1: L,
  Z2: L,
  Z3: L,
  Z4: L,
  Z5: L,
  Z6: X,
  'Z6.1': X,
  'Z6.1.1': X,
  'Z6.1.2': X,
  'Z6.1.3': M,
  'Z6.2': B,
  'Z6.2.1': B,
  'Z6.2.2': L,
  'Z6.2.3': X,
  'Z6.2.4': M,
  'Z6.3': X,
  Z7: L,
  Z8: X,
  Z9: null,
  Z10: null,
  // 附錄：略論止觀章（P.561–585，ADR 0071）
  F1: B,
  'F1.1': L,
  'F1.2': X,
  'F1.2.1': X,
  'F1.2.2': M,
  'F1.3': B,
  'F1.3.1': X,
  'F1.3.2': B,
  'F1.4': X,
  F2: null,
};

/** 各篇章在總覽圖上的目標與簡介（篇章代號 → 文字）。 */
export const SECTION_BLURBS: Readonly<Record<string, { goal: string; summary: string }>> = {
  daoqian: {
    goal: '打穩根基',
    summary: '先確立「為什麼學、怎麼學」，再依止善知識、認識暇滿人身。',
  },
  xiashi: { goal: '後世安樂', summary: '念死、思惟三惡趣苦、皈依、深信業果。' },
  zhongshi: { goal: '出離生死', summary: '苦諦、集諦、十二緣起、三學。' },
  shangshi: { goal: '成佛利他', summary: '發菩提心（七重因果、自他相換），學六度四攝。' },
  zhiguan: { goal: '空正見', summary: '奢摩他（止）與毗缽舍那（觀），並略說金剛乘。' },
  fulu: {
    goal: '止觀略要',
    summary: '福智版附錄：《菩提道次第略論》止觀章，把修止、修觀、止觀雙運濃縮成二十多頁。',
  },
};

/** 總覽圖畫到第幾層（科判樹第一層為 1）。 */
export const MAP_MAX_DEPTH = 3;

/** 三士道對照表中「修心量」連到的科判編號。 */
export const MEASURE_NODES = {
  xiashi: 'X2',
  zhongshi: 'M2',
  shangshi: 'S2.3',
} as const;

/** 導讀頁只屬於廣論（ADR 0066）。 */
export const GUIDE_SCRIPTURE = 'lamrim';
