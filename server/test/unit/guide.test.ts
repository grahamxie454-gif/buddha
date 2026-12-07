import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAP_MAX_DEPTH, NODE_TAGS } from '../../src/content/lamrimGuide.js';
import {
  buildCatalog,
  type CatalogRows,
  type NodeRowData,
  type SegmentRowData,
} from '../../src/services/catalog.js';
import { kepanTree } from '../../src/views/components/kepanTree.js';
import { guidePage, markNodes } from '../../src/views/guide.js';
import { REAL_DATA_DIR } from '../helpers/importer.js';

interface KNode {
  id: string;
  title: string;
  segment?: boolean;
  startPage?: number;
  children?: KNode[];
}
const kepan = JSON.parse(readFileSync(join(REAL_DATA_DIR, 'lamrim', 'kepan.json'), 'utf8')) as {
  sections: { key: string; title: string; tree: KNode[] }[];
};

/** 把真實的 kepan.json 轉成目錄快取需要的資料列（不碰資料庫）。 */
function realRows(): CatalogRows {
  const nodes: NodeRowData[] = [];
  const segments: SegmentRowData[] = [];
  let id = 0;
  let seq = 0;
  kepan.sections.forEach((s, si) => {
    const walk = (n: KNode, parentId: number | null, level: number) => {
      const myId = ++id;
      nodes.push({
        id: myId,
        nodeId: n.id,
        parentId,
        sectionId: si + 1,
        level,
        title: n.title,
        sortOrder: myId,
        startPage: n.startPage ?? null,
        isSegment: !!n.segment,
        outOfScope: false,
      });
      if (n.segment) {
        segments.push({
          id: myId,
          segId: n.id,
          sectionId: si + 1,
          nodeId: myId,
          title: n.title,
          startPage: n.startPage ?? null,
          endPage: n.startPage ?? null,
          seq: ++seq,
        });
      }
      for (const c of n.children ?? []) walk(c, myId, level + 1);
    };
    for (const n of s.tree) walk(n, null, 1);
  });
  return {
    scripture: {
      id: 1,
      code: 'lamrim',
      title: '菩提道次第廣論',
      shortTitle: '廣論',
      isPublic: true,
    },
    sections: kepan.sections.map((s, i) => ({
      id: i + 1,
      key: s.key,
      title: s.title,
      sortOrder: i + 1,
      meta: {},
    })),
    nodes,
    segments,
    presence: [],
  };
}

describe('導讀頁標籤表（ADR 0066）', () => {
  it('科判前三層的每個節點都有標籤條目（null 代表刻意不標），表裡沒有多餘的編號', () => {
    const top: string[] = [];
    const walk = (n: KNode, depth: number) => {
      if (depth > MAP_MAX_DEPTH) return;
      top.push(n.id);
      for (const c of n.children ?? []) walk(c, depth + 1);
    };
    for (const s of kepan.sections) for (const n of s.tree) walk(n, 1);
    expect(top.filter((id) => !(id in NODE_TAGS))).toEqual([]);
    expect(Object.keys(NODE_TAGS).filter((id) => !top.includes(id))).toEqual([]);
  });
});

describe('guidePage', () => {
  const catalog = buildCatalog(realRows());
  const page = guidePage({ catalog, viewer: null, weekly: null });

  it('六個篇章色塊、修心量連結、全書規模', () => {
    for (const key of ['daoqian', 'xiashi', 'zhongshi', 'shangshi', 'zhiguan', 'fulu']) {
      expect(page).toContain(`gblk gblk-${key}`);
    }
    expect(page).toMatch(new RegExp(`${catalog.segments.length}\\s+段`));
    expect(page).toContain('href="/lamrim/X2/"');
    expect(page).toContain('href="/lamrim/M2/"');
    expect(page).toContain('href="/lamrim/S2.3/"');
  });

  it('節點連到該科底下的第一段；沒有段的上層節點連到最前面的子段', () => {
    // 科判 1（造者殊勝）本身不是段，第一段是 1.1
    expect(page).toContain('<a href="/lamrim/1.1/">為顯其法根源淨故開示造者殊勝</a>');
    expect(page).toContain('<a href="/lamrim/X2/">發此之量</a>');
  });

  it('第三層以下不再畫箭頭（leaf），且標籤正確', () => {
    expect(page).toContain('<span class="gtag liang">修心量</span>');
    expect(page).toContain('<span class="gtag xiu">修法</span>');
    expect(page).not.toMatch(/class="nid">[^<]*\.[^<]*\.[^<]*\.[^<]*</); // 第四層不出現在總覽圖
  });

  it('沒有本週研討時，第二顆按鈕回到科判目錄', () => {
    expect(page).toContain('從第一段開始');
    expect(page).toContain('回到科判目錄');
  });

  it('頁面註明這是導讀整理', () => {
    expect(page).toContain('導讀整理');
  });
});

