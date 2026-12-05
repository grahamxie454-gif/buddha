import { describe, expect, it } from 'vitest';
import { alignSentences, splitSentences } from '../../src/importer/alignSentences.js';
import { plainText } from '../../src/importer/sanitize.js';

const sents = (html: string) =>
  [...html.matchAll(/<span class="sent" data-s="(\d+)">([^<]*)<\/span>/g)].map((m) => ({
    n: Number(m[1]),
    t: m[2],
  }));
const anchors = (html: string) =>
  [...html.matchAll(/<span class="hz-anchor" data-s="(\d+)"><\/span>/g)].map((m) => Number(m[1]));
/** 標記 N 之後（到下一個標記之前）的純文字 */
const afterAnchor = (html: string, n: number) => {
  const tag = `<span class="hz-anchor" data-s="${n}"></span>`;
  const rest = html.slice(html.indexOf(tag) + tag.length);
  return plainText(rest.replace(/<span class="hz-anchor"[^>]*><\/span>[\s\S]*$/, ''));
};

describe('splitSentences（切句規則）', () => {
  it('以「。」切句；緊接的「」」留在該句', () => {
    const r = splitSentences('如讚云‧「甲乙丙。」謂於丁戊。己庚辛。');
    expect(r.map((s) => s.text)).toEqual(['如讚云‧「甲乙丙。」', '謂於丁戊。', '己庚辛。']);
  });
  it('「」內的「。」不切開引文：引文結尾的「。」」才算句尾', () => {
    const r = splitSentences('「東方勝境。其間大城。其宮廣博。」其國王善勝。妃名吉祥。');
    expect(r.map((s) => s.text)).toEqual([
      '「東方勝境。其間大城。其宮廣博。」',
      '其國王善勝。',
      '妃名吉祥。',
    ]);
  });
  it('引號跨段時仍成對計算；段落邊界一律換句', () => {
    const r = splitSentences('<p>如云：「甲乙丙。丁戊己。</p><p>庚辛壬。」謂癸子。</p>');
    expect(r.map((s) => s.text)).toEqual(['如云：「甲乙丙。丁戊己。', '庚辛壬。」', '謂癸子。']);
  });
  it('引文太長時，引文內的「。」也可以切（每句至少累積一定字數）', () => {
    const line = '一二三四五六七八九十'.repeat(6) + '。'; // 60 字
    const r = splitSentences(`「${line}${line}${line}${line}」`);
    expect(r.length).toBeGreaterThan(1);
    expect(r.map((s) => s.text).join('')).toBe(`「${line}${line}${line}${line}」`);
    expect(r[r.length - 1]!.text.endsWith('。」')).toBe(true);
  });
  it('段落邊界一定換句；沒有「。」的結尾也成一句', () => {
    const r = splitSentences('<p>第一句。第二句未完</p><p>第三句。</p>');
    expect(r.map((s) => s.text)).toEqual(['第一句。', '第二句未完', '第三句。']);
  });
  it('科判標記與頁碼不算句子文字', () => {
    const r = splitSentences(
      '<p><span class="scripture-outline">今初：</span></p><p><span class="pg">〔P.3〕</span>甲乙丙。</p>',
    );
    expect(r.map((s) => s.text)).toEqual(['甲乙丙。']);
  });
});

