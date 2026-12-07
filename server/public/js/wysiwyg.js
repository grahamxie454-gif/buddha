// 留言的所見即所得編輯區（ADR 0068）。儲存格式不變：仍是 md.js 的簡易 Markdown 文字。
//  - 編輯區是一個 contenteditable；畫面用 md.js 的 mdToDom 產生（與留言顯示同一套 DOM）。
//  - 每次輸入都把編輯區 DOM 轉回簡易 Markdown（domToMd），寫進原本那個 textarea（隱藏），
//    所以 comments.js 照常讀 textarea.value、聽 input 事件，不必改。
//  - 不使用任何編輯器套件；貼上一律當純文字，不會把外來的 HTML 帶進來。
import { mdToDom } from './md.js';

const MAX_LEVEL = 5;

// ---------------------------------------------------------------------------
// DOM → 簡易 Markdown
// ---------------------------------------------------------------------------

const escapeText = (s) => s.replace(/[\\*]/g, (m) => `\\${m}`);

/**
 * 一行的片段 [{text,b,i}] → 簡易 Markdown。純函式（可單元測試）。
 * 規則：記號貼著空白會失效，所以前後空白移到記號外；粗斜體用 ***；
 * 「斜體接粗體」這類 * 緊貼 * 的寫法會被解析成別的意思，中間塞一個零寬空白隔開。
 */
export function segmentsToMd(segs) {
  const merged = [];
  for (const s of segs) {
    if (s.text === '') continue;
    const last = merged[merged.length - 1];
    if (last && !!last.b === !!s.b && !!last.i === !!s.i) last.text += s.text;
    else merged.push({ text: s.text, b: !!s.b, i: !!s.i });
  }
  let out = '';
  const add = (piece) => {
    if (piece === '') return;
    if (out.endsWith('*') && !out.endsWith('\\*') && piece.startsWith('*')) {
      const closing = /\*+$/.exec(out)[0].length;
      const opening = /^\*+/.exec(piece)[0].length;
      if (!(closing === 2 && opening === 1)) out += '\u200b'; // **粗***斜* 可直接相連，其他組合會被誤解析
    }
    out += piece;
  };
  for (const s of merged) {
    const lead = /^\s*/.exec(s.text)[0];
    const trail = s.text.length === lead.length ? '' : /\s*$/.exec(s.text)[0];
    const core = s.text.slice(lead.length, s.text.length - trail.length);
    if (core === '' || (!s.b && !s.i)) {
      add(escapeText(s.text));
      continue;
    }
    const mark = s.b && s.i ? '***' : s.b ? '**' : '*';
    add(escapeText(lead));
    add(`${mark}${escapeText(core)}${mark}`);
    add(escapeText(trail));
  }
  return out;
}

const BLOCK_TAGS = new Set([
  'P',
  'DIV',
  'UL',
  'OL',
  'LI',
  'BLOCKQUOTE',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'PRE',
  'TABLE',
  'TBODY',
  'TR',
  'TD',
  'TH',
  'SECTION',
  'ARTICLE',
  'HEADER',
  'FOOTER',
  'FIGURE',
]);
const isBlock = (n) => n.nodeType === 1 && BLOCK_TAGS.has(n.tagName);
const isList = (n) => n.nodeType === 1 && (n.tagName === 'UL' || n.tagName === 'OL');
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'IMG', 'SVG', 'CANVAS', 'VIDEO', 'AUDIO', 'IFRAME', 'OBJECT']);

function isBoldEl(el) {
  if (el.tagName === 'B' || el.tagName === 'STRONG') return true;
  const w = el.style?.fontWeight;
  return w === 'bold' || w === 'bolder' || (w !== '' && w !== undefined && Number(w) >= 600);
}
function isItalicEl(el) {
  return el.tagName === 'I' || el.tagName === 'EM' || el.style?.fontStyle === 'italic';
}

