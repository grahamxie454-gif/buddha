import type { ScriptureCatalog, SectionInfo, TreeNode } from '../../services/catalog.js';
import { html, type Raw } from '../html.js';

export interface TreeOptions {
  catalog: ScriptureCatalog;
  /** home＝經典首頁（根節點展開）；drawer＝段落頁抽屜（展開到目前段） */
  mode: 'home' | 'drawer';
  current?: TreeNode;
  /** 此人看得到、且該段有內容的講記類層（代號）。有任一則顯示「有講記」。 */
  lectureLayers: ReadonlySet<string>;
  /** 節點標記，如本週研討（M6）：科判編號 → 文字 */
  badges?: ReadonlyMap<string, string>;
}

const idPrefix = (mode: TreeOptions['mode']) => (mode === 'home' ? 'n-' : 'dn-');

function onPath(node: TreeNode, current: TreeNode | undefined): boolean {
  for (let p = current?.parent ?? null; p; p = p.parent) if (p === node) return true;
  return false;
}

/** 抽屜預設展開到第三層（只開第一、二層的節點）；經典首頁維持只展開最上層。 */
const DRAWER_OPEN_DEPTH = 2;
function depthOf(node: TreeNode): number {
  let d = 1;
  for (let p = node.parent; p; p = p.parent) d++;
  return d;
}
function defaultOpen(node: TreeNode, o: TreeOptions): boolean {
  return o.mode === 'drawer' && depthOf(node) <= DRAWER_OPEN_DEPTH;
}

function label(node: TreeNode, extra: Raw | string = ''): Raw {
  return html`<span class="kp-id">${node.nodeId}</span
    ><span class="kp-title">${node.title}</span>${extra}`;
}

function segmentLink(node: TreeNode, o: TreeOptions): Raw {
  const seg = node.segment!;
  const hasLecture = [...o.lectureLayers].some(
    (code) => (o.catalog.presence.get(seg.id)?.get(code) ?? 0) > 0,
  );
  const badge = o.badges?.get(node.nodeId);
  const isCurrent = o.current === node;
  return html`<a
    class="kp-seg${isCurrent ? ' is-current' : ''}"
    href="/${o.catalog.scripture.code}/${seg.segId}/"
    ${isCurrent ? html`aria-current="page"` : ''}
    >${label(
      node,
      html`${
        node.startPage !== null ? html`<span class="kp-pg">P.${node.startPage}</span>` : ''
      }${hasLecture ? html`<span class="kp-tag">有講記</span>` : ''}${
        badge ? html`<span class="kp-tag kp-tag-week">${badge}</span>` : ''
      }`,
    )}</a
  >`;
}

function renderNode(node: TreeNode, o: TreeOptions): Raw {
  const id = `${idPrefix(o.mode)}${node.nodeId}`;
  if (node.outOfScope) {
    const note = html`<span class="kp-note">月光藏尚未出版</span>`;
    if (node.children.length === 0) {
      return html`<li class="kp-node kp-out" id="${id}">
        <span class="kp-label">${label(node, note)}</span>
      </li>`;
    }
    return html`<li class="kp-node kp-out" id="${id}">
      <details class="kp-group" data-node="${node.nodeId}">
        <summary class="kp-label">${label(node, note)}</summary>
        <ul class="kp-list">
          ${node.children.map((c) => renderNode(c, o))}
        </ul>
      </details>
    </li>`;
  }
  if (node.isSegment && node.segment) {
    return html`<li class="kp-node" id="${id}">${segmentLink(node, o)}</li>`;
  }
  if (node.children.length === 0) {
    return html`<li class="kp-node" id="${id}"><span class="kp-label">${label(node)}</span></li>`;
  }
  const open = node.parent === null || onPath(node, o.current) || defaultOpen(node, o);
  return html`<li class="kp-node" id="${id}">
    <details class="kp-group" data-node="${node.nodeId}" ${open ? html`open` : ''}>
      <summary class="kp-label">${label(node)}</summary>
      <ul class="kp-list">
        ${node.children.map((c) => renderNode(c, o))}
      </ul>
    </details>
  </li>`;
}

export function treeSection(section: SectionInfo, o: TreeOptions, headingLevel: 2 | 3): Raw {
  const hid = `${idPrefix(o.mode)}sec-${section.key}`;
  const heading =
    headingLevel === 2
      ? html`<h2 class="kp-heading" id="${hid}">${section.title}</h2>`
      : html`<h3 class="kp-heading" id="${hid}">${section.title}</h3>`;
  const listId = `${idPrefix(o.mode)}tree-${section.key}`;
  return html`<section
    class="kp-section"
    aria-labelledby="${hid}"
    id="${o.mode === 'home' ? `sec-${section.key}` : `dsec-${section.key}`}"
  >
    ${heading}
    <div class="kp-tools js-only">
      <button type="button" class="btn btn-small" data-kp-expand="${listId}">全部展開</button>
      <button type="button" class="btn btn-small" data-kp-collapse="${listId}">全部收合</button>
    </div>
    <ul class="kp-list kp-root" id="${listId}">
      ${section.roots.map((n) => renderNode(n, o))}
    </ul>
  </section>`;
}

/** 科判樹（經典首頁與段落頁抽屜共用，ADR 0016）。 */
export function kepanTree(o: TreeOptions, headingLevel: 2 | 3): Raw {
  return html`${o.catalog.sections.map((s) => treeSection(s, o, headingLevel))}`;
}
