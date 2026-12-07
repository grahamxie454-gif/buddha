import { createHash } from 'node:crypto';
import {
  alignLecture,
  KAI_MIN_FRAGMENT,
  parseKaiLecture,
  parseLecture,
  tagLectureRefs,
  type LectureParse,
  type LectureRef,
  type RefAttr,
} from './alignLecture.js';
import { alignSentences } from './alignSentences.js';
import { pageLineInputs, pageLinesOf } from './pageLinePlan.js';
import type { PageLineStats } from './pageLines.js';
import { plainText, sanitizeHtml } from './sanitize.js';
import type { ContentItemData, KepanNodeData, ScriptureData } from './types.js';

/** 把來源資料攤平成「資料庫應有的樣子」。純函式，不碰資料庫。 */

export interface PlannedSection {
  key: string;
  title: string;
  sortOrder: number;
  meta: Record<string, unknown>;
}

export interface PlannedNode {
  nodeId: string;
  parentNodeId: string | null;
  sectionKey: string;
  level: number;
  title: string;
  sortOrder: number;
  startPage: number | null;
  isSegment: boolean;
  outOfScope: boolean;
  meta: Record<string, unknown>;
}

export interface PlannedSegment {
  segId: string;
  sectionKey: string;
  title: string;
  startPage: number | null;
  endPage: number | null;
  seq: number;
}

export interface PlannedLayer {
  code: string;
  kind: string;
  label: string;
  sortOrder: number;
  isPublicDefault: boolean;
  sourceTitle: string | null;
  workIds: string[];
  noticeUrl: string;
  noticeText: string;
}

export interface PlannedContent {
  segId: string;
  layerCode: string;
  ord: number;
  title: string | null;
  rangeText: string | null;
  audioUrl: string | null;
  html: string;
  plainText: string;
  source: Record<string, unknown>;
  meta: Record<string, unknown>;
  contentHash: string;
}

/** 原文的一句與它的書本頁行（ADR 0045）；供本週研討範圍的驗證與顯示。 */
export interface PlannedSentence {
  segId: string;
  /** 句序號（與原文 HTML 的 data-n 相同，1 起算） */
  n: number;
  page: number;
  line: number;
  approx: boolean;
  /** 頁碼只由段起訖頁內插（止觀）：約略位置，可能差數行 */
  byRange: boolean;
  /** 句首約 40 字（後台顯示「解析到哪一句」） */
  excerpt: string;
}

export interface Plan {
  scripture: {
    code: string;
    title: string;
    shortTitle: string | null;
    isPublic: boolean;
    sortOrder: number;
  };
  sections: PlannedSection[];
  nodes: PlannedNode[];
  segments: PlannedSegment[];
  layers: PlannedLayer[];
  content: PlannedContent[];
  /** 逐句對應（原文→四家合註）的統計：有合註的段、句子總數、對到的句數 */
  sync: { segments: number; total: number; matched: number };
  /** 逐句對應（原文→日常老和尚講記時間點，ADR 0046）：有講記的段、句數、對到的句數、其中引文直接對到的句數 */
  lecture: { segments: number; total: number; matched: number; exact: number };
  /** 廣海明月（g）、止觀初探（z）逐句對應（ADR 0055），依層代號 */
  quoteLayers: Record<string, { segments: number; total: number; matched: number; exact: number }>;
  /** 原文每句的頁行 */
  sentences: PlannedSentence[];
  pageLines: PageLineStats;
}

/** 鍵排序後的 JSON，讓雜湊不受鍵順序影響。 */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

export function contentHash(c: {
  html: string;
  audioUrl: string | null;
  rangeText: string | null;
  title: string | null;
  source: Record<string, unknown>;
  meta: Record<string, unknown>;
}): string {
  return createHash('sha256')
    .update(stableStringify([c.html, c.audioUrl, c.rangeText, c.title, c.source, c.meta]))
    .digest('hex');
}

