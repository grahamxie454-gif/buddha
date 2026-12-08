import { Parser } from 'htmlparser2';
import type pg from 'pg';
import { html as escapeHtml, raw } from '../views/html.js';

// 科判使用獨立編號區間，正文既有的句序號與引用維持原值。
export const HEADING_N_START = 1_000_000;
// 本段科判標題不取用既有科判序號，切段與舊人工修正均保持原值。
export const SEGMENT_TITLE_N = 2_000_000;
export const MOVED_HEADING_N_START = 3_000_000;

export interface LectureAnchor {
  n: number;
  excerpt: string;
}

/** 閱讀時補上科判定位點，既有的匯入資料也可以使用。 */
export function markLectureHeadings(
  source: string,
  title = '',
): { html: string; anchors: LectureAnchor[] } {
  const entries: { at: number; n: number; excerpt: string; attrs: Record<string, string> }[] = [];
  const headings: { start: number; end: number; text: string; n: number }[] = [];
  let active: (typeof headings)[number] | null = null;
  let depth = 0;
  let headingDepth = 0;
  const reserved = new Set(
    [...source.matchAll(/data-outline-n="(\d+)"/g)].map((m) => Number(m[1])),
  );
  const assigned = new Set<number>();
  let nextN = HEADING_N_START;
  const parser = new Parser(
    {
      onopentag(name, attrs) {
        if (['br', 'hr', 'img', 'input', 'meta', 'link', 'wbr'].includes(name)) return;
        depth++;
        if (!active && /\bscripture-outline\b/.test(attrs.class ?? '')) {
          let n = attrs['data-outline-n'] === undefined ? null : Number(attrs['data-outline-n']);
          if (
            n !== null &&
            (!Number.isInteger(n) ||
              !(
                (n >= HEADING_N_START && n < SEGMENT_TITLE_N) ||
                (n >= MOVED_HEADING_N_START && n < 4_000_000)
              ))
          )
            throw new Error('科判定位編號不合法');
          if (n === null) {
            while (reserved.has(nextN)) nextN++;
            n = nextN++;
          }
          if (assigned.has(n)) throw new Error('科判定位編號重複');
          assigned.add(n);
          active = {
            start: parser.endIndex + 1,
            end: 0,
            text: '',
            n,
          };
          headings.push(active);
          headingDepth = depth;
        }
        if (/\bsn\b/.test(attrs.class ?? '') && /^\d+$/.test(attrs['data-n'] ?? '')) {
          const n = Number(attrs['data-n']);
          if (n >= HEADING_N_START) throw new Error('正文句序號超出科判定位的保留區間');
          entries.push({ at: parser.startIndex, n, excerpt: '', attrs });
        }
      },
      ontext(text) {
        if (active) active.text += text;
      },
      onclosetag(name) {
        if (['br', 'hr', 'img', 'input', 'meta', 'link', 'wbr'].includes(name)) return;
        if (active && depth === headingDepth) {
          active.end = parser.startIndex;
          active = null;
        }
        depth--;
      },
    },
    { decodeEntities: true },
  );
  parser.write(source);
  parser.end();
  const bodyEntries = [...entries];
  const edits: { at: number; text: string }[] = [];
  for (const h of headings) {
    const text = h.text.trim();
    if (!text || h.end < h.start) continue;
    const refs = ['j', 'g', 'z', 'f']
      .map((attr) => {
        const next = bodyEntries.find((e) => e.at >= h.end && e.attrs[`data-${attr}`]);
        const previous = bodyEntries
          .filter((e) => e.at < h.start && e.attrs[`data-${attr}`])
          .at(-1);
        const ref = next?.attrs[`data-${attr}`] ?? previous?.attrs[`data-${attr}`];
        return ref ? escapeHtml` data-${attr}="${ref}" data-${attr}a="1"`.value : '';
      })
      .join('');
    edits.push({ at: h.start, text: `<span class="sn" data-n="${h.n}" data-outline="1"${refs}>` });
    edits.push({ at: h.end, text: '</span>' });
    entries.push({ at: h.start, n: h.n, excerpt: [...text].slice(0, 40).join(''), attrs: {} });
  }
  // 同一句可能跨多個文字節點，只保留第一次出現的位置。
  const seen = new Set<number>();
  const anchors = entries
    .sort((a, b) => a.at - b.at)
    .filter((e) => {
      if (seen.has(e.n)) return false;
      seen.add(e.n);
      return true;
    })
    .map(({ n, excerpt }) => ({ n, excerpt }));
  let html = source;
  for (const edit of edits.sort((a, b) => b.at - a.at)) {
    html = html.slice(0, edit.at) + edit.text + html.slice(edit.at);
  }
  if (title.trim()) {
    const refs = ['j', 'g', 'z', 'f']
      .map((attr) => {
        const ref = bodyEntries.find((e) => e.attrs[`data-${attr}`])?.attrs[`data-${attr}`];
        return ref ? escapeHtml` data-${attr}="${ref}" data-${attr}a="1"`.value : '';
      })
      .join('');
    html =
      escapeHtml`<h2 class="segment-heading" data-segment-heading><span class="sn" data-n="${SEGMENT_TITLE_N}" data-outline="1"${raw(refs)}>${title}</span></h2>`
        .value + html;
    anchors.unshift({ n: SEGMENT_TITLE_N, excerpt: [...title.trim()].slice(0, 40).join('') });
  }
  return { html, anchors };
}

export async function loadLectureAnchors(db: Pick<pg.Pool, 'query'>, segmentId: number) {
  const { rows } = await db.query<{ html: string; title: string }>(
    `SELECT c.html, g.title FROM segment_layer_content c JOIN layers l ON l.id = c.layer_id
       JOIN segments g ON g.id = c.segment_id
       WHERE c.segment_id = $1 AND l.kind = 'yuanwen' ORDER BY c.ord LIMIT 1`,
    [segmentId],
  );
  return markLectureHeadings(rows[0]?.html ?? '', rows[0]?.title ?? '');
}
