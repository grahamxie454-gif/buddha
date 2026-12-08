import { describe, expect, it } from 'vitest';
import {
  markLectureHeadings,
  HEADING_N_START,
  SEGMENT_TITLE_N,
} from '../../src/services/lectureHeadings.js';
import { plainText } from '../../src/importer/sanitize.js';

describe('科判講記定位', () => {
  it('移入的科判與本段原有科判使用各自編號，不因新增前綴改號', () => {
    const source =
      '<p><span class="scripture-outline" data-outline-n="3000004">引導分二。</span></p><p><span class="scripture-outline" data-outline-n="1000000">今初</span></p><p><span class="sn" data-n="1">正文。</span></p>';
    expect(markLectureHeadings(source).anchors.map((a) => a.n)).toEqual([3000004, 1000000, 1]);
    expect(() =>
      markLectureHeadings('<span class="scripture-outline" data-outline-n="2000000">非法</span>'),
    ).toThrow('科判定位編號不合法');
  });
  it('本科判標題有獨立定位，保留既有科判及正文編號；標題文字必須跳脫', () => {
    const source =
      '<span class="scripture-outline">今初</span><span class="sn" data-n="1">甲。</span><span class="sn" data-n="2" data-g="3.4">乙。</span>';
    const result = markLectureHeadings(source, '圓滿 & <種>');
    expect(result.anchors.map((s) => s.n)).toEqual([SEGMENT_TITLE_N, HEADING_N_START, 1, 2]);
    expect(result.html).toContain('圓滿 &amp; &lt;種&gt;');
    expect(result.html).toContain(
      `data-n="${SEGMENT_TITLE_N}" data-outline="1" data-g="3.4" data-ga="1"`,
    );
    expect(result.html).toContain(
      `data-n="${HEADING_N_START}" data-outline="1" data-g="3.4" data-ga="1"`,
    );
    expect(result.html).toContain('<span class="sn" data-n="1">甲。</span>');
  });

  it('保留正文編號、文字與排版，科判使用後方原文的約略定位', () => {
    const source =
      '<p><span class="scripture-outline">第一<strong>親近</strong>善士 &amp; 師長。</span></p><p><span class="sn" data-n="1" data-j="0.1" data-g="2.3">正文。</span></p>';
    const result = markLectureHeadings(source);
    expect(plainText(result.html)).toBe(plainText(source));
    expect(result.html).toContain('<strong>親近</strong>');
    expect(result.html).toContain(
      'data-outline="1" data-j="0.1" data-ja="1" data-g="2.3" data-ga="1"',
    );
    expect(result.anchors).toEqual([
      { n: HEADING_N_START, excerpt: '第一親近善士 & 師長。' },
      { n: 1, excerpt: '' },
    ]);
    expect(result.html).toContain(
      '<span class="sn" data-n="1" data-j="0.1" data-g="2.3">正文。</span>',
    );
  });

  it('科判、正文與頁碼混排時保持閱讀順序；後方科判可沿用前方正文定位', () => {
    const source =
      '<span class="scripture-outline">甲</span><span class="pg">〔P.3〕</span><span class="sn" data-n="1" data-z="1.2">乙</span><span class="scripture-outline">丙<br>丁</span>';
    const result = markLectureHeadings(source);
    expect(result.anchors.map((s) => s.n)).toEqual([HEADING_N_START, 1, HEADING_N_START + 1]);
    expect(result.html.match(/data-za="1"/g)).toHaveLength(2);
    expect(result.html).toContain('<span class="pg">〔P.3〕</span>');
  });
});
