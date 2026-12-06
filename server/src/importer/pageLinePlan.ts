import { layoutSentences } from './alignSentences.js';
import {
  parseRangeAnchor,
  type AnchorInput,
  type PageLineResult,
  type SegInput,
  computePageLines,
} from './pageLines.js';
import { sanitizeHtml } from './sanitize.js';
import type { ScriptureData } from './types.js';

/**
 * 匯入計畫與資料測試共用：從來源資料整理出頁行估算的輸入（原文各段，依閱讀順序）與所有講記定點。
 * `segIds` 是閱讀順序（plan 的 segments）。
 */
export interface PageLineInputs {
  segs: SegInput[];
  anchors: AnchorInput[];
  /** 每段每句的文字（句序號＝索引＋1） */
  texts: Map<string, string[]>;
  /** 淨化後（尚未標記）的原文 HTML */
  yuanwenHtml: Map<string, string>;
}

export function pageLineInputs(data: ScriptureData, segIds: string[]): PageLineInputs {
  const yuanwen = data.config.layers.find((l) => l.kind === 'yuanwen');
  const files = new Map(data.segments.map((f) => [f.fileId, f]));
  const out: PageLineInputs = { segs: [], anchors: [], texts: new Map(), yuanwenHtml: new Map() };
  if (!yuanwen) return out;
  const seen = new Set<string>();
  for (const id of segIds) {
    const f = files.get(id);
    const item = f?.content.get(yuanwen.jsonKey)?.[0];
    if (!f || !item) continue;
    const html = sanitizeHtml(item.html);
    const lay = layoutSentences(html);
    out.segs.push({
      segId: id,
      startPage: f.startPage,
      endPage: f.endPage,
      units: lay.units,
      sentStarts: lay.sentStarts,
      lineMarks: lay.lineMarks,
    });
    out.texts.set(id, lay.texts);
    out.yuanwenHtml.set(id, html);
    // 各層（講記為主）的 range 欄位帶「廣論段落」頁行；同一組定點只算一次
    for (const items of f.content.values()) {
      for (const it of items) {
        const a = parseRangeAnchor(it.range);
        if (!a) continue;
        const key = JSON.stringify([a.start, a.end, a.startPhrase, a.endPhrase]);
        if (seen.has(key)) continue;
        seen.add(key);
        out.anchors.push({ segId: id, anchor: a });
      }
    }
  }
  return out;
}

export function pageLinesOf(inputs: PageLineInputs): PageLineResult {
  return computePageLines(inputs.segs, inputs.anchors);
}
