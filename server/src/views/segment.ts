import type { ContentRow, LayerRow, LectureTrack } from '../db/queries/books.js';
import type { Viewer } from '../services/access.js';
import {
  ancestorsOf,
  neighbors,
  type ScriptureCatalog,
  type SegmentInfo,
} from '../services/catalog.js';
import { classifyMedia, descriptionFromHtml, pageLabel, segmentTitle } from '../services/format.js';
import { rangeLabel, weeklyBadges, type WeeklyRange } from '../services/weekly.js';
import { tocDrawer } from './components/drawer.js';
import { kepanTree } from './components/kepanTree.js';
import { emptyPanelBody, layerPanelBody } from './components/layerPanel.js';
import { icon, type IconName } from './components/icons.js';
import { layerNotice, sourceLine } from './components/sourceBlock.js';
import { html, raw, type Raw } from './html.js';
import { renderPage } from './layout.js';

/** 一個右欄分頁。 */
export interface PaneTab {
  code: string;
  label: string;
  /** 有內容的筆數（0＝淡色分頁） */
  count: number;
  /** 面板內容；null 表示延後載入（用 lazySrc 取得） */
  panel: Raw | null;
  lazySrc?: string;
  /** 講記類（分頁上顯示則數） */
  lecture?: boolean;
  /** 「留言」分頁（ADR 0053）：同上，則數由 comments.js 更新 */
  comments?: boolean;
}

export interface SegmentPageData {
  /** 目前班級的本週研討範圍（ADR 0045）；沒有則 null */
  weekly?: WeeklyRange | null;
  /** 可設定本週起訖的班級（班長或站主且有目前班級）；null＝不顯示設定按鈕 */
  weeklyClassId?: number | null;
  catalog: ScriptureCatalog;
  seg: SegmentInfo;
  viewer: Viewer | null;
  baseUrl: string;
  yuanwenLayer: LayerRow;
  yuanwen: ContentRow;
  /** 摘要（meta description）用的原文 HTML：須是未加「本週起」等標示的原文；省略時用 yuanwen.html */
  descriptionHtml?: string;
  /** 右欄各層（已依可見規則過濾與排序） */
  tabs: PaneTab[];
  /** 此人看得到、且為講記類的層代號（科判樹「有講記」標記用） */
  lectureLayers: ReadonlySet<string>;
  /** 右欄末尾：訪客為「登入以留言」連結 */
  paneFooter: Raw;
  /** 預設顯示的分頁（第一個有內容者） */
  defaultTab: string | null;
  /** 逐句對應的層代號（四家合註；此人看不到該層或本段沒有對到的句子時為 null） */
  syncLayer?: string | null;
  /** 點原文一句預設跳到的層（日常講記）；null 表示沒有逐句對應 */
  jumpLayer?: string | null;
  /** 原文逐句對應到講記音檔（日常老和尚講記）：層代號與各講的音檔、時間區塊；沒有對到的句子時省略 */
  lecture?: {
    layer: string;
    tracks: LectureTrack[];
    /** 站主或班長：可進入「修正對應」 */
    canFix: boolean;
    /** 一般登入者：可按「這句對錯了」回報 */
    canReport: boolean;
  } | null;
  /** 原文逐句對應到廣海明月（有音檔：另有一條播放列）與止觀初探（只標亮）；ADR 0055 */
  quoteLayers?: {
    ghmy?: { layer: string; tracks: LectureTrack[] } | null;
    zhenru?: { layer: string; tracks: LectureTrack[] } | null;
  };
  /** 廣海明月、止觀初探的對應修正（站主、班長）與回報（一般登入者）；ADR 0061 */
  quoteFix?: { canFix: boolean; canReport: boolean };
}

export function layerTabId(code: string): string {
  return `tab-${code}`;
}
export function layerPanelId(code: string): string {
  return `panel-${code}`;
}