/** 講記一講的時間區塊 [起秒, 終秒|null, 有無文字(1/0), 引文：0 無、1 引文加其他文字、2 純引文]，供播放列使用（ADR 0046）。沒有時間點標記者不加。 */
function withBlocks(
  it: ContentItemData,
  parse: (html: string, durationSec: number | null) => LectureParse = parseLecture,
): Record<string, unknown> {
  const parsed = parse(it.html, typeof it.meta.duration === 'number' ? it.meta.duration : null);
  if (parsed.markers === 0) return it.meta;
  return {
    ...it.meta,
    blocks: parsed.blocks.map((b) => [
      b.start,
      b.end,
      b.hasText ? 1 : 0,
      b.pureQuote ? 2 : b.hasQuote ? 1 : 0,
    ]),
  };
}

export function buildPlan(data: ScriptureData): Plan {
  const { config } = data;

  const sections: PlannedSection[] = data.sections.map((s, i) => {
    const cfg = config.sections.find((x) => x.key === s.key);
    return {
      key: s.key,
      title: s.title,
      sortOrder: i + 1,
      meta: {
        textBase: s.textBase,
        layers: cfg
          ? cfg.layers.map((l) => (l.label ? { code: l.code, label: l.label } : { code: l.code }))
          : [],
      },
    };
  });

  const nodes: PlannedNode[] = [];
  const segments: PlannedSegment[] = [];
  const files = new Map(data.segments.map((f) => [f.fileId, f]));
  const walk = (list: KepanNodeData[], parent: string | null, sectionKey: string) => {
    for (const n of list) {
      nodes.push({
        nodeId: n.id,
        parentNodeId: parent,
        sectionKey,
        level: n.level,
        title: n.title,
        sortOrder: nodes.length + 1,
        startPage: n.startPage,
        isSegment: n.segment,
        outOfScope: n.outOfScope,
        meta: n.meta,
      });
      if (n.segment && !n.outOfScope) {
        const f = files.get(n.id);
        if (f) {
          segments.push({
            segId: n.id,
            sectionKey,
            title: f.title,
            startPage: f.startPage,
            endPage: f.endPage,
            seq: segments.length + 1,
          });
        }
      }
      walk(n.children, n.id, sectionKey);
    }
  };
  for (const s of data.sections) walk(s.tree, null, s.key);

  const layers: PlannedLayer[] = config.layers.map((l) => ({
    code: l.code,
    kind: l.kind,
    label: l.label,
    sortOrder: l.order,
    isPublicDefault: l.publicDefault,
    sourceTitle: l.sourceTitle,
    workIds: l.workIds,
    noticeUrl: (l.notice ?? config.notice).url,
    noticeText: (l.notice ?? config.notice).text,
  }));

  const content: PlannedContent[] = [];
  const sync = { segments: 0, total: 0, matched: 0 };
  const lecture = { segments: 0, total: 0, matched: 0, exact: 0 };
  // 廣海明月、止觀初探、鳳山寺版手抄稿：講稿用楷體引原文，據此逐句對應（ADR 0055、0067）
  const quoteAttr: Record<string, RefAttr> = { ghmy: 'g', zhenru: 'z', fengshan: 'f' };
  const quoteLayerCfgs = config.layers.filter(
    (l) => l.kind === 'lecture' && quoteAttr[l.code] !== undefined,
  );
  const quoteLayers: Plan['quoteLayers'] = {};
  const lectureLayer = config.layers.find((l) => l.kind === 'lecture' && l.code === 'jiangji');
  // 頁行（ADR 0045）：全經典的原文依閱讀順序串起來估算，再把頁行標進每一句
  const pl = pageLineInputs(
    data,
    segments.map((s) => s.segId),
  );
  const located = pageLinesOf(pl);
  const sentences: PlannedSentence[] = [];
  const yuanwenLayer = config.layers.find((l) => l.kind === 'yuanwen');
  const hezhuLayer = config.layers.find((l) => l.kind === 'hezhu');
  for (const seg of segments) {
    const f = files.get(seg.segId)!;
    // 逐句對應：原文每句包 .sent、合註加 .hz-anchor（只加標記，不改文字）
    const yItem = yuanwenLayer ? f.content.get(yuanwenLayer.jsonKey)?.[0] : undefined;
    const hItem = hezhuLayer ? f.content.get(hezhuLayer.jsonKey)?.[0] : undefined;
    const yClean = pl.yuanwenHtml.get(seg.segId);
    const locs = located.bySeg.get(seg.segId);
    const aligned =
      yItem && yClean !== undefined
        ? alignSentences(yClean, hItem ? sanitizeHtml(hItem.html) : null, locs)
        : null;
    if (aligned && hItem) {
      sync.segments++;
      sync.total += aligned.total;
      sync.matched += aligned.matched;
    }
    // 原文→講記音檔時間點（ADR 0046）：講記引文比對到原文句子，在原文加 data-j
    let yuanwenHtml = aligned?.yuanwen;
    const lecItems = lectureLayer ? (f.content.get(lectureLayer.jsonKey) ?? []) : [];
    if (aligned && yuanwenHtml !== undefined && lecItems.length > 0) {
      const refs: (LectureRef | null)[] = alignLecture(
        pl.texts.get(seg.segId) ?? [],
        lecItems.map((it, ord) => ({
          ord,
          html: it.html,
          durationSec: typeof it.meta.duration === 'number' ? it.meta.duration : null,
        })),
      );
      yuanwenHtml = tagLectureRefs(yuanwenHtml, refs);
      lecture.segments++;
      lecture.total += refs.length;
      for (const r of refs) {
        if (!r) continue;
        lecture.matched++;
        if (!r.approx) lecture.exact++;
      }
    }
    if (aligned && yuanwenHtml !== undefined) {
      for (const ql of quoteLayerCfgs) {
        const items = f.content.get(ql.jsonKey) ?? [];
        if (items.length === 0) continue;
        const refs = alignLecture(
          pl.texts.get(seg.segId) ?? [],
          items.map((it, ord) => ({
            ord,
            html: it.html,
            durationSec: typeof it.meta.duration === 'number' ? it.meta.duration : null,
          })),
          { parse: parseKaiLecture, minFragment: KAI_MIN_FRAGMENT },
        );
        yuanwenHtml = tagLectureRefs(yuanwenHtml, refs, quoteAttr[ql.code]);
        const st = (quoteLayers[ql.code] ??= { segments: 0, total: 0, matched: 0, exact: 0 });
        st.segments++;
        st.total += refs.length;
        for (const r of refs) {
          if (!r) continue;
          st.matched++;
          if (!r.approx) st.exact++;
        }
      }
    }
    if (locs) {
      const texts = pl.texts.get(seg.segId) ?? [];
      locs.forEach((l, i) => {
        if (!l) return;
        sentences.push({
          segId: seg.segId,
          n: i + 1,
          page: l.page,
          line: l.line,
          approx: l.approx,
          byRange: l.byRange,
          excerpt: [...(texts[i] ?? '')].slice(0, 40).join(''),
        });
      });
    }
    for (const layer of config.layers) {
      const items = f.content.get(layer.jsonKey);
      if (!items) continue;
      items.forEach((it, ord) => {
        const html =
          aligned && layer === yuanwenLayer && ord === 0
            ? (yuanwenHtml ?? aligned.yuanwen)
            : aligned && layer === hezhuLayer && ord === 0
              ? aligned.hezhu
              : sanitizeHtml(it.html);
        const row = {
          segId: seg.segId,
          layerCode: layer.code,
          ord: layer.shape === 'single' ? 0 : ord,
          title: it.title,
          rangeText: it.range,
          audioUrl: it.audio,
          html,
          plainText: plainText(html),
          source: it.source,
          meta:
            layer === lectureLayer
              ? withBlocks(it)
              : quoteLayerCfgs.includes(layer)
                ? withBlocks(it, parseKaiLecture)
                : it.meta,
        };
        content.push({ ...row, contentHash: contentHash(row) });
      });
    }
  }

  return {
    scripture: {
      code: config.code,
      title: config.title,
      shortTitle: config.shortTitle,
      isPublic: config.public,
      sortOrder: config.sortOrder,
    },
    sections,
    nodes,
    segments,
    layers,
    content,
    sync,
    lecture,
    quoteLayers,
    sentences,
    pageLines: located.stats,
  };
}
