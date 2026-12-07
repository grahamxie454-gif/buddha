// 留言編輯區的樣式工具列（ADR 0056）。純函式回傳「編輯描述」{from,to,text,selStart,selEnd}：
// 把原文字的 [from,to) 換成 text，並把選取範圍設成 [selStart,selEnd)。瀏覽器端再用 execCommand
// 套用（這樣 Ctrl+Z 可以復原），不支援時退回 setRangeText。
import { createEditor } from './wysiwyg.js';

const LIST_PREFIX = /^([ \t\u3000]*)(?:[-*•]|\d{1,3}[.)])[ \t]+/;
const BULLET = /^[ \t\u3000]*[-*•][ \t]+/;
const NUMBER = /^[ \t\u3000]*\d{1,3}[.)][ \t]+/;
const QUOTE = /^[ \t]{0,3}>[ \t]?/;

/** 選取範圍涵蓋的整行：[lineStart, lineEnd)。 */
function lineSpan(value, s, e) {
  const from = value.lastIndexOf('\n', s - 1) + 1;
  let to = value.indexOf('\n', e > s && value[e - 1] === '\n' ? e - 1 : e);
  if (to === -1) to = value.length;
  return { from, to };
}

/** 粗體／斜體：選取文字加上或拿掉記號；沒選取時放一組記號並把游標放中間。 */
export function toggleWrap(value, s, e, mark) {
  const m = mark.length;
  const sel = value.slice(s, e);
  // 已被記號夾住（記號在選取範圍外側）→ 拿掉
  if (value.slice(s - m, s) === mark && value.slice(e, e + m) === mark && !(mark === '*' && (value[s - 2] === '*' || value[e + 1] === '*'))) {
    return { from: s - m, to: e + m, text: sel, selStart: s - m, selEnd: s - m + sel.length };
  }
  // 選取內容本身含記號 → 拿掉
  if (sel.length >= 2 * m + 1 && sel.startsWith(mark) && sel.endsWith(mark) && !(mark === '*' && sel.startsWith('**'))) {
    const inner = sel.slice(m, sel.length - m);
    return { from: s, to: e, text: inner, selStart: s, selEnd: s + inner.length };
  }
  if (sel === '') {
    return { from: s, to: e, text: mark + mark, selStart: s + m, selEnd: s + m };
  }
  // 記號貼著空白會失效：把前後空白留在外面
  const lead = /^\s*/.exec(sel)[0].length;
  const trail = /\s*$/.exec(sel)[0].length;
  const core = sel.slice(lead, sel.length - trail);
  if (core === '') return { from: s, to: e, text: mark + mark, selStart: s + m, selEnd: s + m };
  const text = sel.slice(0, lead) + mark + core + mark + sel.slice(sel.length - trail);
  return { from: s, to: e, text, selStart: s + lead + m, selEnd: s + lead + m + core.length };
}

function mapLines(value, s, e, fn) {
  const { from, to } = lineSpan(value, s, e);
  const lines = value.slice(from, to).split('\n');
  const out = fn(lines);
  const text = out.join('\n');
  return { from, to, text, selStart: from, selEnd: from + text.length };
}

/** 項目符號：選到的每一行加上「- 」；全部都已是項目就拿掉。 */
export function toggleBullet(value, s, e) {
  return mapLines(value, s, e, (lines) => {
    const real = lines.filter((l) => l.trim() !== '');
    const all = real.length > 0 && real.every((l) => BULLET.test(l));
    return lines.map((l) => {
      if (l.trim() === '') return l;
      if (all) return l.replace(BULLET, (m) => /^[ \t\u3000]*/.exec(m)[0]);
      const ind = /^[ \t\u3000]*/.exec(l)[0];
      return `${ind}- ${l.replace(LIST_PREFIX, '').replace(/^[ \t\u3000]*/, '')}`;
    });
  });
}

