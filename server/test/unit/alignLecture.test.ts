import { describe, expect, it } from 'vitest';
import {
  alignLecture,
  edgeOverlap,
  hanOnly,
  KAI_MIN_FRAGMENT,
  parseKaiLecture,
  parseLecture,
  tagLectureRefs,
  unitStartBlock,
} from '../../src/importer/alignLecture.js';

const tape = (...parts: string[]): string => parts.join('');
const tc = (t: number) => `<span class="tc" data-t="${t}"></span>`;
const quote = (t: string) =>
  `<blockquote><p><span class="scripture-kai">${t}</span></p></blockquote>`;

describe('parseLecture', () => {
  const html = tape(
    `<p class="no-indent">${tc(7)}</p>`,
    quote('甲乙丙丁戊己庚。'),
    `<p>解說第一段。${tc(72)}</p>`,
    quote('辛壬癸子丑寅卯辰巳午未。'),
    `<p>解說第二段。${tc(150)}</p>`,
  );

  it('以標記切成時間區塊，區塊 j 的起點是第 j 個標記', () => {
    const p = parseLecture(html, 1700);
    expect(p.markers).toBe(3);
    expect(p.blocks.map((b) => [b.start, b.end, b.hasText])).toEqual([
      [0, 7, false],
      [7, 72, true],
      [72, 150, true],
      [150, 1700, false],
    ]);
  });

  it('引文帶所在區塊；不知道長度時最後區塊沒有終點', () => {
    const p = parseLecture(html, null);
    expect(p.quotes.map((q) => q.block)).toEqual([1, 2]);
    expect(p.blocks[3]!.end).toBeNull();
  });

  it('標出哪些區塊有引文；單位從一次讀誦開始、到下一次讀誦之前', () => {
    const q = parseLecture(
      tape(
        `<p>${tc(5)}</p>`,
        quote('甲乙丙丁戊己庚。'),
        `<p>${tc(10)}</p>`,
        quote('辛壬癸子丑寅卯。'),
        `<p>${tc(20)}講解甲。${tc(30)}講解乙，還沒說完${tc(40)}</p>`,
        quote('丑寅卯辰巳午未。'),
      ),
      100,
    );
    // 區塊：0 空、1 引文、2 引文、3 講解、4 講解、5 引文
    expect(q.blocks.map((b) => [b.hasText, b.hasQuote, b.pureQuote])).toEqual([
      [false, false, false],
      [true, true, true],
      [true, true, true],
      [true, false, false],
      [true, false, false],
      [true, true, true],
    ]);
    // 連續讀誦（1、2）是同一個單位，起點是 1；講解 3、4 屬於它
    expect([1, 2, 3, 4].map((k) => unitStartBlock(q.blocks, k))).toEqual([1, 1, 1, 1]);
    expect(unitStartBlock(q.blocks, 5)).toBe(5);
    // 引文後面同一區塊還有講解：不是純引文，下一次引文是新的單位
    const mixed = parseLecture(
      tape(
        `<p>${tc(5)}</p>`,
        quote('甲乙丙丁戊己庚。'),
        `<p>講解。${tc(30)}</p>`,
        quote('辛壬癸子丑寅卯。'),
        `<p>${tc(50)}</p>`,
      ),
      80,
    );
    expect(mixed.blocks.map((b) => [b.hasQuote, b.pureQuote])).toEqual([
      [false, false],
      [true, false],
      [true, true],
      [false, false],
    ]);
    expect(unitStartBlock(mixed.blocks, 2)).toBe(2);
    expect(unitStartBlock(mixed.blocks, 1)).toBe(1);
    // 這一講前面沒有讀誦：講解維持原區塊（接續上一面）
    const head = parseLecture(
      `<p>${tc(5)}上一面的後半。${tc(9)}</p>${quote('甲乙丙丁戊己庚。')}`,
      50,
    );
    expect(unitStartBlock(head.blocks, 1)).toBe(1);
  });

  it('沒有標記時只有一個區塊', () => {
    const p = parseLecture('<p>只有文字。</p>', 100);
    expect(p.markers).toBe(0);
    expect(p.blocks).toHaveLength(1);
  });
});

