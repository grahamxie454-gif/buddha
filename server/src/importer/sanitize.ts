import { Parser } from 'htmlparser2';
import sanitize from 'sanitize-html';

/**
 * 內容 HTML 淨化（架構 §9.3、ADR 0010）：只移除不安全的標記，不改動任何文字。
 * 白名單以外的標籤只丟標籤、留文字；script/style/iframe/object 連內容一併移除。
 */
const OPTIONS: sanitize.IOptions = {
  allowedTags: [
    ...['p', 'span', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'br', 'hr'],
    ...['ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'figure', 'figcaption'],
    ...['sup', 'sub', 'strong', 'em', 'b', 'i', 'u', 'a', 'img'],
  ],
  allowedAttributes: {
    '*': ['class', 'title', 'data-outline-n'],
    // data-t：講記音檔時間點標記 span.tc（秒，ADR 0046）
    // 逐句對應與頁行標記（alignSentences）：span.sent / span.hz-anchor 的句序號、span.sn 的句序號與頁行
    span: ['data-s', 'data-n', 'data-p', 'data-l', 'data-a', 'data-t'],
    td: ['colspan', 'rowspan'],
    th: ['colspan', 'rowspan'],
    a: ['href'],
    img: ['src'],
  },
  // 只允許 http/https；不帶協定的站內連結（/lamrim/…、#…）不受限
  allowedSchemes: ['http', 'https'],
  allowedSchemesAppliedToAttributes: ['href', 'src'],
  allowProtocolRelative: false,
  nonTextTags: ['script', 'style', 'iframe', 'object', 'textarea', 'option', 'noscript'],
  disallowedTagsMode: 'discard',
};

export function sanitizeHtml(html: string): string {
  return sanitize(html, OPTIONS);
}

/** 去除全部標記後的純文字（實體已還原）。script/style 的內容不算文字。 */
export function plainText(html: string): string {
  let out = '';
  let hidden = 0;
  const skip = new Set(['script', 'style']);
  const parser = new Parser({
    onopentag(name) {
      if (skip.has(name)) hidden++;
    },
    onclosetag(name) {
      if (skip.has(name) && hidden > 0) hidden--;
    },
    ontext(text) {
      if (hidden === 0) out += text;
    },
  });
  parser.write(html);
  parser.end();
  return out;
}
