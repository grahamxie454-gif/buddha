import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REAL_DATA_DIR } from '../helpers/importer.js';

/** 原文涵蓋卷一 P.1 至卷二十四 P.560（ADR 0064），並與福智版目錄的科判頁碼相符。 */
interface KNode {
  id: string;
  title: string;
  segment?: boolean;
  outOfScope?: boolean;
  startPage?: number;
  children?: KNode[];
}
const kepan = JSON.parse(readFileSync(join(REAL_DATA_DIR, 'lamrim', 'kepan.json'), 'utf8')) as {
  sections: { key: string; tree: KNode[] }[];
};
const flat: KNode[] = [];
const walk = (ns: KNode[]) => {
  for (const n of ns) {
    flat.push(n);
    walk(n.children ?? []);
  }
};
for (const s of kepan.sections) walk(s.tree);
const allSegs = flat.filter((n) => n.segment);
// 附錄（P.561–585，ADR 0071）另測；這裡是廣論本文
const segs = allSegs.filter((n) => !n.id.startsWith('F'));
const fulu = allSegs.filter((n) => n.id.startsWith('F'));
const seg = (id: string) =>
  JSON.parse(readFileSync(join(REAL_DATA_DIR, 'lamrim', 'segments', `${id}.json`), 'utf8')) as {
    startPage: number | null;
    endPage: number;
    yuanwen: { html: string };
  };

describe('原文涵蓋 P.1–560', () => {
  it('沒有 outOfScope 節點；段依序銜接，頁碼從 1 到 560 沒有空缺', () => {
    expect(flat.filter((n) => n.outOfScope)).toEqual([]);
    expect(segs.length).toBe(411);
    let prevEnd = 0;
    for (const s of segs) {
      const f = seg(s.id);
      const sp = f.startPage ?? 1; // 卷首的第一段（書名頁）沒有標頁碼
      expect(sp, s.id).toBeGreaterThanOrEqual(prevEnd); // 上一段的末頁可與本段首頁相同
      expect(sp, s.id).toBeLessThanOrEqual(prevEnd + 1);
      expect(f.endPage, s.id).toBeGreaterThanOrEqual(sp);
      prevEnd = f.endPage;
    }
    expect(seg(segs[0]!.id).startPage ?? 1).toBe(1);
    expect(prevEnd).toBe(560);
  });

  it('毗缽舍那之後的科判起頁與福智版目錄相同', () => {
    const want: Record<string, number> = {
      'Z6.2.1.3.2.1.2.2': 452, // 明所破義遮破太狹
      'Z6.2.1.3.2.1.3.1': 457, // 自派辨識所破
      'Z6.2.1.3.2.1.3.3': 466,
      'Z6.2.1.3.2.2.1.1.1': 470, // 破所破時應成自續以誰而破
      'Z6.2.1.3.2.2.1.1.2.1': 474,
      'Z6.2.1.3.2.2.1.2.1.1.1': 485,
      'Z6.2.1.3.2.2.1.2.1.1.2.1': 486,
      'Z6.2.1.3.2.2.1.2.1.1.2.2': 489,
      'Z6.2.1.3.2.2.1.2.1.2': 492,
      'Z6.2.1.3.2.2.1.2.2': 495,
      'Z6.2.1.3.2.3.1.1.1.1': 501, // 依其作用於相續中生見之法
      'Z6.2.1.3.2.3.1.1.1.2': 504,
      'Z6.2.1.3.2.3.1.1.1.3': 505,
      'Z6.2.1.3.2.3.1.1.1.4': 506,
      'Z6.2.1.3.2.3.1.1.2.1.1': 507,
      'Z6.2.1.3.2.3.1.1.2.1.2': 511,
      'Z6.2.1.3.2.3.1.1.2.1.3': 513,
      'Z6.2.1.3.2.3.1.1.2.1.4': 514,
      'Z6.2.1.3.2.3.1.1.2.2': 519,
      'Z6.2.1.3.2.3.1.2': 520,
      'Z6.2.1.3.2.3.2': 522,
      'Z6.2.1.3.2.3.3': 528,
      'Z6.2.2': 531,
      'Z6.2.3.1.1': 534,
      'Z6.2.3.2.1': 541,
      'Z6.2.3.2.2': 544,
      'Z6.2.3.2.3': 548,
      'Z6.2.4': 550,
      'Z6.3': 553,
    };
    for (const [id, page] of Object.entries(want)) {
      expect(seg(id).startPage, id).toBe(page);
    }
  });

  it('原文每段都有福智版行標記，標記的頁行依序遞增', () => {
    let last = 0;
    let missing = 0;
    for (const s of segs) {
      const marks = [
        ...seg(s.id).yuanwen.html.matchAll(/class="lm" data-p="(\d+)" data-l="(\d+)"/g),
      ];
      if (marks.length === 0) missing++;
      for (const m of marks) {
        const abs = Number(m[1]) * 100 + Number(m[2]);
        expect(abs, s.id).toBeGreaterThan(last);
        last = abs;
      }
    }
    expect(missing).toBeLessThanOrEqual(8); // 只有一行以內的極短段可以沒有行起點
  });
});

describe('附錄：略論止觀章 P.561–585（ADR 0071）', () => {
  it('15 段，頁碼從 561 接續到 585，段與段銜接', () => {
    expect(fulu.length).toBe(15);
    let prevEnd = 560;
    for (const s of fulu) {
      const f = seg(s.id);
      expect(f.startPage, s.id).toBeGreaterThanOrEqual(prevEnd);
      expect(f.startPage, s.id).toBeLessThanOrEqual(prevEnd + 1);
      expect(f.endPage, s.id).toBeGreaterThanOrEqual(f.startPage as number);
      prevEnd = f.endPage;
    }
    expect(seg(fulu[0]!.id).startPage).toBe(561);
    expect(prevEnd).toBe(585);
  });

  it('143A 以後的講記歸進附錄各段（143A–152A 共 19 卷都找得到）', () => {
    const titles = new Set<string>();
    for (const s of fulu) {
      const f = JSON.parse(
        readFileSync(join(REAL_DATA_DIR, 'lamrim', 'segments', `${s.id}.json`), 'utf8'),
      ) as { jiangji?: { title: string }[] };
      for (const it of f.jiangji ?? []) titles.add(it.title);
    }
    for (const t of ['143A', '143B', '144A', '145B', '148B', '150B', '151B', '152A']) {
      expect(titles.has(t), t).toBe(true);
    }
  });
});
