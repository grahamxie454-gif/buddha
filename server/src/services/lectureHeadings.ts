import { Parser } from 'htmlparser2';
import type pg from 'pg';
import { html as escapeHtml } from '../views/html.js';

// 科判使用獨立編號區間，正文既有的句序號與引用維持原值。
export const HEADING_N_START = 1_000_000;

export interface LectureAnchor {
  n: number;
  excerpt: string;
}

/** 閱讀時補上科判定位點，既有的匯入資料也可以使用。 */
export function markLectureHeadings(source: string): { html: string; anchors: LectureAnchor[] } {
  const entries: { at: number; n: number; excerpt: string; attrs: Record<string, string> }[] = [];
  const headings: { start: number; end: number; text: string; n: number }[] = [];
  let active: (typeof headings)[number] | null = null;
  let depth = 0;
  let headingDepth = 0;
  const parser = new Parser(
    {
      onopentag(name, attrs) {
        if (['br', 'hr', 'img', 'input', 'meta', 'link', 'wbr'].includes(name)) return;
        depth++;
        if (!active && /\bscripture-outline\b/.test(attrs.class ?? '')) {
          active = {
            start: parser.endIndex + 1,
            end: 0,
            text: '',
            n: HEADING_N_START + headings.length,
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
    const next = bodyEntries.find((e) => e.at >= h.end);
    const previous = bodyEntries.filter((e) => e.at < h.start).at(-1);
    const refs = ['j', 'g', 'z', 'f']
      .map((attr) => {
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
  return { html, anchors };
}

export async function loadLectureAnchors(db: Pick<pg.Pool, 'query'>, segmentId: number) {
  const { rows } = await db.query<{ html: string }>(
    `SELECT c.html FROM segment_layer_content c JOIN layers l ON l.id = c.layer_id
       WHERE c.segment_id = $1 AND l.kind = 'yuanwen' ORDER BY c.ord LIMIT 1`,
    [segmentId],
  );
  return markLectureHeadings(rows[0]?.html ?? '');
}
