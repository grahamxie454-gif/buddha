import { describe, expect, it } from 'vitest';
import { buildPlan } from '../../src/importer/plan.js';
import { pageLineInputs, pageLinesOf } from '../../src/importer/pageLinePlan.js';
import { evaluateAccuracy, evaluateRangeProxy } from '../../src/importer/pageLines.js';
import { readScripture } from '../../src/importer/reader.js';
import { REAL_DATA_DIR } from '../helpers/importer.js';

/** 頁行估算（ADR 0045）在真實資料 data/lamrim 上的覆蓋率與準確度。 */
describe('真實資料的頁行估算', () => {
  it('每一句都有頁行；行標記與講記的「廣論段落」相符，估算器仍夠準（門檻低於實測，防止退步）', async () => {
    const read = await readScripture(REAL_DATA_DIR, 'lamrim');
    const plan = buildPlan(read.data!);
    const inputs = pageLineInputs(
      read.data!,
      plan.segments.map((s) => s.segId),
    );
    expect(inputs.segs.length).toBe(426);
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
    // 講記定點幾乎都找得到（找不到的是文字對不上）；附錄（略論止觀章，ADR 0071）
    // 的法尊略譯文字與手抄稿引文用字略有出入，少數定點找不到，所以門檻放到 0.95
    expect(res.stats.anchorsLocated / res.stats.anchorsTotal).toBeGreaterThanOrEqual(0.95);
    // ADR 0064：頁行取自福智版 PDF 的行標記，幾乎所有句子都是精確的；
    // 只有原書沒排出行的頁（P.1、6、222、243）上的句子退回估算
    // 附錄（ADR 0071）的法尊略譯沒有頁碼與行標記，頁行全是由手抄稿推算，不計入
    let fulu = 0;
    for (const [segId, locs] of res.bySeg) if (segId.startsWith('F')) fulu += locs.length;
    expect(fulu).toBeGreaterThan(200);
    expect(res.stats.lineMarked).toBeGreaterThan(res.stats.sentences - fulu - 120);
    expect(res.stats.exact).toBeGreaterThan(res.stats.sentences - fulu - 120);
    // 與講記手抄稿的「廣論段落」頁行對照（手抄稿本身偶有一兩行誤差）
    const both = res.stats.anchorAgree + res.stats.anchorDisagree;
    expect(both).toBeGreaterThan(250);
    expect(res.stats.anchorAgree / both).toBeGreaterThanOrEqual(0.88);
    // 退回估算的句子，標為估算（approx）
    for (const locs of res.bySeg.values()) {
      for (const l of locs) {
        if (l && !l.approx) expect(l.byRange).toBe(false);
      }
    }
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
