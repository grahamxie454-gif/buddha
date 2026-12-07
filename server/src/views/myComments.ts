import type { OwnCommentRow } from '../db/queries/comments.js';
import type { Viewer } from '../services/access.js';
import type { ScriptureCatalog, SegmentInfo } from '../services/catalog.js';
import { VISIBILITY_LABEL } from '../services/comments.js';
import { commentExcerpt, formatTaipei } from '../services/text.js';
import { html, type Raw } from './html.js';
import { renderPage } from './layout.js';

interface SegGroup {
  seg: SegmentInfo;
  items: OwnCommentRow[];
}
interface ScriptureGroup {
  catalog: ScriptureCatalog;
  segments: SegGroup[];
}

/** 依查詢結果的順序（經典 → 閱讀順序 → 句序 → 寫作時間）分組；讀不到的經典略過。 */
function group(rows: OwnCommentRow[], catalogs: Map<string, ScriptureCatalog>): ScriptureGroup[] {
  const out: ScriptureGroup[] = [];
  const segById = new Map<string, Map<number, SegmentInfo>>();
  for (const r of rows) {
    const catalog = catalogs.get(r.scriptureCode);
    if (!catalog) continue;
    let byId = segById.get(r.scriptureCode);
    if (!byId)
      segById.set(r.scriptureCode, (byId = new Map(catalog.segments.map((s) => [s.id, s]))));
    const seg = byId.get(r.segmentId);
    if (!seg) continue;
    let g = out[out.length - 1];
    if (!g || g.catalog !== catalog) out.push((g = { catalog, segments: [] }));
    let sg = g.segments[g.segments.length - 1];
    if (!sg || sg.seg !== seg) g.segments.push((sg = { seg, items: [] }));
    sg.items.push(r);
  }
  return out;
}

function where(c: OwnCommentRow): string {
  if (c.n === null) return '整段';
  const q = c.excerpt.trim() ? `：「${[...c.excerpt.trim()].slice(0, 20).join('')}…」` : '';
  return `第 ${c.n} 句${q}`;
}

function segmentBlock(code: string, g: SegGroup): Raw {
  const base = `/${code}/${g.seg.segId}/`;
  return html`<section class="my-notes-seg" aria-labelledby="mn-${code}-${g.seg.segId}">
    <h3 id="mn-${code}-${g.seg.segId}">
      <a href="${base}#layer=comments"><span class="kp-id">${g.seg.segId}</span> ${g.seg.title}</a>
    </h3>
    <ul class="my-notes-list">
      ${g.items.map((c) => {
        const href = c.n === null ? `${base}#layer=comments` : `${base}#layer=comments&s=${c.n}`;
        const vis =
          c.visibility === 'class' && c.className ? c.className : VISIBILITY_LABEL[c.visibility];
        return html`<li>
          <span class="my-note-where">${where(c)}</span>
          <span class="tag">${vis}</span>${c.isReply ? html`<span class="tag">回覆</span>` : ''}${
            c.hidden ? html`<span class="tag">已被隱藏</span>` : ''
          }
          <a class="my-note-excerpt" href="${href}">${commentExcerpt(c.body)}</a>
          <time class="note-time" datetime="${c.createdAt.toISOString()}"
            >${formatTaipei(c.createdAt)}</time
          >
        </li>`;
      })}
    </ul>
  </section>`;
}

/** 我的留言列表（只列本人的，含私人；依經典與科判順序，連回各段、各句）。 */
export function myCommentsPage(d: {
  viewer: Viewer;
  rows: OwnCommentRow[];
  catalogs: Map<string, ScriptureCatalog>;
}): string {
  const groups = group(d.rows, d.catalogs);
  const body =
    groups.length === 0
      ? html`<h1>我的留言</h1>
          <p class="empty">還沒有留言</p>
          <p>打開任一段，在右欄的「留言」寫下第一則。<a href="/">回到首頁</a></p>`
      : html`<h1>我的留言</h1>
          <p class="lead">
            包含只有你自己看得到的私人留言（原本的筆記也在這裡，標為「整段」）。點摘要回到該段。
          </p>
          ${groups.map(
            (g) =>
              html`<section aria-labelledby="mn-${g.catalog.scripture.code}">
                <h2 id="mn-${g.catalog.scripture.code}">${g.catalog.scripture.title}</h2>
                ${g.segments.map((s) => segmentBlock(g.catalog.scripture.code, s))}
              </section>`,
          )}`;
  return renderPage({
    title: '我的留言',
    viewer: d.viewer,
    path: '/me/comments',
    styles: ['reader.css'],
    bodyClass: 'page-my-notes',
    body,
  });
}
