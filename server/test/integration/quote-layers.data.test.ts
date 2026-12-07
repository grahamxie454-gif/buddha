import { describe, expect, it } from 'vitest';
import { buildUnits } from '../../public/js/lectureUnits.js';
import { buildPlan } from '../../src/importer/plan.js';
import { readScripture } from '../../src/importer/reader.js';
import { REAL_DATA_DIR } from '../helpers/importer.js';

/** 廣海明月、止觀初探、鳳山寺版逐句對應（ADR 0055、0067）：真實資料 data/lamrim 的對應涵蓋率與標記。 */
describe('真實資料：原文逐句 → 廣海明月／止觀初探／鳳山寺版', () => {
  it('對應涵蓋率、原文標記與各講時間區塊', async () => {
    const read = await readScripture(REAL_DATA_DIR, 'lamrim');
    expect(read.errors).toEqual([]);
    const plan = buildPlan(read.data!);

    // 涵蓋率（含引文之後的講解約略對應）：兩層都 ≥ 90%，楷體引文直接對到的比例 ≥ 70%
    for (const code of ['ghmy', 'zhenru', 'fengshan'] as const) {
      const st = plan.quoteLayers[code]!;
      expect(st.segments, code).toBeGreaterThan(0);
      expect(st.matched / st.total, `${code} 對到`).toBeGreaterThanOrEqual(0.9);
      expect(st.exact / st.total, `${code} 引文直接對到`).toBeGreaterThanOrEqual(0.7);
    }
    expect(plan.quoteLayers.ghmy!.segments).toBe(17);
    expect(plan.quoteLayers.zhenru!.segments).toBe(50);
    expect(plan.quoteLayers.fengshan!.segments).toBe(175);

    // 標記只加在原文句子的 .sn 上；有 data-g 才有廣海明月、data-z 才有止觀初探
    const byLayer = new Map<string, Map<string, (typeof plan.content)[number]>>();
    for (const c of plan.content) {
      if (!byLayer.has(c.layerCode)) byLayer.set(c.layerCode, new Map());
      byLayer.get(c.layerCode)!.set(`${c.segId}#${c.ord}`, c);
    }
    const yuanwen = [...byLayer.get('yuanwen')!.values()];
    const withG = yuanwen.filter((c) => c.html.includes(' data-g="'));
    const withZ = yuanwen.filter((c) => c.html.includes(' data-z="'));
    const withF = yuanwen.filter((c) => c.html.includes(' data-f="'));
    expect(withF.length).toBeGreaterThanOrEqual(150); // 175 段有鳳山寺版，少數段的引文對不到原文
    expect(withG.length).toBe(17);
    expect(withZ.length).toBeGreaterThanOrEqual(45); // 50 段有止觀初探，少數段的引文對不到原文
    // 日常講記與廣海明月的標記互不影響
    expect(yuanwen.filter((c) => c.html.includes(' data-j="')).length).toBeGreaterThan(200);

    // 每個 data-g／data-z 都指到存在的講次與有文字的區塊，且該區塊落在某個單位裡（前端據此標亮）
    for (const [attr, code] of [
      ['g', 'ghmy'],
      ['z', 'zhenru'],
      ['f', 'fengshan'],
    ] as const) {
      const segs = yuanwen.filter((c) => c.html.includes(` data-${attr}="`));
      for (const y of segs) {
        const items = [...byLayer.get(code)!.values()].filter((c) => c.segId === y.segId);
        const tracks = items
          .sort((a, b) => a.ord - b.ord)
          .map((c) => ({
            ord: c.ord,
            title: c.title,
            blocks: (c.meta as { blocks?: (number | null)[][] }).blocks ?? [],
          }));
        expect(tracks.length, `${y.segId} ${code} 有講次`).toBeGreaterThan(0);
        const { byBlock } = buildUnits(tracks, { perTrack: true });
        for (const m of y.html.matchAll(new RegExp(` data-${attr}="(\\d+)\\.(\\d+)"`, 'g'))) {
          const key = `${m[1]}.${m[2]}`;
          expect(byBlock.has(key), `${y.segId} ${code} ${key}`).toBe(true);
        }
      }
    }
  });

  it('止觀初探與廣海明月的每一講都有時間區塊（meta.blocks），日常講記的不變', async () => {
    const read = await readScripture(REAL_DATA_DIR, 'lamrim');
    const plan = buildPlan(read.data!);
    for (const code of ['ghmy', 'zhenru', 'fengshan', 'jiangji']) {
      const rows = plan.content.filter((c) => c.layerCode === code);
      expect(rows.length, code).toBeGreaterThan(0);
      const withBlocks = rows.filter((c) => Array.isArray((c.meta as { blocks?: unknown }).blocks));
      expect(withBlocks.length / rows.length, code).toBeGreaterThan(0.95);
    }
  });
});