describe('alignSentences（原文逐句對到四家合註）', () => {
  const Y =
    '<p>如讚云‧「二十一歲中‧善巧六十四‧技術及一切。」謂於二十一歲以內‧學習內外四共明處。</p>';
  const H =
    '<p>如《讚》云：「二十一歲中，善巧<span class="supannotation-miao">共通</span>六十四，技術及一切。」謂於二十一歲以內，學習內外四共明處。</p>';

  it('標點不同、夾註在句中，仍逐句對到', () => {
    const r = alignSentences(Y, H);
    expect(r.total).toBe(2);
    expect(r.matched).toBe(2);
    expect(sents(r.yuanwen).map((s) => s.n)).toEqual([1, 2]);
    expect(anchors(r.hezhu)).toEqual([1, 2]);
    expect(afterAnchor(r.hezhu, 2)).toBe('謂於二十一歲以內，學習內外四共明處。');
  });

  it('不改任何可見文字（去掉標記後與輸入的純文字完全相同）', () => {
    const r = alignSentences(Y, H);
    expect(plainText(r.yuanwen)).toBe(plainText(Y));
    expect(plainText(r.hezhu)).toBe(plainText(H));
  });

  it('冪等：對輸出再做一次，結果不變；對輸入重做也一樣', () => {
    const once = alignSentences(Y, H);
    const twice = alignSentences(once.yuanwen, once.hezhu);
    expect(twice.yuanwen).toBe(once.yuanwen);
    expect(twice.hezhu).toBe(once.hezhu);
  });

  it('註解穿插在句子之間，標記放在引文開頭，註解歸前一句的範圍', () => {
    const y = '<p>甲乙丙丁戊。己庚辛壬癸。子丑寅卯辰。</p>';
    const h =
      '<p><span class="scripture-outline supannotation-miao">第一、先說：</span>甲乙丙丁戊。<span class="supannotation-ba">這裡是很長的註解文字，說明前一句。</span>己庚辛壬癸。<span class="supannotation-yu">另一段註解。</span>子丑寅卯辰。</p>';
    const r = alignSentences(y, h);
    expect(r.matched).toBe(3);
    expect(afterAnchor(r.hezhu, 1)).toBe(
      '第一、先說：甲乙丙丁戊。這裡是很長的註解文字，說明前一句。',
    );
    expect(afterAnchor(r.hezhu, 2)).toBe('己庚辛壬癸。另一段註解。');
    // 第 1 句的標記移到緊貼的科判標籤之前（標籤屬於這一句）
    expect(r.hezhu.indexOf('hz-anchor')).toBeLessThan(r.hezhu.indexOf('第一、先說'));
  });

  it('合註缺了一句：該句沒有包裝也沒有標記，其餘照常', () => {
    const y = '<p>甲乙丙丁戊。己庚辛壬癸。子丑寅卯辰。</p>';
    const h = '<p>甲乙丙丁戊。<span class="supannotation-ba">註</span>子丑寅卯辰。</p>';
    const r = alignSentences(y, h);
    expect(r.matched).toBe(2);
    expect(r.unmatched.map((u) => u.text)).toEqual(['己庚辛壬癸。']);
    expect(sents(r.yuanwen).map((s) => s.n)).toEqual([1, 3]);
    expect(anchors(r.hezhu)).toEqual([1, 3]);
    expect(r.yuanwen).toContain('己庚辛壬癸。');
  });

  it('重複出現的相同詞句：依序對，不會跳到前面或後面的同詞', () => {
    const y = '<p>如是我聞一時佛在。如是我聞一時佛在。如是我聞一時佛在。</p>';
    const h =
      '<p>如是我聞一時佛在。<span class="supannotation-ba">註一</span>如是我聞一時佛在。<span class="supannotation-ba">註二</span>如是我聞一時佛在。<span class="supannotation-ba">註三</span></p>';
    const r = alignSentences(y, h);
    expect(r.matched).toBe(3);
    expect(afterAnchor(r.hezhu, 1)).toBe('如是我聞一時佛在。註一');
    expect(afterAnchor(r.hezhu, 2)).toBe('如是我聞一時佛在。註二');
    expect(afterAnchor(r.hezhu, 3)).toBe('如是我聞一時佛在。註三');
  });

  it('個別字用字不同（異體、音譯）也能對到', () => {
    const y = '<p>如拏錯大譯師所造八十讚云‧「東薩賀勝境。其間有大城。」</p>';
    const h = '<p>如那措大譯師所造《八十讚》云：「東撒賀勝境。其間有大城。」</p>';
    const r = alignSentences(y, h);
    expect(r.matched).toBe(r.total);
  });

  it('句子跨過行內標記（頁碼）時分成幾段包裝，仍是同一句', () => {
    const y = '<p>甲乙丙<span class="pg">〔P.4〕</span>丁戊己。庚辛壬癸子。</p>';
    const h = '<p>甲乙丙丁戊己。庚辛壬癸子。</p>';
    const r = alignSentences(y, h);
    expect(r.matched).toBe(2);
    const first = sents(r.yuanwen).filter((s) => s.n === 1);
    expect(first.map((s) => s.t)).toEqual(['甲乙丙', '丁戊己。']);
    expect(r.yuanwen).toContain('<span class="pg">〔P.4〕</span>');
  });

  it('合註是空的（或沒有原文）時，原文不加任何包裝', () => {
    const r = alignSentences(Y, '<p>完全無關的內容。</p>');
    expect(r.matched).toBe(0);
    expect(r.yuanwen).toBe(Y);
    expect(alignSentences(Y, '').hezhu).toBe('');
  });

  it('HTML 實體不會被切開', () => {
    const y = '<p>甲乙丙&amp;丁戊己庚。辛壬癸子丑。</p>';
    const h = '<p>甲乙丙&amp;丁戊己庚。辛壬癸子丑。</p>';
    const r = alignSentences(y, h);
    expect(r.matched).toBe(2);
    expect(plainText(r.yuanwen)).toBe(plainText(y));
  });
});

describe('頁行標記的 data-a（精確 0／估算 1／只靠內插 2）', () => {
  it('依 SentLoc 的 approx 與 byRange 寫出，且不改任何文字', () => {
    const y = '<p>甲乙丙丁戊己。庚辛壬癸子丑。寅卯辰巳午未。</p>';
    const r = alignSentences(y, null, [
      { page: 5, line: 4, approx: false, byRange: false },
      { page: 5, line: 6, approx: true, byRange: false },
      { page: 6, line: 1, approx: true, byRange: true },
    ]);
    expect(
      [...r.yuanwen.matchAll(/data-n="(\d)" data-p="(\d)" data-l="(\d)" data-a="(\d)"/g)].map((m) =>
        m.slice(1).join(''),
      ),
    ).toEqual(['1540', '2561', '3612']);
    expect(plainText(r.yuanwen)).toBe(plainText(y));
  });
});
