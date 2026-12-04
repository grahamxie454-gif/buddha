import type { MyNoteRow } from '../db/queries/notes.js';
import type { Viewer } from '../services/access.js';
import type { ScriptureCatalog, SegmentInfo } from '../services/catalog.js';
import { excerptOf, formatTaipei } from '../services/notes.js';
import { html, type Raw } from './html.js';
import { renderPage } from './layout.js';

interface SegGroup {
  seg: SegmentInfo;
  notes: MyNoteRow[];
}
interface ScriptureGroup {
  catalog: ScriptureCatalog;
  segments: SegGroup[];
}

/** 依查詢結果的順序（經典 → 閱讀順序 → 寫作時間）分組；讀不到的經典略過。 */
function group(rows: MyNoteRow[], catalogs: Map<string, ScriptureCatalog>): ScriptureGroup[] {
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
    if (!sg || sg.seg !== seg) g.segments.push((sg = { seg, notes: [] }));
    sg.notes.push(r);
  }
  return out;
}

function segmentBlock(code: string, g: SegGroup): Raw {
  const href = `/${code}/${g.seg.segId}/#layer=notes`;
  return html`<section class="my-notes-seg" aria-labelledby="mn-${code}-${g.seg.segId}">
    <h3 id="mn-${code}-${g.seg.segId}">
      <a href="${href}"><span class="kp-id">${g.seg.segId}</span> ${g.seg.title}</a>
    </h3>
    <ul class="my-notes-list">
      ${g.notes.map(
        (n) =>
          html`<li>
            <a class="my-note-excerpt" href="${href}">${excerptOf(n.body)}</a>
            <time class="note-time" datetime="${n.createdAt.toISOString()}"
              >${formatTaipei(n.createdAt)}</time
            >
          </li>`,
      )}
    </ul>
  </section>`;
}

/** 我的筆記列表（只列本人的；依經典與科判順序，連回各段）。 */
export function myNotesPage(d: {
  viewer: Viewer;
  rows: MyNoteRow[];
  catalogs: Map<string, ScriptureCatalog>;
}): string {
  const groups = group(d.rows, d.catalogs);
  const body =
    groups.length === 0
      ? html`<h1>我的筆記</h1>
          <p class="empty">還沒有筆記</p>
          <p>打開任一段，在右欄的「我的筆記」寫下第一則。<a href="/">回到首頁</a></p>`
      : html`<h1>我的筆記</h1>
          <p class="lead">只有你自己看得到。點摘要回到該段繼續閱讀或修改。</p>
          ${groups.map(
            (g) =>
              html`<section aria-labelledby="mn-${g.catalog.scripture.code}">
                <h2 id="mn-${g.catalog.scripture.code}">${g.catalog.scripture.title}</h2>
                ${g.segments.map((s) => segmentBlock(g.catalog.scripture.code, s))}
              </section>`,
          )}`;
  return renderPage({
    title: '我的筆記',
    viewer: d.viewer,
    path: '/me/notes',
    styles: ['reader.css'],
    bodyClass: 'page-my-notes',
    body,
  });
}
