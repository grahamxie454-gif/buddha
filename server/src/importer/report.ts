import type { Plan } from './plan.js';
import type { PageLineStats } from './pageLines.js';
import { TABLES, type TableName, type TableStats } from './upsert.js';
import type { OutlineTransferStats } from './outlineTransfers.js';

export interface LayerCoverage {
  code: string;
  label: string;
  /** 有此層內容的段數 */
  segments: number;
  /** 內容列數 */
  rows: number;
}

export interface ImportReport {
  code: string;
  dryRun: boolean;
  tables: Record<TableName, TableStats>;
  coverage: LayerCoverage[];
  /** 逐句對應（原文→四家合註）統計 */
  sync?: { segments: number; total: number; matched: number };
  lecture?: { segments: number; total: number; matched: number; exact: number };
  /** 廣海明月（ghmy）、止觀初探（zhenru）、鳳山寺版手抄稿（fengshan）：楷體引文逐句對應（ADR 0055、0067） */
  quoteLayers?: Record<string, { segments: number; total: number; matched: number; exact: number }>;
  /** 原文每句頁行（ADR 0045）統計 */
  pageLines?: PageLineStats;
  warnings: string[];
  outlineTransfers?: OutlineTransferStats;
}

export function layerCoverage(plan: Plan): LayerCoverage[] {
  return plan.layers.map((l) => {
    const rows = plan.content.filter((c) => c.layerCode === l.code);
    return {
      code: l.code,
      label: l.label,
      segments: new Set(rows.map((r) => r.segId)).size,
      rows: rows.length,
    };
  });
}

export function totals(report: ImportReport): TableStats {
  const t: TableStats = { added: 0, updated: 0, unchanged: 0, deleted: 0 };
  for (const name of TABLES) {
    for (const k of Object.keys(t) as (keyof TableStats)[]) t[k] += report.tables[name][k];
  }
  return t;
}

const NAMES: Record<TableName, string> = {
  scriptures: '經典',
  sections: '篇章',
  kepan_nodes: '科判節點',
  segments: '段',
  layers: '層',
  segment_layer_content: '內容',
  segment_sentences: '句子頁行',
};

/** 試跑與正式匯入使用相同格式；只有標題行不同。 */
export function formatReport(r: ImportReport): string {
  const lines: string[] = [];
  lines.push(r.dryRun ? `【試跑，資料庫未變動】匯入報告：${r.code}` : `匯入報告：${r.code}`);
  lines.push('');
  if (r.outlineTransfers && Object.values(r.outlineTransfers).some((n) => n > 0))
    lines.push(
      `科判移轉：人工修正 ${r.outlineTransfers.corrections} 筆、回報 ${r.outlineTransfers.reports} 筆、保留講記 ${r.outlineTransfers.lectures} 筆`,
    );
  for (const t of TABLES) {
    const s = r.tables[t];
    lines.push(
      `${NAMES[t]}（${t}）：新增 ${s.added}、更新 ${s.updated}、未變 ${s.unchanged}、刪除 ${s.deleted}`,
    );
  }
  const tot = totals(r);
  lines.push(
    `合計：新增 ${tot.added}、更新 ${tot.updated}、未變 ${tot.unchanged}、刪除 ${tot.deleted}`,
  );
  lines.push('');
  lines.push('各層有內容的段數（供抽查）：');
  for (const c of r.coverage)
    lines.push(`  ${c.code}（${c.label}）：${c.segments} 段、${c.rows} 筆`);
  if (r.sync && r.sync.total > 0) {
    const pct = ((r.sync.matched / r.sync.total) * 100).toFixed(1);
    lines.push('');
    lines.push(
      `逐句對應（原文→四家合註）：${r.sync.segments} 段、${r.sync.total} 句，對到 ${r.sync.matched} 句（${pct}%）`,
    );
  }
  if (r.lecture && r.lecture.total > 0) {
    const l = r.lecture;
    const pct = ((l.matched / l.total) * 100).toFixed(1);
    lines.push('');
    lines.push(
      `逐句對應（原文→講記時間點）：${l.segments} 段、${l.total} 句，對到 ${l.matched} 句（${pct}%），其中引文直接對到 ${l.exact} 句`,
    );
  }
  for (const [code, l] of Object.entries(r.quoteLayers ?? {})) {
    if (l.total === 0) continue;
    const pct = ((l.matched / l.total) * 100).toFixed(1);
    const name =
      code === 'ghmy'
        ? '廣海明月'
        : code === 'zhenru'
          ? '止觀初探'
          : code === 'fengshan'
            ? '鳳山寺版手抄稿'
            : code;
    lines.push('');
    lines.push(
      `逐句對應（原文→${name}）：${l.segments} 段、${l.total} 句，對到 ${l.matched} 句（${pct}%），其中楷體引文直接對到 ${l.exact} 句`,
    );
  }
  if (r.pageLines && r.pageLines.sentences > 0) {
    const p = r.pageLines;
    lines.push('');
    lines.push(
      `頁行：${p.sentences} 句，有頁行 ${p.located} 句（頁碼取自文中標記 ${p.byMarker}、取自段起訖頁內插 ${p.byRange}），` +
        `其中依福智版 PDF 行標記 ${p.lineMarked} 句、依講記定點精確 ${p.exact - p.lineMarked} 句；講記定點 ${p.anchorsLocated}／${p.anchorsTotal} 則找到對應位置`,
    );
  }
  if (r.warnings.length > 0) {
    lines.push('');
    lines.push(`警告（${r.warnings.length}）：`);
    for (const w of r.warnings) lines.push(`  - ${w}`);
  }
  return lines.join('\n');
}

export function formatErrors(errors: string[]): string {
  return [
    `驗證失敗，共 ${errors.length} 個錯誤，資料庫未變動：`,
    ...errors.map((e) => `  - ${e}`),
  ].join('\n');
}
