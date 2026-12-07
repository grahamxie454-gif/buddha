// 留言的簡易 Markdown（ADR 0056）。只支援：**粗體**、*斜體*、項目（- ）、編號（1. ）、縮排、引用（> ）。
// 解析成資料結構後，瀏覽器端用 createElement 建 DOM（不經過 innerHTML，所以沒有 XSS 的路），
// 伺服器端只用 mdPlain 取純文字摘要。舊的純文字留言照原樣顯示（單一換行保留為換行）。
const LIST_RE = /^([ \t\u3000]*)(?:([-*•])|(\d{1,3})[.)])[ \t]+(.*)$/;
const QUOTE_RE = /^[ \t]{0,3}>[ \t]?(.*)$/;
const MAX_LEVEL = 5;

/** 前導空白換算成縮排層級：每 2 個空白、1 個 Tab 或 1 個全形空白算一層。 */
export function indentLevel(ws) {
  let w = 0;
  for (const ch of ws) w += ch === ' ' ? 1 : 2;
  return Math.min(MAX_LEVEL, Math.floor(w / 2));
}

/** 行內：**粗體**、*斜體*、\* 跳脫。回傳 [{t:'text'|'b'|'i', v|c}]。 */
export function parseInline(s) {
  const out = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push({ t: 'text', v: buf });
    buf = '';
  };
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '\\' && (s[i + 1] === '*' || s[i + 1] === '\\')) {
      buf += s[i + 1];
      i += 2;
      continue;
    }
    // ***粗斜體***（所見即所得編輯器會輸出這種寫法）
    if (s.startsWith('***', i) && s[i + 3] !== undefined && !/\s/.test(s[i + 3])) {
      let j = i + 3;
      let end = -1;
      while (j < s.length) {
        if (s[j] === '\\') {
          j += 2;
          continue;
        }
        if (s.startsWith('***', j) && j > i + 3 && !/\s/.test(s[j - 1])) {
          end = j;
          break;
        }
        j++;
      }
      if (end > 0) {
        flush();
        out.push({ t: 'b', c: [{ t: 'i', c: parseInline(s.slice(i + 3, end)) }] });
        i = end + 3;
        continue;
      }
    }
    if (ch === '*') {
      const bold = s[i + 1] === '*';
      const mark = bold ? '**' : '*';
      const start = i + mark.length;
      const next = s[start];
      if (next !== undefined && !/\s/.test(next) && !(bold === false && next === '*')) {
        let j = start;
        let end = -1;
        while (j < s.length) {
          if (s[j] === '\\') {
            j += 2;
            continue;
          }
          if (s.startsWith(mark, j) && j > start && !/\s/.test(s[j - 1]) && (bold || s[j + 1] !== '*')) {
            end = j;
            break;
          }
          j++;
        }
        if (end > 0) {
          flush();
          out.push({ t: bold ? 'b' : 'i', c: parseInline(s.slice(start, end)) });
          i = end + mark.length;
          continue;
        }
      }
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

/**
 * 解析成區塊：
 *  {t:'p', indent, lines:[inline[]]} 段落（同縮排的連續行用換行相連）
 *  {t:'quote', lines:[inline[]]}     引用
 *  {t:'list', ordered, items:[{c:inline[], sub:list[]}]}（巢狀）
 */
export function parseMarkdown(text) {
  const lines = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') {
      i++;
      continue;
    }
    if (LIST_RE.test(line)) {
      const items = [];
      while (i < lines.length && LIST_RE.test(lines[i])) {
        const m = LIST_RE.exec(lines[i]);
        items.push({ level: indentLevel(m[1]), ordered: m[3] !== undefined, c: parseInline(m[4]) });
        i++;
      }
      blocks.push(...buildLists(items));
      continue;
    }
    if (QUOTE_RE.test(line)) {
      const q = [];
      while (i < lines.length && QUOTE_RE.test(lines[i])) {
        q.push(parseInline(QUOTE_RE.exec(lines[i])[1]));
        i++;
      }
      blocks.push({ t: 'quote', lines: q });
      continue;
    }
    const ws = /^[ \t\u3000]*/.exec(line)[0];
    const indent = indentLevel(ws);
    const p = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !LIST_RE.test(lines[i]) &&
      !QUOTE_RE.test(lines[i]) &&
      indentLevel(/^[ \t\u3000]*/.exec(lines[i])[0]) === indent
    ) {
      p.push(parseInline(lines[i].slice(/^[ \t\u3000]*/.exec(lines[i])[0].length)));
      i++;
    }
    blocks.push({ t: 'p', indent, lines: p });
  }
  return blocks;
}

