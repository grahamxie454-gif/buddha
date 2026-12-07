import type { Viewer } from '../services/access.js';
import type { ScriptureCatalog, SectionInfo } from '../services/catalog.js';
import { kepanTree } from './components/kepanTree.js';
import {
  rangeLabel,
  rangeWhere,
  startHref,
  weeklyBadges,
  type WeeklyRange,
} from '../services/weekly.js';
import { html, type Raw } from './html.js';
import { renderPage } from './layout.js';
import { GUIDE_SCRIPTURE } from '../content/lamrimGuide.js';

function sectionCard(section: SectionInfo): Raw {
  const pages = section.pageRange
    ? html`<span>P.${section.pageRange[0]}–P.${section.pageRange[1]}</span>`
    : '';
  return html`<li class="section-card">
    <h3>${section.title}</h3>
    <p class="section-meta"><span>${section.segments.length} 段</span>${pages}</p>
    <a class="btn" href="#sec-${section.key}"
      >展開科判<span class="visually-hidden">：${section.title}</span></a
    >
  </li>`;
}

export interface ScripturePageData {
  catalog: ScriptureCatalog;
  viewer: Viewer | null;
  /** 此人看得到、且為講記類的層代號 */
  lectureLayers: ReadonlySet<string>;
  /** 本週研討範圍（ADR 0045）；null＝沒有 */
  weekly?: WeeklyRange | null;
  /** 登入者在伺服器上的繼續閱讀位置（M5）；null＝沒有，交給瀏覽器本機的紀錄 */
  resume?: { segId: string; title: string } | null;
}

/** 經典首頁（ADR 0014）：標題、繼續閱讀橫幅、篇章卡片、科判樹。 */
export function scripturePage(d: ScripturePageData): string {
  const { catalog } = d;
  const code = catalog.scripture.code;
  const badges = weeklyBadges(d.weekly ?? null);
  const tree = kepanTree({ catalog, mode: 'home', lectureLayers: d.lectureLayers, badges }, 3);
  const body = html`<div class="scripture-home" data-scripture="${code}">
    <h1>${catalog.scripture.title}</h1>
    <p class="lead">逐段對讀原文、四家合註與講記。文本取自大慈恩月光藏，見頁尾聲明。</p>
    ${
      code === GUIDE_SCRIPTURE
        ? html`<a class="guide-card" href="/${code}/guide/"
            ><strong>如何學習廣論</strong
            ><span>全書地圖、教理與修法怎麼分、有效率的學法。第一次來，先看這一頁。</span></a
          >`
        : ''
    }
    ${
      d.weekly
        ? html`<p class="weekly-banner">
            本週研討：<a href="${startHref(d.weekly)}">${rangeLabel(d.weekly)}</a>
            ${rangeWhere(d.weekly) ? html`<span class="weekly-where">（${rangeWhere(d.weekly)}）</span>` : ''}
          </p>`
        : ''
    }
    ${
      d.resume
        ? html`<p class="resume" id="resume" data-server="1">
            繼續閱讀上次的段：<a href="/${code}/${d.resume.segId}/" id="resume-link"
              >〈${d.resume.title}〉</a
            >
          </p>`
        : html`<p class="resume" id="resume" hidden>
            繼續閱讀上次的段：<a href="/${code}/" id="resume-link"></a>
          </p>`
    }
    <section aria-labelledby="h-sections">
      <h2 id="h-sections">篇章</h2>
      <ul class="section-cards">
        ${catalog.sections.map(sectionCard)}
      </ul>
    </section>
    <section aria-labelledby="h-tree">
      <h2 id="h-tree">科判目錄</h2>
      <p class="hint">點科判標題前的箭頭展開下一層；有連結的是可閱讀的段；灰色為月光藏尚未出版。</p>
      ${tree}
    </section>
  </div>`;
  return renderPage({
    title: catalog.scripture.title,
    description: `${catalog.scripture.title}：篇章與科判目錄，逐段對讀原文、合註與講記。`,
    viewer: d.viewer,
    path: `/${code}/`,
    styles: code === GUIDE_SCRIPTURE ? ['reader.css', 'guide.css'] : ['reader.css'],
    scripts: ['scripture.js'],
    bodyClass: 'page-scripture',
    body,
  });
}