/** 編號：選到的每一行加上「1. 2. 3.」（同縮排層級各自遞增）；全部都已是編號就拿掉。 */
export function toggleNumber(value, s, e) {
  return mapLines(value, s, e, (lines) => {
    const real = lines.filter((l) => l.trim() !== '');
    const all = real.length > 0 && real.every((l) => NUMBER.test(l));
    const counters = new Map();
    return lines.map((l) => {
      if (l.trim() === '') return l;
      const ind = /^[ \t\u3000]*/.exec(l)[0];
      if (all) return l.replace(NUMBER, ind);
      const n = (counters.get(ind) ?? 0) + 1;
      counters.set(ind, n);
      return `${ind}${n}. ${l.replace(LIST_PREFIX, '').replace(/^[ \t\u3000]*/, '')}`;
    });
  });
}

/** 引用：選到的每一行加上「> 」；全部都已是引用就拿掉。 */
export function toggleQuote(value, s, e) {
  return mapLines(value, s, e, (lines) => {
    const real = lines.filter((l) => l.trim() !== '');
    const all = real.length > 0 && real.every((l) => QUOTE.test(l));
    return lines.map((l) => {
      if (l.trim() === '') return l;
      return all ? l.replace(QUOTE, '') : `> ${l}`;
    });
  });
}

/** 縮排／減少縮排：選到的每一行前面加（或拿掉）兩個空白。 */
export function shiftIndent(value, s, e, dir) {
  return mapLines(value, s, e, (lines) =>
    lines.map((l) => {
      if (dir > 0) return l.trim() === '' ? l : `  ${l}`;
      if (l.startsWith('\t')) return l.slice(1);
      if (l.startsWith('\u3000')) return l.slice(1);
      if (l.startsWith('  ')) return l.slice(2);
      if (l.startsWith(' ')) return l.slice(1);
      return l;
    }),
  );
}

const TOOLS = [
  { id: 'bold', label: '粗體', title: '粗體（Ctrl+B）', cls: 'md-b', run: (v, s, e) => toggleWrap(v, s, e, '**') },
  { id: 'italic', label: '斜體', title: '斜體（Ctrl+I）', cls: 'md-i', run: (v, s, e) => toggleWrap(v, s, e, '*') },
  { id: 'bullet', label: '項目', title: '項目符號', run: toggleBullet },
  { id: 'number', label: '編號', title: '編號清單', run: toggleNumber },
  { id: 'outdent', label: '減縮排', title: '減少縮排', run: (v, s, e) => shiftIndent(v, s, e, -1) },
  { id: 'indent', label: '加縮排', title: '增加縮排', run: (v, s, e) => shiftIndent(v, s, e, 1) },
  { id: 'quote', label: '引用', title: '引用', run: toggleQuote },
];

// 工具列圖示：24×24、描邊、currentColor（與 views/components/icons.ts 同風格）。
const ICONS = {
  bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7z"/><path d="M7 12h7a3.5 3.5 0 0 1 0 7H7z"/>',
  italic: '<path d="M10 5h8"/><path d="M6 19h8"/><path d="M15 5 9 19"/>',
  bullet:
    '<path d="M9 6h11"/><path d="M9 12h11"/><path d="M9 18h11"/><circle cx="4.5" cy="6" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/>',
  number:
    '<path d="M10 6h10"/><path d="M10 12h10"/><path d="M10 18h10"/><path d="M4 5l1.5-1v4.5"/><path d="M3.5 14.5c0-1 .8-1.5 1.6-1.5s1.4.5 1.4 1.3c0 .8-.6 1.2-2.9 3.2H6.7"/>',
  outdent: '<path d="M3 5h18"/><path d="M13 10h8"/><path d="M13 14h8"/><path d="M3 19h18"/><path d="M8 9l-4 3 4 3z"/>',
  indent: '<path d="M3 5h18"/><path d="M13 10h8"/><path d="M13 14h8"/><path d="M3 19h18"/><path d="M4 9l4 3-4 3z"/>',
  quote:
    '<path d="M10 8H6a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h3v1.5A2.5 2.5 0 0 1 6.5 18"/><path d="M19 8h-4a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h3v1.5a2.5 2.5 0 0 1-2.5 2.5"/>',
};
const SVG_NS = 'http://www.w3.org/2000/svg';
function toolIcon(id) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[id] ?? '';
  return svg;
}

