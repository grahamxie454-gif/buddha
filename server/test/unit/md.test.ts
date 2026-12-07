import { describe, expect, it } from 'vitest';
import { mdPlain, parseInline, parseMarkdown } from '../../public/js/md.js';
import {
  shiftIndent,
  toggleBullet,
  toggleNumber,
  toggleQuote,
  toggleWrap,
} from '../../public/js/mdedit.js';
import { commentExcerpt } from '../../src/services/text.js';

const apply = (v: string, e: { from: number; to: number; text: string }) =>
  v.slice(0, e.from) + e.text + v.slice(e.to);

describe('parseInline', () => {
  it('粗體、斜體、巢狀、跳脫', () => {
    expect(parseInline('a **b** c')).toEqual([
      { t: 'text', v: 'a ' },
      { t: 'b', c: [{ t: 'text', v: 'b' }] },
      { t: 'text', v: ' c' },
    ]);
    expect(parseInline('*x*')).toEqual([{ t: 'i', c: [{ t: 'text', v: 'x' }] }]);
    expect(parseInline('**a *b* c**')[0]).toMatchObject({ t: 'b' });
    expect(parseInline('\\*不是斜體\\*')).toEqual([{ t: 'text', v: '*不是斜體*' }]);
  });
  it('單獨的星號、前後有空白的星號不當成記號', () => {
    expect(parseInline('2 * 3 * 4')).toEqual([{ t: 'text', v: '2 * 3 * 4' }]);
    expect(parseInline('**未結束')).toEqual([{ t: 'text', v: '**未結束' }]);
  });
  it('不會把 HTML 當成標籤（只是文字節點）', () => {
    expect(parseInline('<script>alert(1)</script>')).toEqual([
      { t: 'text', v: '<script>alert(1)</script>' },
    ]);
  });
});

describe('parseMarkdown', () => {
  it('純文字：單一換行保留為同一段內的換行，空行分段', () => {
    const b = parseMarkdown('第一行\n第二行\n\n第三段');
    expect(b).toHaveLength(2);
    expect(b[0]).toMatchObject({ t: 'p', indent: 0 });
    expect((b[0] as { lines: unknown[] }).lines).toHaveLength(2);
  });
  it('項目與編號、巢狀、換類型開新清單', () => {
    const b = parseMarkdown('- a\n  - b\n  - c\n- d\n1. x\n2. y');
    expect(b).toHaveLength(2);
    const l0 = b[0] as { ordered: boolean; items: { sub: unknown[] }[] };
    expect(l0.ordered).toBe(false);
    expect(l0.items).toHaveLength(2);
    expect(l0.items[0]?.sub).toHaveLength(1);
    expect((b[1] as { ordered: boolean }).ordered).toBe(true);
  });
  it('縮排一次跳多層只算深一層；先縮排後回到最外層', () => {
    const b = parseMarkdown('- a\n        - deep\n- z');
    const l = b[0] as { items: { sub: { items: unknown[] }[] }[] };
    expect(l.items).toHaveLength(2);
    expect(l.items[0]?.sub[0]?.items).toHaveLength(1);
  });
  it('第一行就縮排的清單當成最外層', () => {
    const b = parseMarkdown('    - a\n    - b');
    expect(b).toHaveLength(1);
    expect((b[0] as { items: unknown[] }).items).toHaveLength(2);
  });
  it('引用與段落縮排', () => {
    expect(parseMarkdown('> 引文\n> 第二行')[0]).toMatchObject({ t: 'quote' });
    expect(parseMarkdown('    縮排的段落')[0]).toMatchObject({ t: 'p', indent: 2 });
    expect(parseMarkdown('\u3000\u3000全形縮排')[0]).toMatchObject({ t: 'p', indent: 2 });
  });
  it('空字串沒有區塊', () => {
    expect(parseMarkdown('')).toEqual([]);
    expect(parseMarkdown('  \n \n')).toEqual([]);
  });
});

