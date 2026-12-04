import { describe, expect, it } from 'vitest';
import { checkNoteBody, countChars, excerptOf, formatTaipei } from '../../src/services/notes.js';

describe('checkNoteBody', () => {
  it('換行正規化為 \\n，其餘原樣保留（含前後空白）', () => {
    expect(checkNoteBody('a\r\nb\rc\n')).toEqual({ ok: true, body: 'a\nb\nc\n' });
    expect(checkNoteBody('  縮排  ')).toEqual({ ok: true, body: '  縮排  ' });
  });
  it('拒絕非字串、空白、NUL、不成對的代理字元', () => {
    for (const v of [undefined, null, 1, {}, '', ' \n\t', 'a\u0000b', 'a\ud800b']) {
      expect(checkNoteBody(v).ok, JSON.stringify(v)).toBe(false);
    }
  });
  it('以字元計：20,000 可、20,001 不可；emoji 算一字', () => {
    expect(checkNoteBody('😀'.repeat(20000)).ok).toBe(true);
    const r = checkNoteBody('字'.repeat(20001));
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toBe('筆記內容不能超過 20,000 字（目前 20,001 字）。');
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