function apply(ta, edit) {
  ta.focus();
  ta.setSelectionRange(edit.from, edit.to);
  let ok;
  try {
    ok = document.execCommand('insertText', false, edit.text);
  } catch {
    ok = false;
  }
  if (!ok || ta.value.slice(edit.from, edit.from + edit.text.length) !== edit.text) {
    ta.setRangeText(edit.text, edit.from, edit.to, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
  ta.setSelectionRange(edit.selStart, edit.selEnd);
}

const PLAIN_KEY = 'buddha.cm.plain';
const readPlain = () => {
  try {
    return localStorage.getItem(PLAIN_KEY) === '1';
  } catch {
    return false;
  }
};
const savePlain = (on) => {
  try {
    localStorage.setItem(PLAIN_KEY, on ? '1' : '0');
  } catch {
    // 略過
  }
};

/**
 * 在 textarea 上方加一列樣式按鈕；預設把 textarea 換成所見即所得編輯區（wysiwyg.js），
 * 「純文字」開關可退回直接編輯 Markdown 標記。回傳工具列元素。
 */
export function attachToolbar(ta) {
  const bar = document.createElement('div');
  bar.className = 'md-toolbar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', '文字樣式');
  let visual = null;
  try {
    visual = createEditor(ta);
  } catch {
    visual = null; // 瀏覽器不支援就維持純文字
  }
  const run = (tool) => {
    if (visual?.isVisible()) visual.run(tool.id);
    else apply(ta, tool.run(ta.value, ta.selectionStart, ta.selectionEnd));
  };
  const buttons = new Map();
  for (const t of TOOLS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `btn btn-small md-tool ${t.cls ?? ''}`.trim();
    b.append(toolIcon(t.id));
    b.setAttribute('aria-label', t.label);
    b.title = t.title;
    b.addEventListener('mousedown', (e) => e.preventDefault()); // 不搶走輸入框的焦點與選取
    b.addEventListener('click', () => run(t));
    buttons.set(t.id, b);
    bar.append(b);
  }
  ta.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const tool = k === 'b' ? TOOLS[0] : k === 'i' ? TOOLS[1] : null;
    if (!tool) return;
    e.preventDefault();
    run(tool);
  });
  if (visual) {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'btn btn-small md-mode';
    toggle.title = '切換成純文字：直接看到並編輯 **粗體**、- 項目 等標記';
    toggle.addEventListener('mousedown', (e) => e.preventDefault());
    const paint = () => {
      const plain = !visual.isVisible();
      toggle.textContent = '純文字';
      toggle.setAttribute('aria-pressed', String(plain));
      toggle.classList.toggle('is-on', plain);
      for (const [id, b] of buttons) {
        b.classList.remove('is-on');
        b.removeAttribute('aria-pressed');
        if (!plain && ['bold', 'italic', 'bullet', 'number', 'quote'].includes(id)) {
          const on = !!visual.state()[id];
          b.classList.toggle('is-on', on);
          b.setAttribute('aria-pressed', String(on));
        }
      }
    };
    visual.onChange(paint);
    toggle.addEventListener('click', () => {
      const plain = visual.isVisible(); // 目前是所見即所得 → 切到純文字
      visual.setVisible(!plain);
      savePlain(plain);
      paint();
      ta.focus();
    });
    bar.append(toggle);
    visual.setVisible(!readPlain());
    paint();
  }
  ta.before(bar);
  return bar;
}
