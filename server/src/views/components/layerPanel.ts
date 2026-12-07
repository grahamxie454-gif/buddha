import type { ContentRow, LayerRow } from '../../db/queries/books.js';
import { classifyMedia } from '../../services/format.js';
import { html, raw, type Raw } from '../html.js';
import { layerNotice, sourceLine } from './sourceBlock.js';

const HEZHU_LEGEND = html`<div class="legend" role="group" aria-label="顏色說明">
  <span class="supannotation-ba">巴梭法王</span>
  <span class="supannotation-yu">語王堅穩尊者</span>
  <span class="supannotation-miao">妙音笑大師</span>
  <span class="legend-base">黑字為廣論原文</span>
</div>`;

function media(url: string | null, wired: boolean): Raw {
  const m = classifyMedia(url);
  if (!m) return html``;
  if (m.kind === 'audio') {
    return html`<audio
      class="lect-audio"
      ${wired ? html`data-wired="1"` : ''}
      controls
      preload="none"
      src="${m.url}"
    >
      <a href="${m.url}">下載音檔</a>
    </audio>`;
  }
  return html`<p class="lect-media">
    <a href="${m.url}" target="_blank" rel="noopener noreferrer"
      >前往影音連結<span class="visually-hidden">（另開新分頁）</span></a
    >
  </p>`;
}

function lectureItem(item: ContentRow, wired: boolean): Raw {
  return html`<details class="lect" data-ord="${item.ord}">
    <summary class="lect-summary">
      <span class="lect-title">${item.title ?? `第 ${item.ord + 1} 則`}</span>
    </summary>
    <div class="lect-body">
      ${item.rangeText ? html`<p class="lect-range">${item.rangeText}</p>` : ''}
      ${media(item.audioUrl, wired)}
      <div class="content prose">${raw(item.html)}</div>
      ${sourceLine(item.source)}
    </div>
  </details>`;
}

/** 面板「本段在此層沒有內容」的說明（講記類另標示「此系列沒有講到本段」）。 */
export function emptyPanelBody(layer: LayerRow): Raw {
  return html`<p class="empty">本段在此層沒有內容。</p>
    ${layer.kind === 'lecture' ? html`<p class="empty-hint">此系列沒有講到本段。</p>` : ''}`;
}

/**
 * 一個層的面板內容（內嵌與延後載入共用）。
 * 單筆層直接顯示內容與出處；講記類每則一個預設收合的 <details>，各附標題、範圍、音檔與出處。
 */
export function layerPanelBody(layer: LayerRow, items: ContentRow[]): Raw {
  if (items.length === 0) {
    return html`${emptyPanelBody(layer)}${layerNotice(layer)}`;
  }
  if (layer.kind === 'lecture') {
    return html`${
      items.length > 1
        ? html`<div class="lect-tools js-only">
            <button type="button" class="btn btn-small" data-toggle-all="open">全部展開</button>
            <button type="button" class="btn btn-small" data-toggle-all="close">全部收合</button>
            <span class="lect-count">共 ${items.length} 則</span>
          </div>`
        : ''
    }
    ${items.map((i) => lectureItem(i, layer.code === 'jiangji' || layer.code === 'fengshan' || layer.code === 'ghmy'))}${layerNotice(layer)}`;
  }
  const item = items[0]!;
  return html`${layer.kind === 'hezhu' ? HEZHU_LEGEND : ''}
    <div class="content prose layer-${layer.code}">${raw(item.html)}</div>
    ${sourceLine(item.source)}${layerNotice(layer)}`;
}
