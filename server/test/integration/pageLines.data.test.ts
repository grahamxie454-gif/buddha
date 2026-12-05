import { describe, expect, it } from 'vitest';
import { buildPlan } from '../../src/importer/plan.js';
import { pageLineInputs, pageLinesOf } from '../../src/importer/pageLinePlan.js';
import { evaluateAccuracy, evaluateRangeProxy } from '../../src/importer/pageLines.js';
import { readScripture } from '../../src/importer/reader.js';
import { REAL_DATA_DIR } from '../helpers/importer.js';

/** 頁行估算（ADR 0045）在真實資料 data/lamrim 上的覆蓋率與準確度。 */
describe('真實資料的頁行估算', () => {
  it('每一句都有頁行；用講記的「廣論段落」當標準答案，估算夠準（門檻低於實測，防止退步）', async () => {
    const read = await readScripture(REAL_DATA_DIR, 'lamrim');
    const plan = buildPlan(read.data!);
    const inputs = pageLineInputs(
      read.data!,
      plan.segments.map((s) => s.segId),
    );
    expect(inputs.segs.length).toBe(369);
    const res = pageLinesOf(inputs);
    const acc = evaluateAccuracy(inputs.segs, inputs.anchors);
    const proxy = evaluateRangeProxy(inputs.segs, inputs.anchors);
    // 實測值見 docs/adr/0045-page-line.md；這份輸出留在測試記錄方便對照
    console.log(
      JSON.stringify({ stats: res.stats, acc: { ...acc, details: undefined }, proxy }, null, 1),
    );

    // 覆蓋：每一句都有頁行，行在 1–13
    expect(res.stats.located).toBe(res.stats.sentences);
    expect(res.stats.sentences).toBeGreaterThan(6000);
    // 講記定點幾乎都找得到（435 個，找不到的是文字對不上）
    expect(res.stats.anchorsLocated / res.stats.anchorsTotal).toBeGreaterThanOrEqual(0.98);
    expect(res.stats.exact).toBeGreaterThan(250);
    // 只靠內插的句子（止觀）一律另標 byRange（介面顯示「約（可能差數行）」）；有頁碼標記的與精確的都不是
    let rough = 0;
    for (const locs of res.bySeg.values()) {
      for (const l of locs) {
        if (!l) continue;
        if (l.byRange) {
          rough++;
          expect(l.approx).toBe(true);
        }
      }
    }
    expect(rough).toBeGreaterThan(1000);
    expect(rough).toBeLessThanOrEqual(res.stats.byRange);
    // 有頁碼標記的段（約八成句子）：模型本身與留一法都要準
    expect(acc.points).toBeGreaterThan(600);
    expect(acc.model.within1).toBeGreaterThanOrEqual(0.97);
    expect(acc.leaveOneOut.exact).toBeGreaterThanOrEqual(0.85);
    expect(acc.leaveOneOut.within1).toBeGreaterThanOrEqual(0.97);
    // 止觀（頁碼標記與段落頁對不上，改用線性內插）：頁幾乎都對，行只能「約」
    expect(proxy.pageExact).toBeGreaterThanOrEqual(0.8);
    expect(proxy.within3Lines).toBeGreaterThanOrEqual(0.75);
  }, 120_000);
});
