import { describe, expect, it } from 'vitest';
import {
  ancestorsOf,
  buildCatalog,
  hasLayerContent,
  neighbors,
  type CatalogRows,
} from '../../src/services/catalog.js';

/** 兩篇章的小樹：A（0, 1 > 1.1 / 1.2 / 1.3(未出版)）、B（Z1 > Z1.1）。 */
const rows: CatalogRows = {
  scripture: { id: 1, code: 'x', title: '測試經', shortTitle: null, isPublic: true },
  sections: [
    {
      id: 10,
      key: 'b',
      title: '乙篇',
      sortOrder: 2,
      meta: { layers: [{ code: 'yuanwen', label: '原文（校訂本）' }] },
    },
    { id: 11, key: 'a', title: '甲篇', sortOrder: 1, meta: {} },
  ],
  nodes: [
    {
      id: 1,
      nodeId: '0',
      parentId: null,
      sectionId: 11,
      level: 1,
      title: '開頭',
      sortOrder: 1,
      startPage: 1,
      isSegment: true,
      outOfScope: false,
    },
    {
      id: 2,
      nodeId: '1',
      parentId: null,
      sectionId: 11,
      level: 1,
      title: '一',
      sortOrder: 2,
      startPage: 3,
      isSegment: false,
      outOfScope: false,
    },
    {
      id: 3,
      nodeId: '1.1',
      parentId: 2,
      sectionId: 11,
      level: 2,
      title: '一之一',
      sortOrder: 3,
      startPage: 3,
      isSegment: true,
      outOfScope: false,
    },
    {
      id: 4,
      nodeId: '1.2',
      parentId: 2,
      sectionId: 11,
      level: 2,
      title: '未出版',
      sortOrder: 4,
      startPage: 9,
      isSegment: false,
      outOfScope: true,
    },
    {
      id: 5,
      nodeId: '1.3',
      parentId: 2,
      sectionId: 11,
      level: 2,
      title: '一之三',
      sortOrder: 5,
      startPage: 10,
      isSegment: true,
      outOfScope: false,
    },
    {
      id: 6,
      nodeId: 'Z1',
      parentId: null,
      sectionId: 10,
      level: 1,
      title: '止',
      sortOrder: 6,
      startPage: 20,
      isSegment: false,
      outOfScope: false,
    },
    {
      id: 7,
      nodeId: 'Z1.1',
      parentId: 6,
      sectionId: 10,
      level: 2,
      title: '止之一',
      sortOrder: 7,
      startPage: 20,
      isSegment: true,
      outOfScope: false,
    },
  ],
  segments: [
    {
      id: 100,
      segId: '0',
      sectionId: 11,
      nodeId: 1,
      title: '開頭',
      startPage: null,
      endPage: null,
      seq: 1,
    },
    {
      id: 101,
      segId: '1.1',
      sectionId: 11,
      nodeId: 3,
      title: '一之一',
      startPage: 3,
      endPage: 8,
      seq: 2,
    },
    {
      id: 102,
      segId: '1.3',
      sectionId: 11,
      nodeId: 5,
      title: '一之三',
      startPage: 10,
      endPage: 12,
      seq: 3,
    },
    {
      id: 103,
      segId: 'Z1.1',
      sectionId: 10,
      nodeId: 7,
      title: '止之一',
      startPage: 20,
      endPage: 22,
      seq: 4,
    },
  ],
  presence: [{ segmentId: 101, layerCode: 'hezhu', count: 1 }],
};

describe('buildCatalog', () => {
  const c = buildCatalog(rows);

  it('篇章依 sort_order，樹依先序重建，節點數正確', () => {
    expect(c.sections.map((s) => s.key)).toEqual(['a', 'b']);
    expect(c.nodeCount).toBe(7);
    expect(c.sections[0]!.roots.map((n) => n.nodeId)).toEqual(['0', '1']);
    expect(c.nodeByNodeId.get('1')!.children.map((n) => n.nodeId)).toEqual(['1.1', '1.2', '1.3']);
  });

  it('段依 seq 排列，篇章頁碼範圍與段數', () => {
    expect(c.segments.map((s) => s.segId)).toEqual(['0', '1.1', '1.3', 'Z1.1']);
    expect(c.sections[0]!.segments).toHaveLength(3);
    expect(c.sections[0]!.pageRange).toEqual([3, 12]);
    expect(c.sections[1]!.pageRange).toEqual([20, 22]);
  });

  it('上一段／下一段跨篇章、略過 outOfScope（它本來就不是段）', () => {
    const seg = (id: string) => c.segBySegId.get(id)!;
    expect(neighbors(c, seg('0')).prev).toBeNull();
    expect(neighbors(c, seg('1.1')).next!.segId).toBe('1.3');
    expect(neighbors(c, seg('1.3')).prev!.segId).toBe('1.1');
    expect(neighbors(c, seg('1.3')).next!.segId).toBe('Z1.1');
    expect(neighbors(c, seg('Z1.1')).prev!.segId).toBe('1.3');
    expect(neighbors(c, seg('Z1.1')).next).toBeNull();
    for (const s of c.segments) {
      const { prev, next } = neighbors(c, s);
      expect(prev?.node.outOfScope ?? false).toBe(false);
      expect(next?.node.outOfScope ?? false).toBe(false);
      if (next) expect(neighbors(c, next).prev).toBe(s);
    }
  });

  it('祖先由上而下，不含本身', () => {
    expect(ancestorsOf(c.nodeByNodeId.get('1.1')!).map((n) => n.nodeId)).toEqual(['1']);
    expect(ancestorsOf(c.nodeByNodeId.get('0')!)).toEqual([]);
  });

  it('篇章專用層名稱與內容有無', () => {
    expect(c.sections[1]!.layerLabels).toEqual({ yuanwen: '原文（校訂本）' });
    expect(hasLayerContent(c, c.segBySegId.get('1.1')!, 'hezhu')).toBe(true);
    expect(hasLayerContent(c, c.segBySegId.get('1.3')!, 'hezhu')).toBe(false);
  });
});
