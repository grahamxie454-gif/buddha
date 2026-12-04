import { createHash } from 'node:crypto';
import { plainText, sanitizeHtml } from './sanitize.js';
import type { KepanNodeData, ScriptureData } from './types.js';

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
  for (const seg of segments) {
    const f = files.get(seg.segId)!;
    for (const layer of config.layers) {
      const items = f.content.get(layer.jsonKey);
      if (!items) continue;
      items.forEach((it, ord) => {
        const html = sanitizeHtml(it.html);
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
          meta: it.meta,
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
  };
}