describe('alignLecture', () => {
  const sents = [
    '甲乙丙丁戊己庚。',
    '辛壬癸子丑寅卯辰巳午未。',
    '天地玄黃宇宙洪荒。',
    '日月盈昃辰宿列張。',
  ];
  const html = tape(
    `<p>${tc(5)}</p>`,
    quote('甲乙丙丁戊己庚。'),
    `<p>解說。${tc(60)}</p>`,
    quote('辛壬癸子丑……寅卯辰巳午未。'),
    `<p>解說。${tc(120)}</p>`,
    quote('日月盈昃辰宿列張。'),
    `<p>解說。${tc(200)}</p>`,
  );

  it('引文涵蓋的句子精確對到；其後的句子標約略；第一個引文之前不對應', () => {
    const r = alignLecture(sents, [{ ord: 0, html, durationSec: 900 }]);
    expect(r[0]).toEqual({ ord: 0, block: 1, approx: false });
    expect(r[1]).toEqual({ ord: 0, block: 2, approx: false });
    expect(r[2]).toEqual({ ord: 0, block: 2, approx: true });
    expect(r[3]).toEqual({ ord: 0, block: 3, approx: false });
  });

  it('第一個引文之前的句子不對應', () => {
    const r = alignLecture(
      ['無關的句子一二三四。', ...sents],
      [{ ord: 0, html, durationSec: null }],
    );
    expect(r[0]).toBeNull();
    expect(r[1]).not.toBeNull();
  });

  it('多講合併成一條時間軸（依引文起始句）', () => {
    const a = tape(`<p>${tc(3)}</p>`, quote('甲乙丙丁戊己庚。'), `<p>講。${tc(50)}</p>`);
    const b = tape(`<p>${tc(4)}</p>`, quote('天地玄黃宇宙洪荒。'), `<p>講。${tc(70)}</p>`);
    const r = alignLecture(sents, [
      { ord: 0, html: a, durationSec: null },
      { ord: 1, html: b, durationSec: null },
    ]);
    expect(r[0]!.ord).toBe(0);
    expect(r[1]).toEqual({ ord: 0, block: 1, approx: true });
    expect(r[2]).toEqual({ ord: 1, block: 1, approx: false });
    expect(r[3]).toEqual({ ord: 1, block: 1, approx: true });
  });

  it('太短的引文片段不採用，避免誤配', () => {
    const h = tape(`<p>${tc(3)}</p>`, quote('甲乙。'), `<p>講。${tc(9)}</p>`);
    expect(
      alignLecture(sents, [{ ord: 0, html: h, durationSec: null }]).every((x) => x === null),
    ).toBe(true);
  });

  it('沒有講記或沒有原文時回傳空對應', () => {
    expect(alignLecture([], [{ ord: 0, html, durationSec: null }])).toEqual([]);
    expect(alignLecture(sents, [])).toEqual([null, null, null, null]);
  });
});

