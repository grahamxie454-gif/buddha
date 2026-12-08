import type { Flash } from '../../auth/flash.js';
import type { Viewer } from '../../services/access.js';
import { placementItemId, type SegmentPlacement } from '../../services/placement.js';
import { html, type Raw } from '../html.js';
import { adminPage, csrfField } from './layout.js';

export interface PlacementPageData {
  viewer: Viewer;
  scripture: { code: string; title: string };
  groups: { sectionTitle: string; segments: { segId: string; title: string }[] }[];
  /** 目前這一段（沒有則只顯示選單） */
  placement: SegmentPlacement | null;
  prev: string | null;
  next: string | null;
  pending: boolean;
  flash?: Flash | null;
}

const href = (code: string, seg: string) =>
  `/admin/placement?scripture=${encodeURIComponent(code)}&seg=${encodeURIComponent(seg)}`;

const edgeIcon = (edge: 'first' | 'last') =>
  html`<svg
    class="placement-sort-icon"
    viewBox="0 0 24 24"
    width="18"
    height="18"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path
      d="${edge === 'first' ? 'M4 4h16M12 20V8m-5 5 5-5 5 5' : 'M4 20h16M12 4v12m-5-5 5 5 5-5'}"
    />
  </svg>`;

export function placementLayer(d: PlacementPageData, l: SegmentPlacement['layers'][number]): Raw {
  const { viewer, scripture: sc, placement: p } = d;
  const hidden = (layer: string, w: string, v: number): Raw =>
    html`<input type="hidden" name="scripture" value="${sc.code}" /><input
        type="hidden"
        name="seg"
        value="${p!.segId}"
      /><input type="hidden" name="layer" value="${layer}" /><input
        type="hidden"
        name="work"
        value="${w}"
      /><input type="hidden" name="volume" value="${String(v)}" />`;
  const op = (
    layer: string,
    w: string,
    v: number,
    name: string,
    label: string | Raw,
    aria: string,
  ) =>
    html`<form method="post" action="/admin/placement/edit" class="inline-form">
      ${csrfField(viewer)} ${hidden(layer, w, v)}
      <input type="hidden" name="op" value="${name}" />
      <button class="btn btn-small" type="submit" aria-label="${aria}" title="${aria}">
        ${label}
      </button>
    </form>`;
  const segOptions = (exclude: string) =>
    d.groups.map(
      (g) =>
        html`<optgroup label="${g.sectionTitle}">
          ${g.segments
            .filter((s) => s.segId !== exclude)
            .map((s) => html`<option value="${s.segId}">${s.segId} ${s.title}</option>`)}
        </optgroup>`,
    );

  return html`<section
    data-placement-layer="${l.code}"
    aria-labelledby="h-lay-${l.code}"
    tabindex="-1"
  >
    <h2 id="h-lay-${l.code}">
      ${l.label}（${l.items.length}）${l.arranged ? html` <span class="tag">已調整</span>` : ''}
    </h2>
    ${
      l.items.length === 0
        ? html`<p class="muted">這一段沒有${l.label}的講次。</p>`
        : html`<ol class="placement-list">
            ${l.items.map(
              (it) =>
                html`<li id="${placementItemId(l.code, it.work, it.volume)}" tabindex="-1">
                  <div class="placement-title">
                    <strong>${it.title}</strong>
                    <span class="muted mono">${it.work}#${it.volume}</span>
                    ${
                      it.elsewhere.length > 0
                        ? html`<span class="muted">也在：${it.elsewhere.join('、')}</span>`
                        : ''
                    }
                  </div>
                  <div class="placement-ops">
                    ${op(l.code, it.work, it.volume, 'up', '↑', `上移：${it.title}`)}
                    ${op(l.code, it.work, it.volume, 'down', '↓', `下移：${it.title}`)}
                    ${op(l.code, it.work, it.volume, 'first', edgeIcon('first'), `移至頂端：${it.title}`)}
                    ${op(l.code, it.work, it.volume, 'last', edgeIcon('last'), `移至底端：${it.title}`)}
                    ${op(l.code, it.work, it.volume, 'remove', '移除', `從這一段移除：${it.title}`)}
                    <form method="post" action="/admin/placement/edit" class="inline-form">
                      ${csrfField(viewer)} ${hidden(l.code, it.work, it.volume)}
                      <input type="hidden" name="op" value="move" />
                      <label class="visually-hidden" for="mv-${l.code}-${it.work}-${it.volume}"
                        >移到哪一段：${it.title}</label
                      >
                      <select id="mv-${l.code}-${it.work}-${it.volume}" name="target" required>
                        <option value="">移到…</option>
                        ${segOptions(p!.segId)}
                      </select>
                      <button class="btn btn-small" type="submit">移動</button>
                    </form>
                  </div>
                </li>`,
            )}
          </ol>`
    }
    ${
      l.candidates.length > 0
        ? html`<form method="post" action="/admin/placement/edit" class="admin-form">
            ${csrfField(viewer)}
            <input type="hidden" name="scripture" value="${sc.code}" />
            <input type="hidden" name="seg" value="${p!.segId}" />
            <input type="hidden" name="layer" value="${l.code}" />
            <input type="hidden" name="op" value="add" />
            <p>
              <label for="add-${l.code}">從其他段加入一講</label>
              <select id="add-${l.code}" name="item" required>
                <option value="">選一講…</option>
                ${l.candidates.map(
                  (c) => html`<option value="${c.work}#${c.volume}">${c.title}</option>`,
                )}
              </select>
              <button class="btn btn-small" type="submit">加入</button>
            </p>
          </form>`
        : ''
    }
    ${
      l.arranged
        ? html`<form method="post" action="/admin/placement/edit" class="inline-form">
            ${csrfField(viewer)}
            <input type="hidden" name="scripture" value="${sc.code}" />
            <input type="hidden" name="seg" value="${p!.segId}" />
            <input type="hidden" name="layer" value="${l.code}" />
            <input type="hidden" name="op" value="reset" />
            <button class="btn btn-small" type="submit">還原為原始歸段</button>
          </form>`
        : ''
    }
  </section>`;
}