function collectSegs(node, st, out) {
  if (node.nodeType === 3) {
    const text = node.nodeValue.replace(/[\u00a0\r\n\t]+/g, ' ');
    if (text !== '') out.push({ text, b: st.b, i: st.i });
    return;
  }
  if (node.nodeType !== 1) return;
  if (node.tagName === 'BR') {
    out.push({ br: true });
    return;
  }
  if (SKIP_TAGS.has(node.tagName)) return;
  const next = { b: st.b || isBoldEl(node), i: st.i || isItalicEl(node) };
  for (const c of node.childNodes) {
    if (isBlock(c) && c.nodeType === 1) out.push({ br: true });
    collectSegs(c, next, out);
    if (isBlock(c)) out.push({ br: true });
  }
}

/** 一串行內節點 → 每個換行一行的 Markdown 字串（已去掉前後空白）。 */
function nodesToLines(nodes) {
  const segs = [];
  for (const n of nodes) collectSegs(n, { b: false, i: false }, segs);
  const lines = [[]];
  for (const s of segs) {
    if (s.br) lines.push([]);
    else lines[lines.length - 1].push(s);
  }
  return lines.map((l) => segmentsToMd(l).replace(/^\s+|\s+$/g, ''));
}

function indentOf(el) {
  const m = /(?:^|\s)md-ind-(\d)(?:\s|$)/.exec(el.getAttribute('class') ?? '');
  return m ? Math.min(MAX_LEVEL, Number(m[1])) : 0;
}

function emitList(list, depth, lines) {
  const ordered = list.tagName === 'OL';
  let k = 0;
  const lvl = Math.min(depth, MAX_LEVEL);
  for (const child of list.children) {
    if (isList(child)) {
      emitList(child, depth + 1, lines); // Chrome 縮排後會把 ul 直接放在 ul 裡
      continue;
    }
    if (child.tagName !== 'LI') continue;
    const own = [];
    const subs = [];
    for (const c of child.childNodes) (isList(c) ? subs : own).push(c);
    const text = nodesToLines(own)
      .filter((t) => t !== '')
      .join(' ');
    if (text !== '') {
      k++;
      lines.push(`${'  '.repeat(lvl)}${ordered ? `${k}. ` : '- '}${text}`);
    }
    for (const s of subs) emitList(s, depth + 1, lines);
  }
}

function emitContainer(container, ctx, lines) {
  let run = [];
  let lastPara = false; // 上一個輸出的是「段落」→ 兩段之間補一個空行，重新載入還是兩段
  const para = (before) => {
    if (lines.length <= before) return;
    if (!ctx.quote && lastPara) lines.splice(before, 0, '');
    lastPara = true;
  };
  const flush = () => {
    if (run.length === 0) return;
    const before = lines.length;
    for (const t of nodesToLines(run)) {
      if (t === '') continue;
      lines.push(ctx.quote ? `> ${t}` : `${'  '.repeat(ctx.indent)}${t}`);
    }
    run = [];
    para(before);
  };
  for (const n of container.childNodes) {
    if (isBlock(n)) {
      flush();
      const before = lines.length;
      emitBlock(n, ctx, lines);
      if (isList(n) || n.tagName === 'BLOCKQUOTE') {
        if (lines.length > before) lastPara = false;
      } else para(before);
    } else run.push(n);
  }
  flush();
}

function emitBlock(el, ctx, lines) {
  if (isList(el)) {
    emitList(el, 0, lines);
    return;
  }
  if (el.tagName === 'BLOCKQUOTE') {
    emitContainer(el, { quote: true, indent: 0 }, lines);
    return;
  }
  emitContainer(el, { quote: ctx.quote, indent: Math.min(MAX_LEVEL, indentOf(el) || ctx.indent) }, lines);
}

/** 編輯區 DOM → 簡易 Markdown 文字（空行丟掉、區塊以換行相連）。 */
export function domToMd(root) {
  const lines = [];
  emitContainer(root, { quote: false, indent: 0 }, lines);
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// 編輯器
// ---------------------------------------------------------------------------

const MARKER = /^(?:([-*•])|(\d{1,3})[.)]|(>))$/;

function exec(cmd, arg) {
  try {
    return document.execCommand(cmd, false, arg);
  } catch {
    return false;
  }
}