function crumbs(catalog: ScriptureCatalog, seg: SegmentInfo): Raw {
  const code = catalog.scripture.code;
  return html`<nav class="crumbs" aria-label="麵包屑">
    <ol>
      <li><a href="/${code}/">${catalog.scripture.title}</a></li>
      <li><a href="/${code}/#sec-${seg.section.key}">${seg.section.title}</a></li>
      ${ancestorsOf(seg.node).map(
        (n) =>
          html`<li>
            <a href="/${code}/#n-${n.nodeId}"><span class="kp-id">${n.nodeId}</span> ${n.title}</a>
          </li>`,
      )}
      <li><span aria-current="page">${seg.title}</span></li>
    </ol>
  </nav>`;
}

function stepLink(
  catalog: ScriptureCatalog,
  target: SegmentInfo | null,
  dir: 'prev' | 'next',
): Raw {
  const text = dir === 'prev' ? '上一段' : '下一段';
  const arrow = dir === 'prev' ? '‹' : '›';
  const inner =
    dir === 'prev'
      ? html`<span aria-hidden="true">${arrow}</span> ${text}`
      : html`${text} <span aria-hidden="true">${arrow}</span>`;
  if (!target) {
    return html`<span class="btn nav-btn is-disabled"
      >${inner}<span class="visually-hidden"
        >（已是${dir === 'prev' ? '第一' : '最後'}段）</span
      ></span
    >`;
  }
  return html`<a
    class="btn nav-btn"
    rel="${dir}"
    href="/${catalog.scripture.code}/${target.segId}/"
    aria-label="${text}：${target.title}"
    >${inner}</a
  >`;
}

function tabButton(t: PaneTab, active: boolean): Raw {
  return html`<button
    type="button"
    role="tab"
    class="tab${t.count === 0 && !t.comments ? ' is-empty' : ''}"
    id="${layerTabId(t.code)}"
    aria-controls="${layerPanelId(t.code)}"
    aria-selected="${active ? 'true' : 'false'}"
    tabindex="${active ? '0' : '-1'}"
    data-layer="${t.code}"
  >
    ${t.label}${
      t.comments
        ? html`<span class="tab-count" id="comments-count" ${t.count > 0 ? '' : html`hidden`}
            ><span class="visually-hidden">，共 </span><span class="n">${t.count}</span
            ><span class="visually-hidden">則</span></span
          >`
        : t.lecture && t.count > 0
          ? html`<span class="tab-count"
              ><span class="visually-hidden">，共 </span>${t.count}<span class="visually-hidden"
                >則</span
              ></span
            >`
          : ''
    }
  </button>`;
}

function tabPanel(t: PaneTab, active: boolean): Raw {
  return html`<div
    role="tabpanel"
    class="tabpanel"
    id="${layerPanelId(t.code)}"
    aria-labelledby="${layerTabId(t.code)}"
    data-layer="${t.code}"
    ${t.lazySrc ? html`data-src="${t.lazySrc}"` : ''}
    ${active ? '' : html`hidden`}
  >
    ${
      t.panel ??
      html`<p class="loading" role="status">載入中…</p>
        <p class="js-fallback"><a href="${t.lazySrc ?? '#'}">開啟「${t.label}」全文</a></p>`
    }
  </div>`;
}

/** 原文上方的工具列：顯示頁行開關、點句後的頁行說明（同一列）；班長的設為本週起點／終點是靠右的圖示鈕。 */
function pageLineBar(d: SegmentPageData): Raw {
  const code = d.catalog.scripture.code;
  return html`<div class="pl-bar" id="pl-bar">
    <label class="pl-toggle"><input type="checkbox" id="pl-toggle" /> 顯示頁行</label>
    <p class="pl-live" id="pl-live" role="status" aria-live="polite"></p>
    ${
      d.weeklyClassId
        ? html`<div
            class="pl-leader"
            id="pl-leader"
            data-scripture="${code}"
            data-seg="${d.seg.segId}"
            data-class="${d.weeklyClassId}"
          >
            <button
              type="button"
              class="btn btn-small btn-icon"
              id="wk-set-start"
              data-which="start"
              aria-disabled="true"
              aria-describedby="pl-live"
              aria-label="設為本週起點"
              title="設為本週起點"
            >
              ${icon('start')}
            </button>
            <button
              type="button"
              class="btn btn-small btn-icon"
              id="wk-set-end"
              data-which="end"
              aria-disabled="true"
              aria-describedby="pl-live"
              aria-label="設為本週終點"
              title="設為本週終點"
            >
              ${icon('end')}
            </button>
          </div>`
        : ''
    }
  </div>`;
}