export function placementPage(d: PlacementPageData): string {
  const { viewer, scripture: sc, placement: p } = d;
  const picker = html`<form method="get" action="/admin/placement" class="admin-form">
    <input type="hidden" name="scripture" value="${sc.code}" />
    <p>
      <label for="pl-seg">選一段</label>
      <select id="pl-seg" name="seg">
        ${d.groups.map(
          (g) =>
            html`<optgroup label="${g.sectionTitle}">
              ${g.segments.map(
                (s) =>
                  html`<option value="${s.segId}" ${p?.segId === s.segId ? html`selected` : ''}>
                    ${s.segId} ${s.title}
                  </option>`,
              )}
            </optgroup>`,
        )}
      </select>
      <button class="btn btn-small" type="submit">前往</button>
      ${d.prev ? html`<a class="btn btn-small" href="${href(sc.code, d.prev)}">上一段</a>` : ''}
      ${d.next ? html`<a class="btn btn-small" href="${href(sc.code, d.next)}">下一段</a>` : ''}
    </p>
  </form>`;

  const pendingBox = html`<div class="notice placement-apply" id="placement-apply">
    <p data-placement-pending>${d.pending ? '有調整還沒套用。' : '目前沒有待套用的調整。'}</p>
    <p>按「套用調整」後，網站上的講次歸段與逐句對應才會更新（約數秒到十幾秒）。</p>
    <form method="post" action="/admin/placement/apply" class="inline-form">
      ${csrfField(viewer)}
      <input type="hidden" name="scripture" value="${sc.code}" />
      <input type="hidden" name="seg" value="${p?.segId ?? ''}" />
      <button class="btn" type="submit" ${!d.pending ? html`disabled` : ''}>套用調整</button>
    </form>
  </div>`;

  const body = html`<h1>講次歸段</h1>
    <p class="lead">
      ${sc.title}：調整日常講記、廣海明月、止觀初探各講「歸在哪一段」和「段內順序」。
      每一講至少要歸在一段；要換段請用「移到」。調整後按「套用」才會重新計算逐句對應。
    </p>
    ${pendingBox} ${picker}
    ${
      p
        ? html`<h2 class="placement-seg">${p.segId} ${p.title}</h2>
            <div id="placement-layers">${p.layers.map((l) => placementLayer(d, l))}</div>`
        : html`<p class="muted">請先選一段。</p>`
    }`;
  return adminPage({
    viewer,
    title: '講次歸段',
    section: 'placement',
    path: '/admin/placement',
    flash: d.flash,
    scripts: ['placement.js'],
    body,
  });
}
