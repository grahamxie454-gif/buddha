import { describe, expect, it } from 'vitest';
import { countChars, excerptOf, formatTaipei } from '../../src/services/text.js';
import { checkCommentBody, COMMENT_MAX_CHARS } from '../../src/services/comments.js';

describe('checkCommentBody（併入筆記後上限 20,000 字）', () => {
  it('換行正規化為 \\n，前後空白修剪', () => {
    expect(checkCommentBody('a\r\nb\rc\n')).toEqual({ ok: true, text: 'a\nb\nc' });
  });
  it('拒絕非字串、空白、NUL、不成對的代理字元', () => {
    for (const v of [undefined, null, 1, {}, '', ' \n\t', 'a\u0000b', 'a\ud800b']) {
      expect(checkCommentBody(v).ok, JSON.stringify(v)).toBe(false);
    }
  });
  it('以字元計：20,000 可、20,001 不可；emoji 算一字', () => {
    expect(COMMENT_MAX_CHARS).toBe(20_000);
    expect(checkCommentBody('😀'.repeat(20000)).ok).toBe(true);
    expect(checkCommentBody('字'.repeat(20001)).ok).toBe(false);
    expect(countChars('😀a')).toBe(2);
  });
});

describe('excerptOf', () => {
  it('壓縮空白、取前 80 字、超過加省略號', () => {
    expect(excerptOf('a\n\n  b\tc')).toBe('a b c');
    expect(excerptOf('字'.repeat(80))).toBe('字'.repeat(80));
    expect(excerptOf('字'.repeat(81))).toBe('字'.repeat(80) + '…');
    expect(excerptOf('😀'.repeat(81))).toBe('😀'.repeat(80) + '…');
  });
});

describe('formatTaipei', () => {
  it('UTC+8', () => {
    expect(formatTaipei(new Date('2026-12-04T16:30:00Z'))).toBe('2026-12-05 00:30');
  });
});