/** 把連續的清單行（含縮排層級）組成巢狀清單；縮排一次跳太多層時，只算深一層。 */
function buildLists(items) {
  const roots = [];
  /** @type {{level:number, list:{ordered:boolean, items:object[]}}[]} */
  const stack = [];
  const base = items[0].level;
  for (const it of items) {
    let level = Math.max(it.level, base) - base;
    while (stack.length > 0 && stack[stack.length - 1].level > level) stack.pop();
    let top = stack[stack.length - 1];
    level = top ? Math.min(level, top.level + 1) : 0;
    if (top && top.level === level && top.list.ordered !== it.ordered) {
      stack.pop();
      top = stack[stack.length - 1];
    }
    if (!top || top.level < level) {
      const list = { t: 'list', ordered: it.ordered, items: [] };
      if (top) top.list.items[top.list.items.length - 1].sub.push(list);
      else roots.push(list);
      stack.push({ level, list });
      top = stack[stack.length - 1];
    }
    top.list.items.push({ c: it.c, sub: [] });
  }
  return roots;
}

function inlineDom(doc, nodes, parent) {
  for (const n of nodes) {
    if (n.t === 'text') parent.append(doc.createTextNode(n.v));
    else {
      const e = doc.createElement(n.t === 'b' ? 'strong' : 'em');
      inlineDom(doc, n.c, e);
      parent.append(e);
    }
  }
}
function linesDom(doc, lines, parent) {
  lines.forEach((l, k) => {
    if (k > 0) parent.append(doc.createElement('br'));
    inlineDom(doc, l, parent);
  });
}
function listDom(doc, list) {
  const ul = doc.createElement(list.ordered ? 'ol' : 'ul');
  for (const it of list.items) {
    const li = doc.createElement('li');
    inlineDom(doc, it.c, li);
    for (const s of it.sub) li.append(listDom(doc, s));
    ul.append(li);
  }
  return ul;
}

/** 轉成 DOM（DocumentFragment）。只用 createElement／createTextNode，不碰 innerHTML。 */
export function mdToDom(text, doc = document) {
  const frag = doc.createDocumentFragment();
  for (const b of parseMarkdown(text)) {
    if (b.t === 'p') {
      const p = doc.createElement('p');
      p.className = b.indent > 0 ? `md-p md-ind-${b.indent}` : 'md-p';
      linesDom(doc, b.lines, p);
      frag.append(p);
    } else if (b.t === 'quote') {
      const q = doc.createElement('blockquote');
      q.className = 'md-quote';
      linesDom(doc, b.lines, q);
      frag.append(q);
    } else frag.append(listDom(doc, b));
  }
  return frag;
}

function plainInline(nodes) {
  return nodes.map((n) => (n.t === 'text' ? n.v : plainInline(n.c))).join('');
}
function plainList(list, out) {
  for (const it of list.items) {
    out.push(plainInline(it.c));
    for (const s of it.sub) plainList(s, out);
  }
}
/** 去掉標記後的純文字（給摘要、搜尋用），每個區塊以空白相連。 */
export function mdPlain(text) {
  const out = [];
  for (const b of parseMarkdown(text)) {
    if (b.t === 'list') plainList(b, out);
    else out.push(b.lines.map(plainInline).join(' '));
  }
  return out.join(' ');
}
