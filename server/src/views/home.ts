import type { ScriptureCard } from '../db/queries/books.js';
import type { Viewer } from '../services/access.js';
import type { PortalData } from '../services/portal.js';
import { pageLabel } from '../services/format.js';
import { html, type Raw } from './html.js';
import { renderPage, SITE_NAME } from './layout.js';

function intro(c: ScriptureCard): string {
  const parts = c.sectionTitles.length ? c.sectionTitles.join('、') : '';
  return `${parts ? `${parts}，` : ''}共 ${c.segmentCount} 段；逐段對讀原文、合註與講記。`;
}

function scriptureCard(c: ScriptureCard): Raw {
  return html`<li class="card">
    <h3><a href="/${c.code}/">${c.title}</a></h3>
    <p>${intro(c)}</p>
    <p class="resume" data-resume-for="${c.code}" hidden>繼續閱讀：<a href="/${c.code}/"></a></p>
  </li>`;
}

function scriptureList(heading: string, id: string, cards: ScriptureCard[]): Raw {
  return html`<section aria-labelledby="${id}">
    <h2 id="${id}">${heading}</h2>
    <ul class="card-list">
      ${cards.map(scriptureCard)}
    </ul>
  </section>`;
}

function memberSections(p: PortalData): Raw {
  if (p.classes.length === 0) {
    return html`<p class="notice-box">尚未加入班級，請聯絡班長。</p>`;
  }
  const cur = p.currentClass!;
  return html`<section aria-labelledby="h-class">
      <h2 id="h-class">我的班級</h2>
      ${
        p.classes.length > 1
          ? html`<form method="get" action="/" class="class-switch">
              <label for="cls">切換班級</label>
              <select id="cls" name="cls">
                ${p.classes.map(
                  (c) =>
                    html`<option value="${c.id}" ${c.id === cur.id ? html`selected` : ''}>
                      ${c.name}
                    </option>`,
                )}
              </select>
              <button class="btn btn-small" type="submit">切換</button>
            </form>`
          : html`<p class="class-name">${cur.name}</p>`
      }
    </section>
    <section aria-labelledby="h-week">
      <h2 id="h-week">本週研討</h2>
      ${
        p.weekly.length === 0
          ? html`<p class="empty">班長尚未設定本週研討段</p>`
          : html`<ul class="card-list">
              ${p.weekly.map(
                (w) =>
                  html`<li class="card">
                    <h3>
                      <a href="/${w.scriptureCode}/${w.segId}/">${w.segTitle}</a>
                    </h3>
                    <p>
                      ${w.scriptureTitle}${w.startPage !== null ? `・${pageLabel(w.startPage, null)}` : ''}
                    </p>
                  </li>`,
              )}
            </ul>`
      }
    </section>
    ${
      p.classScriptures.length > 0
        ? scriptureList('班級研讀的經典', 'h-class-books', p.classScriptures)
        : ''
    }`;
}

/** 福智研討班入口（ADR 0036）。訪客：公開經典；登入者：班級、本週研討段、班級經典與公開經典。 */
export function homePage(portal: PortalData, viewer: Viewer | null): string {
  const body = html`<div class="portal">
    <h1>${SITE_NAME}</h1>
    <p class="lead">逐段對讀廣論原文、合註與講記，歡迎自學與研討。</p>
    ${viewer ? memberSections(portal) : ''}
    ${scriptureList('公開經典', 'h-public', portal.publicScriptures)}
  </div>`;
  return renderPage({
    title: SITE_NAME,
    description: '福智研討班自學用網站：逐段對讀廣論原文、合註與講記',
    viewer,
    path: '/',
    scripts: ['portal.js'],
    styles: ['reader.css'],
    body,
  });
}