/** 圖示按鈕（名稱用 aria-label 與提示文字）。 */
function iconBtn(id: string, name: IconName, label: string, extra: Raw | '' = ''): Raw {
  return html`<button
    type="button"
    class="btn btn-small btn-icon"
    id="${id}"
    aria-label="${label}"
    title="${label}"
    ${extra}
  >
    ${icon(name)}
  </button>`;
}

/** 底部固定的講記音檔播放列（ADR 0046）：點原文一句後定位到對應時間，按播放才開始，到該段結尾暫停。 */
interface BarOpts {
  /** 元素 id 前綴：主播放列（日常講記）為空字串；廣海明月為 'gm-' */
  prefix: string;
  /** 原文句子上的屬性：j（日常講記）、g（廣海明月） */
  attr: 'j' | 'g';
  /** 顯示名稱 */
  name: string;
  /** 站主、班長的修正與一般登入者的回報（只有日常講記） */
  canFix: boolean;
  canReport: boolean;
}
const MAIN_BAR: Pick<BarOpts, 'prefix' | 'attr' | 'name'> = {
  prefix: '',
  attr: 'j',
  name: '講記',
};

function lectureBar(
  lec: { layer: string; tracks: LectureTrack[] },
  o: BarOpts = { ...MAIN_BAR, canFix: false, canReport: false },
): Raw {
  const P = o.prefix;
  const tracks = JSON.stringify(
    lec.tracks.map((t) => ({
      ord: t.ord,
      title: t.title,
      audioUrl: classifyMedia(t.audioUrl)?.kind === 'audio' ? t.audioUrl : null,
      blocks: t.blocks,
    })),
  );
  return html`<div
    class="lect-bar js-only"
    id="${P}lect-bar"
    role="region"
    aria-label="${o.name}音檔播放列"
    data-layer="${lec.layer}"
    data-prefix="${P}"
    data-attr="${o.attr}"
    data-name="${o.name}"
    data-tracks="${tracks}"
    ${o.canFix ? html`data-can-fix="1"` : ''}
    ${o.canReport ? html`data-can-report="1"` : ''}
  >
    <audio id="${P}lect-audio" class="lb-audio" preload="none"></audio>
    <p class="lb-label" id="${P}lb-label">
      點選一句原文，${o.name}音檔會定位到對應處，按「播放」開始。
    </p>
    <div class="lb-row">
      <div class="lb-ctl" role="group" aria-label="播放控制">
        ${iconBtn(`${P}lb-prev`, 'prev', '上一段', raw('disabled'))}
        ${iconBtn(`${P}lb-back`, 'back10', '快退 10 秒')}
        <button
          type="button"
          class="btn btn-small btn-icon lb-play"
          id="${P}lb-play"
          aria-pressed="false"
          aria-label="播放"
          title="播放"
        >
          <span class="lb-ico-play">${icon('play')}</span
          ><span class="lb-ico-pause">${icon('pause')}</span>
        </button>
        ${iconBtn(`${P}lb-fwd`, 'fwd10', '快進 10 秒')}
        ${iconBtn(`${P}lb-next`, 'next', '下一段', raw('disabled'))}
        ${iconBtn(`${P}lb-replay`, 'replay', '重播本段')}
      </div>
      <div class="lb-prog">
        <span id="${P}lb-cur" aria-hidden="true">0:00</span>
        <input
          type="range"
          id="${P}lb-seek"
          min="0"
          max="1"
          step="0.1"
          value="0"
          aria-label="本段進度"
        />
        <span id="${P}lb-end" aria-hidden="true">0:00</span>
      </div>
      <div class="lb-opts">
        <label
          >倍速
          <select id="${P}lb-rate">
            <option value="0.75">0.75×</option>
            <option value="1" selected>1×</option>
            <option value="1.25">1.25×</option>
            <option value="1.5">1.5×</option>
            <option value="2">2×</option>
          </select></label
        >
        <label class="lb-icon-toggle" title="連續播放">
          <input type="checkbox" id="${P}lb-cont" class="visually-hidden" />
          ${icon('repeat')}<span class="visually-hidden">連續播放</span>
        </label>
        ${iconBtn(`${P}lb-see`, 'text', `看${o.name}文字`)}
        ${o.canFix ? iconBtn(`${P}lb-fix-open`, 'fix', '修正對應', raw('aria-pressed="false"')) : ''}
        ${o.canReport ? iconBtn(`${P}lb-report`, 'report', '這句對錯了', raw('disabled')) : ''}
      </div>
    </div>
    ${
      o.canFix
        ? html`<div class="lb-fix" id="${P}lb-fix" hidden>
            <p class="lb-fix-msg" id="${P}lb-fix-msg">
              修正模式：① 在原文點起句、再點迄句（只修一句就點一次）②
              到「${o.name}」分頁點起段、再點迄段（只對一段就點一次，會帶出它所屬的整個單位）③
              按「儲存修正」。
            </p>
            <div class="lb-fix-btns">
              <button type="button" class="btn btn-small lb-play" id="${P}lb-fix-save" disabled>
                儲存修正
              </button>
              <button type="button" class="btn btn-small" id="${P}lb-fix-reset" disabled>
                還原自動
              </button>
              <button type="button" class="btn btn-small" id="${P}lb-fix-exit">離開修正模式</button>
            </div>
          </div>`
        : ''
    }
    <p class="visually-hidden" id="${P}lb-live" role="status" aria-live="polite"></p>
  </div>`;
}

