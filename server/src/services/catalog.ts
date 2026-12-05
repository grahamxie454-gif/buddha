/**
 * 經典目錄（記憶體快取）：篇章、科判樹、段與其順序。
 * 純函式 buildCatalog() 不碰資料庫，方便單元測試；loadCatalog() 由 Catalog 類別在第一次請求時載入並快取。
 * 匯入新書後須重啟 app 才會重新載入（架構 §9.4）。
 */

export interface ScriptureInfo {
  id: number;
  code: string;
  title: string;
  shortTitle: string | null;
  isPublic: boolean;
}

export interface SectionRowData {
  id: number;
  key: string;
  title: string;
  sortOrder: number;
  meta: Record<string, unknown>;
}

export interface NodeRowData {
  id: number;
  nodeId: string;
  parentId: number | null;
  sectionId: number;
  level: number;
  title: string;
  sortOrder: number;
  startPage: number | null;
  isSegment: boolean;
  outOfScope: boolean;
}

export interface SegmentRowData {
  id: number;
  segId: string;
  sectionId: number;
  nodeId: number;
  title: string;
  startPage: number | null;
  endPage: number | null;
  seq: number;
}

export interface PresenceRowData {
  segmentId: number;
  layerCode: string;
  count: number;
}

export interface CatalogRows {
  scripture: ScriptureInfo;
  sections: SectionRowData[];
  nodes: NodeRowData[];
  segments: SegmentRowData[];
  presence: PresenceRowData[];
}

export interface TreeNode {
  nodeId: string;
  title: string;
  level: number;
  startPage: number | null;
  isSegment: boolean;
  outOfScope: boolean;
  sectionKey: string;
  parent: TreeNode | null;
  children: TreeNode[];
  segment: SegmentInfo | null;
}

export interface SectionInfo {
  key: string;
  title: string;
  roots: TreeNode[];
  segments: SegmentInfo[];
  nodeCount: number;
  /** 該篇章各層在介面上的專用名稱，如 yuanwen → 原文（校訂本） */
  layerLabels: Record<string, string>;
  /** 頁碼範圍（取段的起訖頁；全無頁碼時為 null） */
  pageRange: [number, number] | null;
}

export interface SegmentInfo {
  /** 資料庫 id（segments.id） */
  id: number;
  segId: string;
  title: string;
  startPage: number | null;
  endPage: number | null;
  seq: number;
  section: SectionInfo;
  node: TreeNode;
}

export interface ScriptureCatalog {
  scripture: ScriptureInfo;
  sections: SectionInfo[];
  /** 依閱讀順序（seq）；不含 outOfScope */
  segments: SegmentInfo[];
  segBySegId: Map<string, SegmentInfo>;
  nodeByNodeId: Map<string, TreeNode>;
  nodeCount: number;
  /** segmentId → 層代號 → 筆數 */
  presence: Map<number, Map<string, number>>;
}

function layerLabelsOf(meta: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  const layers = meta.layers;
  if (Array.isArray(layers)) {
    for (const l of layers) {
      if (l && typeof l === 'object' && 'code' in l && 'label' in l) {
        const { code, label } = l as { code: unknown; label: unknown };
        if (typeof code === 'string' && typeof label === 'string') out[code] = label;
      }
    }
  }
  return out;
}

export function buildCatalog(rows: CatalogRows): ScriptureCatalog {
  const sections: SectionInfo[] = [...rows.sections]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((s) => ({
      key: s.key,
      title: s.title,
      roots: [],
      segments: [],
      nodeCount: 0,
      layerLabels: layerLabelsOf(s.meta),
      pageRange: null,
    }));
  const sectionByKey = new Map(sections.map((s) => [s.key, s]));
  const sectionById = new Map(rows.sections.map((s) => [s.id, sectionByKey.get(s.key)!]));

  const byDbId = new Map<number, TreeNode>();
  const nodeByNodeId = new Map<string, TreeNode>();
  const ordered = [...rows.nodes].sort((a, b) => a.sortOrder - b.sortOrder);
  for (const n of ordered) {
    const section = sectionById.get(n.sectionId);
    if (!section) continue;
    const node: TreeNode = {
      nodeId: n.nodeId,
      title: n.title,
      level: n.level,
      startPage: n.startPage,
      isSegment: n.isSegment,
      outOfScope: n.outOfScope,
      sectionKey: section.key,
      parent: null,
      children: [],
      segment: null,
    };
    byDbId.set(n.id, node);
    nodeByNodeId.set(n.nodeId, node);
    section.nodeCount++;
    const parent = n.parentId === null ? undefined : byDbId.get(n.parentId);
    if (parent) {
      node.parent = parent;
      parent.children.push(node);
    } else {
      section.roots.push(node);
    }
  }

  const segments: SegmentInfo[] = [];
  for (const s of [...rows.segments].sort((a, b) => a.seq - b.seq)) {
    const section = sectionById.get(s.sectionId);
    const node = byDbId.get(s.nodeId);
    if (!section || !node) continue;
    const info: SegmentInfo = {
      id: s.id,
      segId: s.segId,
      title: s.title,
      startPage: s.startPage,
      endPage: s.endPage,
      seq: s.seq,
      section,
      node,
    };
    node.segment = info;
    section.segments.push(info);
    segments.push(info);
  }
  for (const section of sections) {
    const pages = section.segments.flatMap((s) =>
      [s.startPage, s.endPage].filter((p): p is number => p !== null),
    );
    section.pageRange = pages.length ? [Math.min(...pages), Math.max(...pages)] : null;
  }

  const presence = new Map<number, Map<string, number>>();
  for (const p of rows.presence) {
    let m = presence.get(p.segmentId);
    if (!m) presence.set(p.segmentId, (m = new Map()));
    m.set(p.layerCode, p.count);
  }

  return {
    scripture: rows.scripture,
    sections,
    segments,
    segBySegId: new Map(segments.map((s) => [s.segId, s])),
    nodeByNodeId,
    nodeCount: rows.nodes.length,
    presence,
  };
}

/** 上一段／下一段：依 seq，跨篇章；outOfScope 本來就不在 segments 內。 */
export function neighbors(
  catalog: ScriptureCatalog,
  seg: SegmentInfo,
): { prev: SegmentInfo | null; next: SegmentInfo | null } {
  const i = catalog.segments.indexOf(seg);
  return {
    prev: i > 0 ? catalog.segments[i - 1]! : null,
    next: i >= 0 && i < catalog.segments.length - 1 ? catalog.segments[i + 1]! : null,
  };
}

/** 從最上層到（不含）本節點的祖先科判節點。 */
export function ancestorsOf(node: TreeNode): TreeNode[] {
  const out: TreeNode[] = [];
  for (let p = node.parent; p; p = p.parent) out.unshift(p);
  return out;
}

export function hasLayerContent(
  catalog: ScriptureCatalog,
  seg: SegmentInfo,
  layerCode: string,
): boolean {
  return (catalog.presence.get(seg.id)?.get(layerCode) ?? 0) > 0;
}