describe('目錄抽屜預設展開到第三層', () => {
  const catalog = buildCatalog(realRows());
  const drawer = kepanTree({ catalog, mode: 'drawer', lectureLayers: new Set() }, 3).value;
  const home = kepanTree({ catalog, mode: 'home', lectureLayers: new Set() }, 3).value;

  it('第二層節點（如 1.2）預設展開，第三層節點（如 1.2.2）不展開', () => {
    expect(drawer).toMatch(/data-node="1\.2" open/);
    expect(drawer).not.toMatch(/data-node="1\.2\.2" open/);
  });
  it('經典首頁維持只展開最上層', () => {
    expect(home).toMatch(/data-node="1" open/);
    expect(home).not.toMatch(/data-node="1\.2" open/);
  });
});

describe('markNodes：地圖上的位置記號', () => {
  const catalog = buildCatalog(realRows());

  it('第五層的段，記號標在畫得出來的第三層祖先，並展開它的祖先', () => {
    const { marks, open } = markNodes(
      catalog,
      [{ className: '甲班', segIds: ['4.2.1.1.1', '4.2.1.1.2.1'] }],
      null,
    );
    expect([...marks.keys()]).toEqual(['4.2.1']); // 兩段合併成同一個節點、同一個記號
    expect(marks.get('4.2.1')).toEqual([{ kind: 'week', text: '本週研討' }]);
    expect([...open].sort()).toEqual(['4', '4.2']);
  });

  it('只有第一層就畫出來的段，標在自己身上（沒有祖先要展開）', () => {
    const { marks, open } = markNodes(catalog, [], '0');
    expect(marks.get('0')).toEqual([{ kind: 'read', text: '上次讀到' }]);
    expect(open.size).toBe(0);
  });

  it('屬於多個班時各自標示班名；同一節點可同時有本週與上次讀到', () => {
    const { marks } = markNodes(
      catalog,
      [
        { className: '甲班', segIds: ['2.1'] },
        { className: '乙班', segIds: ['2.1', 'X2'] },
      ],
      '2.1',
    );
    expect(marks.get('2.1')).toEqual([
      { kind: 'week', text: '本週研討・甲班' },
      { kind: 'week', text: '本週研討・乙班' },
      { kind: 'read', text: '上次讀到' },
    ]);
    expect(marks.get('X2')).toEqual([{ kind: 'week', text: '本週研討・乙班' }]);
  });

  it('目錄裡找不到的段略過，不丟錯', () => {
    const { marks, open } = markNodes(catalog, [{ className: '甲', segIds: ['nope'] }], 'nope');
    expect(marks.size).toBe(0);
    expect(open.size).toBe(0);
  });

  it('渲染：有記號的節點帶徽章與 open，圖例只列出現的記號', () => {
    const page = guidePage({
      catalog,
      viewer: null,
      weekly: null,
      weeks: [{ className: '甲班', segIds: ['4.2.1.1.1'] }],
      resumeSegId: null,
    });
    expect(page).toContain('<span class="gbadge gbadge-week">本週研討</span>');
    expect(page).not.toContain('gbadge-read');
    expect(page).toMatch(/<details open>\s*<summary>[^]*?4\.2<\/span>/);
  });
});