describe('tagLectureRefs', () => {
  it('只在句子的 .sn 加屬性，不改文字', () => {
    const y =
      '<p><span class="sn" data-n="1" data-p="3" data-l="2" data-a="0">甲</span><span class="sn" data-n="2">乙</span></p>';
    const out = tagLectureRefs(y, [{ ord: 1, block: 4, approx: true }, null]);
    expect(out).toContain('<span class="sn" data-n="1" data-j="1.4" data-ja="1" data-p="3"');
    expect(out).toContain('<span class="sn" data-n="2">乙');
    expect(out.replace(/ data-j="[^"]*" data-ja="\d"/g, '')).toBe(y);
  });

  it('廣海明月 data-g／data-ga、止觀初探 data-z／data-za；可疊加在已有的 data-j 上', () => {
    const y = '<p><span class="sn" data-n="1" data-p="3">甲</span></p>';
    const a = tagLectureRefs(y, [{ ord: 2, block: 1, approx: false }], 'j');
    const b = tagLectureRefs(a, [{ ord: 5, block: 3, approx: true }], 'g');
    const c = tagLectureRefs(b, [{ ord: 7, block: 0, approx: false }], 'z');
    expect(c).toContain('data-j="2.1" data-ja="0"');
    expect(c).toContain('data-g="5.3" data-ga="1"');
    expect(c).toContain('data-z="7.0" data-za="0"');
    expect(c.replace(/ data-[jgz]a?="[^"]*"/g, '').replace(/ data-[jgz]a="[^"]*"/g, '')).toBe(y);
  });
});

const kai = (t: string) => `<span class="scripture-kai">${t}</span>`;

describe('parseKaiLecture（廣海明月、止觀初探：楷體引原文）', () => {
  const html = tape(
    tc(0),
    '<p>大家好，我們今天接著學。</p>',
    tc(30),
    `<p>請看原文：${kai('今勤瑜伽多寡聞，')}${kai('廣聞不善於修要。')}</p>`,
    tc(60),
    `<p class="x">${kai('先教後證互為因果之理要明白')}</p>`,
    tc(90),
    '<p>這是解說，沒有引文。</p>',
  );

  it('時間區塊同日常講記；有楷體引文的區塊算有引文，連續的楷體合成一段引文', () => {
    const r = parseKaiLecture(html, 120);
    expect(r.markers).toBe(4);
    expect(r.blocks.map((b) => [b.start, b.end])).toEqual([
      [0, 0],
      [0, 30],
      [30, 60],
      [60, 90],
      [90, 120],
    ]);
    expect(r.blocks.map((b) => b.hasQuote)).toEqual([false, false, true, true, false]);
    // 區塊 2 有其他文字（「請看原文：」）→ 不是純引文；區塊 3 只有引文
    expect(r.blocks.map((b) => b.pureQuote)).toEqual([false, false, false, true, false]);
    expect(r.quotes.map((q) => [q.block, hanOnly(q.text)])).toEqual([
      [2, '今勤瑜伽多寡聞廣聞不善於修要'],
      [3, '先教後證互為因果之理要明白'],
    ]);
  });

  it('夾註（supannotation）不算引文，也不打斷引文；太短的楷體不採用', () => {
    const h = tape(
      tc(0),
      `<p>${kai('先教後證互為因果')}<span class="scripture-kai scripture-supannotation-ba">巴云甲乙丙</span>${kai('之理要明白')}</p>`,
      tc(10),
      `<p>${kai('短句')}</p>`,
    );
    const r = parseKaiLecture(h, null);
    expect(r.quotes.map((q) => hanOnly(q.text))).toEqual(['先教後證互為因果之理要明白']);
    expect(r.blocks.map((b) => b.hasQuote)).toEqual([false, true, false]);
    expect(KAI_MIN_FRAGMENT).toBe(8);
  });

  it('用楷體引文把原文句子對到區塊：引到的句子精確、其後的句子約略、單位從引文區塊起算', () => {
    const sents = [
      '今勤瑜伽多寡聞廣聞不善於修要。',
      '先教後證互為因果之理要明白。',
      '這一句講記沒有引用到它。',
    ];
    const refs = alignLecture(sents, [{ ord: 0, html, durationSec: 120 }], {
      parse: parseKaiLecture,
      minFragment: KAI_MIN_FRAGMENT,
    });
    expect(refs[0]).toEqual({ ord: 0, block: 2, approx: false });
    expect(refs[1]).toEqual({ ord: 0, block: 3, approx: false });
    // 最後一句在最後一個引文之後：約略，沿用最後一次引文所在單位
    expect(refs[2]).toMatchObject({ ord: 0, approx: true });
  });
});

describe('hanOnly', () => {
  it('只留漢字', () => {
    expect(hanOnly('「甲 乙」，ab1。丙…')).toBe('甲乙丙');
  });
});

describe('引文橫跨相鄰兩段（edgeOverlap）', () => {
  const quote =
    '成就定學分二共者謂由奢摩他門得堪能心不共定學者謂具極穩生起次第此復三年或六年中修明禁行';
  it('這一段整段都在引文裡', () => {
    const full = '共者謂由奢摩他門得堪能心';
    expect(edgeOverlap(full, quote)).toEqual({ start: 0, end: full.length });
  });
  it('引文的結尾就是這一段的開頭', () => {
    const full = '不共定學者謂具極穩生起次第此復三年或六年中修明禁行成就慧學中';
    expect(edgeOverlap(full, quote)).toEqual({ start: 0, end: full.length - 5 });
  });
  it('引文的開頭就是這一段的結尾', () => {
    const full = '前面別的文字很多很多然後成就定學分二共者謂由奢摩他門';
    const e = edgeOverlap(full, quote);
    expect(e?.end).toBe(full.length);
    expect(full.slice(e!.start)).toBe('成就定學分二共者謂由奢摩他門');
  });
  it('重疊太短不採用', () => {
    expect(edgeOverlap('完全不相干的原文內容很長很長很長', quote)).toBeNull();
    expect(edgeOverlap('修明禁行', quote)).toBeNull();
  });
  it('alignLecture：跨段引文的兩段各自對到', () => {
    const lec = (html: string) => [{ ord: 0, html, durationSec: 100 }];
    const html = `<p><span class="tc" data-t="1"></span></p><blockquote><p>${quote.replace('成就定學分二', '成就定學分二。')}</p></blockquote><p>講解</p>`;
    const first = alignLecture(['共者謂由奢摩他門得堪能心。'], lec(html));
    expect(first[0]).toMatchObject({ ord: 0 });
    const second = alignLecture(
      ['不共定學者謂具極穩生起次第。', '此復三年或六年中修明禁行。'],
      lec(html),
    );
    expect(second[0]).toMatchObject({ ord: 0 });
  });
});

describe('hanOnly 異體字', () => {
  it('毘／毗 視為同一字', () => {
    expect(hanOnly('毘缽舍那')).toBe(hanOnly('毗缽舍那'));
  });
});
