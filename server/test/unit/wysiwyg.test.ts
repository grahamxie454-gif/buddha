import { describe, expect, it } from 'vitest';
import { parseInline } from '../../public/js/md.js';
import { segmentsToMd } from '../../public/js/wysiwyg.js';

/** 所見即所得編輯區的「片段 → 簡易 Markdown」（DOM 部分由 e2e 在真瀏覽器測）。 */
describe('segmentsToMd', () => {
  it('純文字、粗體、斜體、粗斜體', () => {
    expect(segmentsToMd([{ text: '甲' }])).toBe('甲');
    expect(segmentsToMd([{ text: '甲', b: true }])).toBe('**甲**');
    expect(segmentsToMd([{ text: '甲', i: true }])).toBe('*甲*');
    expect(segmentsToMd([{ text: '甲', b: true, i: true }])).toBe('***甲***');
  });
  it('相鄰同樣式的片段合併', () => {
    expect(
      segmentsToMd([
        { text: '甲', b: true },
        { text: '乙', b: true },
      ]),
    ).toBe('**甲乙**');
  });
  it('前後空白移到記號外面（記號貼著空白會失效）', () => {
    expect(segmentsToMd([{ text: ' 甲 ', b: true }])).toBe(' **甲** ');
    expect(segmentsToMd([{ text: '   ', b: true }])).toBe('   ');
  });
  it('星號與反斜線跳脫', () => {
    expect(segmentsToMd([{ text: 'a*b\\c' }])).toBe('a\\*b\\\\c');
    expect(segmentsToMd([{ text: '*x', b: true }])).toBe('**\\*x**');
  });
  it('粗體接斜體可直接相連；斜體接粗體會隔開，否則會被誤解析', () => {
    expect(
      segmentsToMd([
        { text: 'a', b: true },
        { text: 'b', i: true },
      ]),
    ).toBe('**a***b*');
    const sep = segmentsToMd([
      { text: 'a', i: true },
      { text: 'b', b: true },
    ]);
    expect(sep).toBe('*a*​**b**');
    expect(parseInline(sep)).toMatchObject([{ t: 'i' }, { t: 'text', v: '​' }, { t: 'b' }]);
  });
  it('轉出去再解析回來，樣式不變', () => {
    const md = segmentsToMd([
      { text: '前 ' },
      { text: '粗', b: true },
      { text: ' 中 ' },
      { text: '斜', i: true },
      { text: ' 後 ' },
      { text: '兩者', b: true, i: true },
    ]);
    expect(parseInline(md)).toEqual([
      { t: 'text', v: '前 ' },
      { t: 'b', c: [{ t: 'text', v: '粗' }] },
      { t: 'text', v: ' 中 ' },
      { t: 'i', c: [{ t: 'text', v: '斜' }] },
      { t: 'text', v: ' 後 ' },
      { t: 'b', c: [{ t: 'i', c: [{ t: 'text', v: '兩者' }] }] },
    ]);
  });
});