describe('mdPlain／commentExcerpt', () => {
  it('去掉標記', () => {
    expect(mdPlain('**重點**：*這個*\n- 一\n- 二')).toBe('重點：這個 一 二');
    expect(commentExcerpt('**重點**：*這個*\n- 一\n- 二')).toBe('重點：這個 一 二');
    expect(commentExcerpt('> 引用\n1. 第一')).toBe('引用 第一');
  });
  it('沒有標記的舊留言原樣', () => {
    expect(commentExcerpt('一般的留言，沒有標記。')).toBe('一般的留言，沒有標記。');
  });
});

describe('工具列的文字變換', () => {
  it('粗體：包住選取、再按一次拿掉；空選取放一組記號', () => {
    const v = '你好世界';
    const e = toggleWrap(v, 2, 4, '**');
    expect(apply(v, e)).toBe('你好**世界**');
    expect([e.selStart, e.selEnd]).toEqual([4, 6]);
    const v2 = '你好**世界**';
    expect(apply(v2, toggleWrap(v2, 4, 6, '**'))).toBe('你好世界');
    expect(apply(v2, toggleWrap(v2, 2, 8, '**'))).toBe('你好世界');
    const e3 = toggleWrap('ab', 1, 1, '*');
    expect(apply('ab', e3)).toBe('a**b');
    expect(e3.selStart).toBe(2);
  });
  it('選取前後的空白留在記號外', () => {
    expect(apply(' 字 ', toggleWrap(' 字 ', 0, 3, '**'))).toBe(' **字** ');
  });
  it('斜體不誤判粗體的星號', () => {
    const v = '**粗**';
    expect(apply(v, toggleWrap(v, 2, 3, '*'))).toBe('***粗***');
  });
  it('項目：多行加上、再按拿掉；編號依序；換種類會替換', () => {
    const v = '甲\n乙\n丙';
    const b = apply(v, toggleBullet(v, 0, v.length));
    expect(b).toBe('- 甲\n- 乙\n- 丙');
    expect(apply(b, toggleBullet(b, 0, b.length))).toBe(v);
    const n = apply(v, toggleNumber(v, 0, v.length));
    expect(n).toBe('1. 甲\n2. 乙\n3. 丙');
    expect(apply(n, toggleBullet(n, 0, n.length))).toBe('- 甲\n- 乙\n- 丙');
    expect(apply(n, toggleNumber(n, 0, n.length))).toBe(v);
  });
  it('只動選到的行，游標在行中也只動那一行', () => {
    const v = '甲\n乙\n丙';
    expect(apply(v, toggleBullet(v, 3, 3))).toBe('甲\n- 乙\n丙');
  });
  it('縮排與減少縮排；引用', () => {
    const v = '- 甲\n- 乙';
    const i = apply(v, shiftIndent(v, 0, v.length, 1));
    expect(i).toBe('  - 甲\n  - 乙');
    expect(apply(i, shiftIndent(i, 0, i.length, -1))).toBe(v);
    expect(apply(v, shiftIndent(v, 0, 0, -1))).toBe(v);
    expect(apply('話', toggleQuote('話', 0, 1))).toBe('> 話');
    expect(apply('> 話', toggleQuote('> 話', 0, 3))).toBe('話');
  });
});

describe('粗斜體 ***（所見即所得編輯器輸出）', () => {
  it('***x*** 解析成粗體裡的斜體', () => {
    expect(parseInline('a ***x*** b')).toEqual([
      { t: 'text', v: 'a ' },
      { t: 'b', c: [{ t: 'i', c: [{ t: 'text', v: 'x' }] }] },
      { t: 'text', v: ' b' },
    ]);
  });
  it('沒有收尾的 *** 維持原樣', () => {
    expect(parseInline('***x')).toEqual([{ t: 'text', v: '***x' }]);
  });
});
