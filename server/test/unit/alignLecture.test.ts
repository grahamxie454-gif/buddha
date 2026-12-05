import { describe, expect, it } from 'vitest';
import {
  alignLecture,
  hanOnly,
  parseLecture,
  tagLectureRefs,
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

  it('區塊最後一個字不是句末標點時 openEnd 為真（A 面結尾語句沒說完）', () => {
    const p = parseLecture(
      tape(
        `<p>${tc(5)}說到一半的話<em>還沒</em>${tc(60)}完整的一句話。</p>`,
        `<p>「引號結尾」${tc(90)}</p>`,
      ),
      200,
    );
    expect(p.blocks.map((b) => b.openEnd)).toEqual([false, true, false, false]);
    const q = parseLecture(`<p>${tc(5)}前面的話，接著說。</p>`, 100);
    expect(q.blocks.map((b) => b.openEnd)).toEqual([false, false]);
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
});

describe('hanOnly', () => {
  it('只留漢字', () => {
    expect(hanOnly('「甲 乙」，ab1。丙…')).toBe('甲乙丙');
  });
});
