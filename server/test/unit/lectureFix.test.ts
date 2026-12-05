import { describe, expect, it } from 'vitest';
import { applyLectureOverrides } from '../../src/services/lectureFix.js';

const y =
  '<p><span class="sn" data-n="1" data-j="0.1" data-ja="0" data-p="1" data-l="1" data-a="0">甲</span>' +
  '<span class="sn" data-n="2" data-p="1" data-l="2" data-a="1">乙</span>' +
  '<span class="sn" data-n="2">乙二</span>' +
  '<span class="sn" data-n="3" data-j="0.2" data-ja="1" data-p="1" data-l="3" data-a="1">丙</span></p>';

describe('applyLectureOverrides', () => {
  it('改寫既有的 data-j、補上沒有的，data-ja 設為 2；沒被修正的句子與文字不動', () => {
    const out = applyLectureOverrides(y, [
      { n: 1, ord: 1, block: 4 },
      { n: 2, ord: 0, block: 3 },
    ]);
    expect(out).toContain('<span class="sn" data-n="1" data-j="1.4" data-ja="2" data-p="1"');
    // 同一句的每個片段都改寫
    expect(out.match(/data-n="2" data-j="0.3" data-ja="2"/g)).toHaveLength(2);
    expect(out).toContain('data-n="3" data-j="0.2" data-ja="1"');
    expect(out.replace(/<[^>]*>/g, '')).toBe('甲乙乙二丙');
  });

  it('沒有修正時原樣回傳', () => {
    expect(applyLectureOverrides(y, [])).toBe(y);
  });

  it('data-j 前面還有 data-g／data-z（ADR 0055）時，舊的 data-j 也要換掉，不會出現兩組', () => {
    const h =
      '<span class="sn" data-n="5" data-g="3.2" data-ga="0" data-j="0.1" data-ja="0" data-p="1">字</span>' +
      '<span class="sn" data-n="6" data-z="1.1" data-za="1" data-p="1">字</span>';
    const out = applyLectureOverrides(h, [
      { n: 5, ord: 1, block: 4 },
      { n: 6, ord: 2, block: 3 },
    ]);
    expect(out).toContain(
      'data-n="5" data-j="1.4" data-ja="2" data-g="3.2" data-ga="0" data-p="1"',
    );
    expect(out).toContain('data-n="6" data-j="2.3" data-ja="2" data-z="1.1" data-za="1"');
    expect(out.match(/data-j=/g)).toHaveLength(2);
    expect(out.match(/data-ja=/g)).toHaveLength(2);
  });
});
