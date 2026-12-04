import type { LayerRow } from '../../db/queries/books.js';
import { parseSource, safeHttpUrl, type SourceInfo } from '../../services/format.js';
import { COPYRIGHT_URL } from './footer.js';
import { html, type Raw } from '../html.js';

/** 單筆內容的出處：著作名、月光藏著作編號、卷次、版本、更新時間、月光藏連結（ADR 0010）。 */
export function sourceLine(source: Record<string, unknown>, label = '出處'): Raw {
  const s: SourceInfo = parseSource(source);
  const parts = [
    s.title,
    s.work ? `編號 ${s.work}` : null,
    s.volume ? `卷 ${s.volume}` : null,
    s.version ? `版本 ${s.version}` : null,
    s.updated ? `更新 ${s.updated}` : null,
  ].filter((p): p is string => p !== null);
  return html`<p class="source-line">
    <span class="source-label">${label}</span>${parts.join('・')}${
      s.url
        ? html`<a class="source-link" href="${s.url}" target="_blank" rel="noopener"
            >在月光藏開啟<span class="visually-hidden">（另開新分頁）</span></a
          >`
        : ''
    }
  </p>`;
}

/** 層級的聲明：資料來源摘要與月光藏〈智慧財產權聲明〉連結（ADR 0010）。 */
export function layerNotice(
  layer: Pick<LayerRow, 'sourceTitle' | 'noticeText' | 'noticeUrl'>,
): Raw {
  const url = safeHttpUrl(layer.noticeUrl) ?? COPYRIGHT_URL;
  return html`<div class="notice">
    ${layer.sourceTitle ? html`<p>本層資料來源：${layer.sourceTitle}。</p>` : ''}
    ${layer.noticeText ? html`<p>${layer.noticeText}</p>` : ''}
    <p>
      <a href="${url}" target="_blank" rel="noopener"
        >月光藏〈智慧財產權聲明〉<span class="visually-hidden">（另開新分頁）</span></a
      >
    </p>
  </div>`;
}
