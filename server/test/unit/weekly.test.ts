import { describe, expect, it } from 'vitest';
import {
  bandOf,
  markWeeklyBand,
  parseTypedLine,
  pointLabel,
  rangeLabel,
  rangeWhere,
  weeklyBadges,
  type WeeklyRange,
} from '../../src/services/weekly.js';

const pt = (
  segId: string,
  n: number | null,
  page: number | null,
  line: number | null,
  approx = false,
  byRange = false,
) => ({
  segId,
  segTitle: `段${segId}`,
  seq: 1,
  n,
  page,
  line,
  approx: n === null ? null : approx,
  byRange: n === null ? null : byRange,
  excerpt: n === null ? null : '成就金剛乘律儀者。',
});
const range = (over: Partial<WeeklyRange>): WeeklyRange => ({
  scriptureCode: 'lamrim',
  scriptureTitle: '廣論',
  start: pt('1.1', 3, 5, 4),
  end: null,
  covered: ['1.1'],
  setByName: null,
  setOn: '',
  ...over,
});

describe('頁行文字', () => {
  it('估算的頁行前面加「約」；精確的不加', () => {
    expect(pointLabel({ page: 5, line: 4, approx: false })).toBe('P5-L4');
    expect(pointLabel({ page: 5, line: 4, approx: true })).toBe('約 P5-L4');
  });

  it('只靠段起訖頁內插的（止觀）：標「約（可能差數行）」；範圍文字也說明', () => {
    expect(pointLabel({ page: 5, line: 4, approx: true, byRange: true })).toBe(
      '約（可能差數行） P5-L4',
    );
    const rough = range({ start: pt('1.1', 3, 5, 4, true, true), end: pt('1.2', 2, 6, 2, true) });
    expect(rangeLabel(rough)).toBe('P5-L4 ~ P6-L2（約；可能差數行）');
    // 終點才是內插的也一樣；一般估算仍只寫（約）
    const roughEnd = range({ start: pt('1.1', 3, 5, 4), end: pt('1.2', 2, 6, 2, true, true) });
    expect(rangeLabel(roughEnd)).toBe('P5-L4 ~ P6-L2（約；可能差數行）');
    expect(rangeLabel(range({ start: pt('1.1', 3, 5, 4, true, true) }))).toBe(
      'P5-L4 起（約；可能差數行；尚未設定終點）',
    );
  });

  it('範圍文字：起訖都精確 → 不加；任一端估算 → 結尾加（約）', () => {
    const exact = range({ start: pt('1.1', 3, 5, 4), end: pt('1.2', 2, 6, 2) });
    expect(rangeLabel(exact)).toBe('P5-L4 ~ P6-L2');
    const rough = range({ start: pt('1.1', 3, 5, 4), end: pt('1.2', 2, 6, 2, true) });
    expect(rangeLabel(rough)).toBe('P5-L4 ~ P6-L2（約）');
  });

  it('只有起點：說明尚未設定終點；舊式只指定一段：顯示整段', () => {
    expect(rangeLabel(range({ start: pt('1.1', 3, 5, 4, true) }))).toBe(
      'P5-L4 起（約；尚未設定終點）',
    );
    expect(rangeLabel(range({ start: pt('1.1', null, null, null) }))).toBe('〈段1.1〉整段');
  });
});

describe('後台輸入的頁-行', () => {
  it.each([
    ['5-4', { page: 5, line: 4 }],
    [' 12 - 13 ', { page: 12, line: 13 }],
    ['P5-L4', { page: 5, line: 4 }],
    ['p5-l4', { page: 5, line: 4 }],
    ['5－4', { page: 5, line: 4 }],
  ])('%s', (input, want) => {
    expect(parseTypedLine(input)).toEqual(want);
  });
  it.each(['', '5', '5-', '-4', '5-0', '5-14', '0-3', 'a-b', '5-4-3', '5-L', '1e3-4'])(
    '格式不對：%j → null',
    (input) => {
      expect(parseTypedLine(input)).toBeNull();
    },
  );
});

