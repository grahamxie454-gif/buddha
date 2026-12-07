import { describe, expect, it } from 'vitest';
import {
  classifyMedia,
  descriptionFromHtml,
  pageLabel,
  parseSource,
  safeHttpUrl,
  segmentTitle,
} from '../../src/services/format.js';

describe('segmentTitle', () => {
  it('依 3.3 格式：段標題｜篇章・P.起｜經典', () => {
    expect(
      segmentTitle({
        title: '皈敬頌',
        sectionTitle: '道前基礎',
        startPage: 1,
        scriptureTitle: '菩提道次第廣論',
      }),
    ).toBe('皈敬頌｜道前基礎・P.1｜菩提道次第廣論');
  });
  it('沒有頁碼就省略', () => {
    expect(
      segmentTitle({ title: 'a', sectionTitle: 'b', startPage: null, scriptureTitle: 'c' }),
    ).toBe('a｜b｜c');
  });
});

describe('descriptionFromHtml', () => {
  it('去標記與頁碼記號，約 100 字加刪節號', () => {
    const html = `<p><span class="pg">〔P.1〕</span>${'甲'.repeat(150)}</p>`;
    const d = descriptionFromHtml(html);
    expect(d).toBe('甲'.repeat(100) + '…');
    expect(d).not.toContain('P.1');
  });
  it('短文不加刪節號、不含標記或換行', () => {
    expect(descriptionFromHtml('<p>你好</p>\n<p>世界</p>')).toBe('你好 世界');
  });
  it('跳脫後的字元還原為純文字', () => {
    expect(descriptionFromHtml('<p>a &lt; b</p>')).toBe('a < b');
  });
});

describe('pageLabel', () => {
  it('單頁、跨頁、無頁碼', () => {
    expect(pageLabel(3, 3)).toBe('P.3');
    expect(pageLabel(3, null)).toBe('P.3');
    expect(pageLabel(3, 5)).toBe('P.3–P.5');
    expect(pageLabel(null, null)).toBe('');
  });
});

describe('safeHttpUrl／classifyMedia', () => {
  it('只放行 http(s)', () => {
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,x')).toBeNull();
    expect(safeHttpUrl('not a url')).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
    expect(safeHttpUrl('https://amec.amrtf.org/reader/B000026/1')).toBe(
      'https://amec.amrtf.org/reader/B000026/1',
    );
  });
  it('月光藏 CDN 為音檔，其餘（YouTube 等）為連結，壞網址略過', () => {
    expect(classifyMedia('https://cdn.amec.amrtf.org/volumeMedia/B/1/x')?.kind).toBe('audio');
    expect(classifyMedia('http://cdn.amec.amrtf.org/x')?.kind).toBe('link');
    expect(classifyMedia('https://youtu.be/abc')?.kind).toBe('link');
    expect(classifyMedia('https://evil.example/cdn.amec.amrtf.org/x.mp3')?.kind).toBe('link');
    expect(classifyMedia('javascript:x')).toBeNull();
    expect(classifyMedia(null)).toBeNull();
  });
});

describe('parseSource', () => {
  it('整理著作、編號、卷次、版本、更新日、網址', () => {
    expect(
      parseSource({
        title: '廣海明月',
        work: 'B000035',
        volume: 1,
        version: '2.0.1',
        timestamp: '2022-01-31T16:14:41Z',
        url: 'https://amec.amrtf.org/reader/B000035/1',
      }),
    ).toEqual({
      title: '廣海明月',
      work: 'B000035',
      volume: '1',
      version: '2.0.1',
      updated: '2022-01-31',
      url: 'https://amec.amrtf.org/reader/B000035/1',
    });
  });
  it('欄位缺漏或網址不安全時為 null', () => {
    const s = parseSource({ url: 'javascript:alert(1)' });
    expect(s.url).toBeNull();
    expect(s.title).toBeNull();
    expect(s.updated).toBeNull();
  });
});