/** 段落頁（M3）。右欄分頁的擴充點：tabs、paneFooter。 */
export function segmentPage(d: SegmentPageData): string {
  const { catalog, seg, baseUrl } = d;
  const code = catalog.scripture.code;
  const { prev, next } = neighbors(catalog, seg);
  const url = `${baseUrl}/${code}/${seg.segId}/`;
  const title = segmentTitle({
    title: seg.title,
    sectionTitle: seg.section.title,
    startPage: seg.startPage,
    scriptureTitle: catalog.scripture.title,
  });
  const description = descriptionFromHtml(d.descriptionHtml ?? d.yuanwen.html);
  const pages = pageLabel(seg.startPage, seg.endPage);
  const yuanwenLabel = seg.section.layerLabels[d.yuanwenLayer.code] ?? d.yuanwenLayer.label;

  const head = html`<link rel="canonical" href="${url}" />
    <meta property="og:type" content="article" />
    <meta property="og:site_name" content="福智研討班" />
    <meta property="og:locale" content="zh_TW" />
    <meta property="og:title" content="${title}｜福智研討班" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${url}" />`;

  const tree = kepanTree(
    {
      catalog,
      mode: 'drawer',
      current: seg.node,
      lectureLayers: d.lectureLayers,
      badges: weeklyBadges(d.weekly ?? null),
    },
    3,
  );

  const active = d.defaultTab ?? d.tabs[0]?.code ?? null;
  // 逐句對應：只有原文真的有 .sent 句子、且合註分頁存在時才啟用
  const syncLabel = d.tabs.find((t) => t.code === d.syncLayer)?.label;
  const syncLayer = syncLabel && d.yuanwen.html.includes('class="sent"') ? d.syncLayer : null;
  // 原文的每句都帶頁行（data-p／data-l／data-a）：提供「顯示頁行」與起訖設定
  const hasLines = /<span class="sn"[^>]*data-p="/.test(d.yuanwen.html);
  const inRange = d.weekly ? d.weekly.covered.includes(seg.segId) : false;
  // 廣海明月：有音檔才加第二條播放列（分頁在廣海明月時顯示它）；止觀初探只標亮，不接音檔（ADR 0055）
  const gm = d.quoteLayers?.ghmy;
  const gmBar =
    gm && gm.tracks.length > 0
      ? lectureBar(gm, {
          prefix: 'gm-',
          attr: 'g',
          name: '廣海明月',
          canFix: d.quoteFix?.canFix ?? false,
          canReport: d.quoteFix?.canReport ?? false,
        })
      : '';
  const zr = d.quoteLayers?.zhenru;
  const zrData =
    zr && zr.tracks.length > 0
      ? html`<div
          id="zr-data"
          hidden
          data-layer="${zr.layer}"
          data-tracks="${JSON.stringify(zr.tracks.map((t) => ({ ord: t.ord, title: t.title, blocks: t.blocks })))}"
        ></div>`
      : '';
  // 止觀初探沒有播放列：修正（站主、班長）或回報（一般登入者）放在分頁列下方的小工具列，只在止觀初探分頁顯示
  const zrFix =
    zr && zr.tracks.length > 0 && (d.quoteFix?.canFix || d.quoteFix?.canReport)
      ? html`<div class="zr-fixbar" id="zr-fixbar" hidden>
          <p class="lb-label" id="zr-lb-label">
            點選一句原文，止觀初探會標出對應處；發現對錯了可以${d.quoteFix?.canFix ? '進入修正模式' : '回報'}。
          </p>
          <div class="lb-opts">
            ${d.quoteFix?.canFix ? iconBtn('zr-lb-fix-open', 'fix', '修正對應', raw('aria-pressed="false"')) : ''}
            ${d.quoteFix?.canReport ? iconBtn('zr-lb-report', 'report', '這句對錯了', raw('disabled')) : ''}
          </div>
          ${
            d.quoteFix?.canFix
              ? html`<div class="lb-fix" id="zr-lb-fix" hidden>
                  <p class="lb-fix-msg" id="zr-lb-fix-msg">
                    修正模式：① 在原文點起句、再點迄句（只修一句就點一次）②
                    到「止觀初探」分頁點起段、再點迄段 ③ 按「儲存修正」。
                  </p>
                  <div class="lb-fix-btns">
                    <button
                      type="button"
                      class="btn btn-small lb-play"
                      id="zr-lb-fix-save"
                      disabled
                    >
                      儲存修正
                    </button>
                    <button type="button" class="btn btn-small" id="zr-lb-fix-reset" disabled>
                      還原自動
                    </button>
                    <button type="button" class="btn btn-small" id="zr-lb-fix-exit">
                      離開修正模式
                    </button>
                  </div>
                </div>`
              : ''
          }
          <p class="visually-hidden" id="zr-lb-live" role="status" aria-live="polite"></p>
        </div>`
      : '';
  // 原文標題旁的「?」說明（取代原文下方幾列常駐的說明文字）
  const jumpLabel = d.tabs.find((t) => t.code === d.jumpLayer)?.label;
  const helpHtml: Raw | null = (() => {
    const parts: Raw[] = [];
    if (jumpLabel) {
      parts.push(
        html`<p>
          點選一句原文，右欄跳到「${jumpLabel}」對應處${
            syncLabel && syncLayer ? html`（那一句沒有講記時，改跳「${syncLabel}」）` : ''
          }；再點一次取消。
        </p>`,
      );
    } else if (syncLayer && syncLabel) {
      parts.push(html`<p>點選一句原文，右欄跳到「${syncLabel}」對應處；再點一次取消。</p>`);
    }
    if (hasLines) {
      parts.push(
        html`<p>
          勾選「顯示頁行」，每句前面會標出書本頁行；點一句原文，旁邊會說明它在書本的哪一頁哪一行。
        </p>`,
      );
    }
    if (d.weekly && inRange) {
      parts.push(
        html`<p>
          本週研討範圍：<strong>${rangeLabel(d.weekly)}</strong>。本段屬於範圍內的原文以底線標出${
            d.weekly.start.segId === seg.segId && d.weekly.start.n !== null
              ? '，起點標有「本週起」'
              : ''
          }。
        </p>`,
      );
    }
    return parts.length > 0 ? html`${parts}` : null;
  })();
  const body = html`<div
      class="reader"
      data-scripture="${code}"
      data-seg-id="${seg.segId}"
      data-seg-title="${seg.title}"
      data-default-layer="${active ?? ''}"
      ${syncLayer ? html`data-sync-layer="${syncLayer}"` : ''}
      ${d.jumpLayer ? html`data-jump-layer="${d.jumpLayer}"` : ''}
    >
      <div class="reader-head">
        ${crumbs(catalog, seg)}
        <div class="reader-title-row">
          <div class="reader-title">
            <h1>${seg.title}</h1>
            <p class="reader-meta">
              <span>${seg.section.title}</span>
              <span>科判 ${seg.segId}</span>${pages ? html`<span>${pages}</span>` : ''}
            </p>
          </div>
          <nav class="reader-actions" aria-label="段落導覽">
            ${stepLink(catalog, prev, 'prev')}
            <button
              type="button"
              class="btn nav-btn js-only"
              id="toc-open"
              aria-haspopup="dialog"
              aria-controls="toc-drawer"
            >
              科判目錄
            </button>
            <a class="btn nav-btn nojs-only" href="/${code}/#n-${seg.segId}">科判目錄</a>
            ${stepLink(catalog, next, 'next')}
          </nav>
        </div>
      </div>
      <p class="visually-hidden" id="sync-live" role="status" aria-live="polite"></p>
      <div class="reader-cols">
        <section class="pane pane-left" aria-labelledby="h-yuanwen">
          <div class="pane-head">
            <h2 class="pane-title" id="h-yuanwen">${yuanwenLabel}</h2>
            ${
              helpHtml
                ? html`<button
                    type="button"
                    class="btn btn-small btn-icon help-btn"
                    id="yw-help-btn"
                    aria-expanded="false"
                    aria-controls="yw-help"
                    aria-label="使用說明"
                    title="使用說明"
                  >
                    ${icon('help')}
                  </button>`
                : ''
            }
          </div>
          ${helpHtml ? html`<div class="help-pop" id="yw-help" role="note" hidden>${helpHtml}</div>` : ''}
          ${hasLines ? pageLineBar(d) : ''}
          <div class="pane-scroll" tabindex="0">
            <div class="content prose scripture-kai-block layer-yuanwen" id="yuanwen-content">
              ${raw(d.yuanwen.html)}
            </div>
            ${sourceLine(d.yuanwen.source)}${layerNotice(d.yuanwenLayer)}
          </div>
        </section>
        <section class="pane pane-right" aria-labelledby="h-layers">
          <h2 class="visually-hidden" id="h-layers">對照層</h2>
          ${
            d.tabs.length > 0
              ? html`<div class="tabs-wrap">
                    <div class="back-strip" id="back-strip" hidden>
                      <button type="button" class="back-strip-text" id="back-strip-jump"></button>
                      <button
                        type="button"
                        class="btn btn-small back-strip-toggle"
                        id="back-strip-toggle"
                        aria-expanded="true"
                      >
                        收合
                      </button>
                    </div>
                    <div class="tabs" role="tablist" aria-label="對照層">
                      ${d.tabs.map((t) => tabButton(t, t.code === active))}
                    </div>
                    ${zrFix}
                  </div>
                  <div class="pane-scroll" tabindex="0" id="right-scroll">
                    ${d.tabs.map((t) => tabPanel(t, t.code === active))}
                  </div>`
              : html`<div class="pane-scroll" tabindex="0">
                  <p class="empty">目前沒有開放對照的層。</p>
                </div>`
          }
          ${d.paneFooter}
        </section>
      </div>
    </div>
    ${d.lecture && d.lecture.tracks.length > 0 ? lectureBar(d.lecture, { ...MAIN_BAR, canFix: d.lecture.canFix, canReport: d.lecture.canReport }) : ''}
    <button type="button" class="btn back-fab" id="back-fab" hidden>回原文</button>
    ${gmBar} ${zrData} ${tocDrawer(tree)}`;

  return renderPage({
    title,
    description,
    viewer: d.viewer,
    path: `/${code}/${seg.segId}/`,
    head,
    styles: ['kai-font.css', 'reader.css'],
    scripts: ['segment.js'],
    bodyClass: 'page-segment',
    wide: true,
    body,
  });
}

/** 延後載入的層（片段或獨立頁）。 */
export function layerFragment(layer: LayerRow, items: ContentRow[]): Raw {
  return layerPanelBody(layer, items);
}

export { emptyPanelBody };