describe('原文頁面的本週標示', () => {
  const html =
    '<p><span class="sn" data-n="1" data-p="5" data-l="3" data-a="0"><span class="sent" data-s="1">甲。</span></span>' +
    '<span class="sn" data-n="2" data-p="5" data-l="4" data-a="1">乙。</span>' +
    '<span class="sn" data-n="2">乙二</span>' +
    '<span class="sn" data-n="3" data-p="5" data-l="5" data-a="1">丙。</span></p>';

  it('範圍內的句子加 data-wk，起點那句另有「本週起」標籤；範圍外的不變', () => {
    const out = markWeeklyBand(html, { fromN: 2, toN: 3, startHere: true });
    expect(out).toContain('<span class="sn" data-n="1" data-p="5" data-l="3" data-a="0">');
    expect(out).toContain(
      '<span class="sn" data-n="2" data-p="5" data-l="4" data-a="1" data-wk="start">',
    );
    expect(out).toContain('<span class="wk-tag">本週起</span>乙。');
    // 同一句的後續片段也在範圍內，但不再有標籤
    expect(out).toContain('<span class="sn" data-n="2" data-wk="in">乙二');
    expect(out).toContain(
      '<span class="sn" data-n="3" data-p="5" data-l="5" data-a="1" data-wk="in">',
    );
    expect(out.match(/本週起/g)).toHaveLength(1);
  });

  it('本段只是範圍的中間或尾端：沒有「本週起」標籤；toN 為空代表到段尾', () => {
    const out = markWeeklyBand(html, { fromN: 1, toN: null, startHere: false });
    expect(out).not.toContain('wk-tag');
    expect(out.match(/data-wk="in"/g)).toHaveLength(4);
  });

  it('標示只加屬性與標籤，不改任何文字', () => {
    const out = markWeeklyBand(html, { fromN: 1, toN: 3, startHere: true });
    const text = (s: string) => s.replace(/<[^>]*>/g, '');
    expect(text(out.replace(/<span class="wk-tag">[^<]*<\/span>/g, ''))).toBe(text(html));
  });
});

describe('範圍所在的段與科判標示', () => {
  it('跨段：甲至乙；同段：只有甲；舊式整段：空字串', () => {
    const two = range({
      start: pt('1.1', 3, 5, 4),
      end: { ...pt('1.2', 2, 6, 2), segTitle: '乙段' },
      covered: ['1.1', '1.2'],
    });
    expect(rangeWhere(two)).toBe('〈段1.1〉至〈乙段〉');
    expect(rangeWhere(range({ end: pt('1.1', 5, 5, 9) }))).toBe('〈段1.1〉');
    expect(rangeWhere(range({ start: pt('1.1', null, null, null) }))).toBe('');
  });

  it('涵蓋的每一段都有「本週研討」標示；沒有範圍就沒有', () => {
    const r = range({ covered: ['1.1', '1.2', '1.3'] });
    expect([...weeklyBadges(r)!.keys()]).toEqual(['1.1', '1.2', '1.3']);
    expect(weeklyBadges(null)).toBeUndefined();
  });
});

describe('本段在範圍中的句子（bandOf）', () => {
  it('範圍不涵蓋本段 → null', () => {
    expect(bandOf(null, '1.1')).toBeNull();
    expect(bandOf(range({}), '9.9')).toBeNull();
  });

  it('起點與終點同一段：起點句到終點句；本段才有「本週起」', () => {
    const r = range({ start: pt('1.1', 3, 5, 4), end: pt('1.1', 6, 5, 9) });
    expect(bandOf(r, '1.1')).toEqual({ fromN: 3, toN: 6, startHere: true });
  });

  it('跨段：起點段從起點句到段尾；中間段整段；終點段從第一句到終點句', () => {
    const r = range({
      start: pt('1.1', 3, 5, 4),
      end: pt('1.3', 2, 7, 1),
      covered: ['1.1', '1.2', '1.3'],
    });
    expect(bandOf(r, '1.1')).toEqual({ fromN: 3, toN: null, startHere: true });
    expect(bandOf(r, '1.2')).toEqual({ fromN: 1, toN: null, startHere: false });
    expect(bandOf(r, '1.3')).toEqual({ fromN: 1, toN: 2, startHere: false });
  });

  it('只有起點（還沒設終點）：只標起點那一句，不把整段後半都算進去', () => {
    expect(bandOf(range({ start: pt('1.1', 3, 5, 4) }), '1.1')).toEqual({
      fromN: 3,
      toN: 3,
      startHere: true,
    });
  });

  it('舊式整段：全段、沒有「本週起」標籤', () => {
    expect(bandOf(range({ start: pt('1.1', null, null, null) }), '1.1')).toEqual({
      fromN: 1,
      toN: null,
      startHere: false,
    });
  });
});