/**
 * 在 textarea 後面建一個所見即所得編輯區。textarea 仍是資料來源：
 *  - 編輯區每次改動都寫回 textarea.value 並送出 input 事件；
 *  - 外部設 textarea.value（例如送出後清空）會重畫編輯區；
 *  - textarea.focus() 會轉去編輯區。
 * 回傳控制器；需要時可 setVisible(false) 退回純文字。
 */
export function createEditor(ta) {
  const nativeValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  const editor = document.createElement('div');
  editor.className = `${ta.className} md-edit`.trim();
  editor.contentEditable = 'true';
  editor.setAttribute('role', 'textbox');
  editor.setAttribute('aria-multiline', 'true');
  editor.spellcheck = true;
  editor.dataset.placeholder = ta.getAttribute('placeholder') ?? '';
  const describedBy = ta.getAttribute('aria-describedby');
  if (describedBy) editor.setAttribute('aria-describedby', describedBy);
  const label = ta.labels?.[0];
  if (label) {
    if (!label.id) label.id = `${ta.id || 'md'}-label`;
    editor.setAttribute('aria-labelledby', label.id);
    label.addEventListener('click', () => {
      if (visible) editor.focus();
    });
  }
  if (ta.rows) editor.style.setProperty('--md-rows', String(ta.rows));
  ta.after(editor);

  let visible = false;
  const listeners = new Set();
  const onChange = (fn) => listeners.add(fn);

  const refreshEmpty = () => {
    const empty = editor.textContent.replace(/[\u200b\s]/g, '') === '' && !editor.querySelector('li, blockquote');
    editor.classList.toggle('is-empty', empty);
  };
  const sync = () => {
    const md = domToMd(editor);
    nativeValue.set.call(ta, md);
    refreshEmpty();
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    for (const fn of listeners) fn();
  };
  const render = (md) => {
    editor.replaceChildren(mdToDom(md));
    refreshEmpty();
  };

  // 外部對 textarea 的 .value / .focus() 要看得到編輯區
  Object.defineProperty(ta, 'value', {
    configurable: true,
    get() {
      return nativeValue.get.call(ta);
    },
    set(v) {
      nativeValue.set.call(ta, v);
      if (visible) render(String(v ?? ''));
    },
  });
  const nativeFocus = ta.focus.bind(ta);
  ta.focus = (...a) => (visible ? editor.focus(...a) : nativeFocus(...a));

  // ---- 選取範圍工具 ----
  const selection = () => {
    const sel = getSelection();
    if (!sel || sel.rangeCount === 0 || !editor.contains(sel.anchorNode)) return null;
    return sel;
  };
  const topChild = (node) => {
    let n = node;
    while (n && n.parentNode !== editor) n = n.parentNode;
    return n && n.parentNode === editor ? n : null;
  };
  const closestIn = (node, tag) => {
    for (let n = node; n && n !== editor; n = n.parentNode) if (n.nodeType === 1 && n.tagName === tag) return n;
    return null;
  };
  /** 選到的最上層區塊；裸文字（還沒包進段落）先包成段落。 */
  function selectedBlocks() {
    const sel = selection();
    if (!sel) return [];
    const r = sel.getRangeAt(0);
    const needWrap = (n) => !!n && !(n.nodeType === 1 && isBlock(n));
    if (needWrap(topChild(r.startContainer)) || needWrap(topChild(r.endContainer))) exec('formatBlock', 'p');
    const r2 = getSelection().getRangeAt(0);
    const kids = [...editor.children];
    if (r2.collapsed) {
      const t = topChild(r2.startContainer);
      return t && t.nodeType === 1 ? [t] : [];
    }
    return kids.filter((c) => r2.intersectsNode(c));
  }
  const selectBlocks = (first, last) => {
    const r = document.createRange();
    r.setStart(first, 0);
    r.setEnd(last, last.childNodes.length);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  };

  // ---- 指令 ----
  const setIndentClass = (el, n) => {
    for (const c of [...el.classList]) if (c.startsWith('md-ind-')) el.classList.remove(c);
    el.classList.add('md-p');
    if (n > 0) el.classList.add(`md-ind-${n}`);
  };
  function indent(dir) {
    const sel = selection();
    if (!sel) return;
    if (closestIn(sel.anchorNode, 'LI')) {
      exec(dir > 0 ? 'indent' : 'outdent');
      return;
    }
    const blocks = selectedBlocks().filter((b) => !isList(b) && b.tagName !== 'BLOCKQUOTE');
    if (blocks.length === 0) return;
    for (const b of blocks) setIndentClass(b, Math.max(0, Math.min(MAX_LEVEL, indentOf(b) + dir)));
    selectBlocks(blocks[0], blocks[blocks.length - 1]);
  }
  function quote() {
    const blocks = selectedBlocks().filter((b) => !isList(b));
    if (blocks.length === 0) return;
    const all = blocks.every((b) => b.tagName === 'BLOCKQUOTE');
    const made = [];
    for (const b of blocks) {
      if (all) {
        const hasBlocks = [...b.childNodes].some(isBlock);
        if (hasBlocks) {
          const kids = [...b.childNodes];
          b.replaceWith(...kids);
          made.push(...kids.filter((k) => k.nodeType === 1));
        } else {
          const p = document.createElement('p');
          p.className = 'md-p';
          p.append(...b.childNodes);
          b.replaceWith(p);
          made.push(p);
        }
      } else if (b.tagName !== 'BLOCKQUOTE') {
        const q = document.createElement('blockquote');
        q.className = 'md-quote';
        q.append(...b.childNodes);
        b.replaceWith(q);
        made.push(q);
      } else made.push(b);
    }
    if (made.length > 0) selectBlocks(made[0], made[made.length - 1]);
  }
  const COMMANDS = {
    bold: () => exec('bold'),
    italic: () => exec('italic'),
    bullet: () => exec('insertUnorderedList'),
    number: () => exec('insertOrderedList'),
    indent: () => indent(1),
    outdent: () => indent(-1),
    quote,
  };
  function run(id) {
    if (!COMMANDS[id]) return;
    editor.focus();
    if (!selection()) {
      const r = document.createRange();
      r.selectNodeContents(editor);
      r.collapse(false);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    }
    COMMANDS[id]();
    sync();
  }
  /** 目前游標處哪些樣式是開的（給工具列按鈕顯示按下狀態）。 */
  function state() {
    const sel = selection();
    if (!sel || !visible) return {};
    const q = (c) => {
      try {
        return document.queryCommandState(c);
      } catch {
        return false;
      }
    };
    return {
      bold: q('bold'),
      italic: q('italic'),
      bullet: !!closestIn(sel.anchorNode, 'LI') && !!closestIn(sel.anchorNode, 'UL'),
      number: !!closestIn(sel.anchorNode, 'LI') && !!closestIn(sel.anchorNode, 'OL'),
      quote: !!closestIn(sel.anchorNode, 'BLOCKQUOTE'),
    };
  }

  // ---- 輸入處理 ----
  let composing = false;
  editor.addEventListener('compositionstart', () => {
    composing = true;
  });
  editor.addEventListener('compositionend', () => {
    composing = false;
    sync();
  });
  editor.addEventListener('input', () => sync());
  editor.addEventListener('focus', () => exec('defaultParagraphSeparator', 'p'));

  /** 行首輸入「- 」「1. 」「> 」再按空白 → 轉成清單／引用。 */
  function markdownShortcut(e) {
    const sel = selection();
    if (!sel || !sel.isCollapsed || sel.anchorNode.nodeType !== 3) return false;
    const t = sel.anchorNode;
    if (closestIn(t, 'LI')) return false;
    const before = t.data.slice(0, sel.anchorOffset);
    const m = MARKER.exec(before);
    if (!m) return false;
    // 必須是這一行最前面的文字
    const prev = t.previousSibling;
    if (prev && !(t.parentNode === editor && (isBlock(prev) || prev.tagName === 'BR'))) return false;
    if (prev && t.parentNode !== editor) return false;
    e.preventDefault();
    const caret = sel.anchorOffset; // 搬動節點會讓選取範圍歸零，先記下來
    let host = t.parentNode;
    if (host === editor) {
      // 裸文字先包成段落，後面的指令才有區塊可轉
      const p = document.createElement('p');
      p.className = 'md-p';
      t.replaceWith(p);
      p.append(t);
      host = p;
    }
    t.deleteData(0, caret);
    const r = document.createRange();
    if (host.textContent === '' && !host.querySelector('br')) {
      host.replaceChildren(document.createElement('br'));
      r.setStart(host, 0);
    } else r.setStart(t, 0);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    COMMANDS[m[3] ? 'quote' : m[2] ? 'number' : 'bullet']();
    sync();
    return true;
  }

  /** 在引用裡的空行按 Enter → 跳出引用。 */
  function leaveQuote(e) {
    const sel = selection();
    if (!sel || !sel.isCollapsed) return false;
    const bq = closestIn(sel.anchorNode, 'BLOCKQUOTE');
    if (!bq) return false;
    let line = sel.anchorNode;
    while (line && line.parentNode !== bq) line = line.parentNode;
    const empty = line ? line.textContent.replace(/\u200b/g, '').trim() === '' : bq.textContent.trim() === '';
    if (!empty) return false;
    e.preventDefault();
    const p = document.createElement('p');
    p.className = 'md-p';
    p.append(document.createElement('br'));
    if (line && line !== bq && bq.childNodes.length > 1) {
      line.remove();
      bq.after(p);
    } else bq.replaceWith(p);
    const r = document.createRange();
    r.setStart(p, 0);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    sync();
    return true;
  }

  editor.addEventListener('keydown', (e) => {
    if (e.isComposing || composing || e.keyCode === 229) return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      ta.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: e.ctrlKey, metaKey: e.metaKey, bubbles: true, cancelable: true }),
      );
      return;
    }
    if (e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) markdownShortcut(e);
    else if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) leaveQuote(e);
    else if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && closestIn(selection()?.anchorNode, 'LI')) {
      e.preventDefault(); // 清單裡 Tab = 縮排；其餘維持 Tab 切換焦點，不卡住鍵盤使用者
      run('indent');
    }
  });

  // ---- 貼上／拖放：一律當純文字 ----
  const insertPlain = (text) => {
    const t = String(text ?? '').replace(/\r\n?/g, '\n');
    if (t === '') return;
    if (!exec('insertText', t)) {
      const sel = selection();
      if (!sel) return;
      const r = sel.getRangeAt(0);
      r.deleteContents();
      r.insertNode(document.createTextNode(t));
      r.collapse(false);
    }
    sync();
  };
  editor.addEventListener('paste', (e) => {
    e.preventDefault();
    insertPlain(e.clipboardData?.getData('text/plain'));
  });
  let internalDrag = false;
  editor.addEventListener('dragstart', () => {
    internalDrag = true;
  });
  editor.addEventListener('dragend', () => {
    internalDrag = false;
  });
  editor.addEventListener('drop', (e) => {
    if (internalDrag) {
      internalDrag = false;
      return; // 編輯區內拖移文字：交給瀏覽器
    }
    e.preventDefault();
    const text = e.dataTransfer?.getData('text/plain');
    if (!text) return;
    let r = null;
    if (document.caretRangeFromPoint) r = document.caretRangeFromPoint(e.clientX, e.clientY);
    else if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(e.clientX, e.clientY);
      if (p) {
        r = document.createRange();
        r.setStart(p.offsetNode, p.offset);
      }
    }
    if (r && editor.contains(r.startContainer)) {
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    }
    insertPlain(text);
  });

  // 游標移動時通知工具列更新按下狀態
  const onSel = () => {
    if (!editor.isConnected) {
      document.removeEventListener('selectionchange', onSel);
      return;
    }
    if (visible && editor.contains(getSelection()?.anchorNode ?? null)) for (const fn of listeners) fn();
  };
  document.addEventListener('selectionchange', onSel);

  /** 顯示或隱藏編輯區（隱藏＝退回純文字的 textarea）。 */
  function setVisible(v) {
    if (v === visible) return;
    visible = v;
    if (v) {
      render(ta.value);
      ta.style.display = 'none';
      editor.hidden = false;
    } else {
      editor.hidden = true;
      ta.style.display = '';
    }
  }
  editor.hidden = true;

  return { editor, setVisible, run, state, onChange, isVisible: () => visible };
}
