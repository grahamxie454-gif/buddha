// 留言編輯區的樣式工具列（ADR 0056）。純函式回傳「編輯描述」{from,to,text,selStart,selEnd}：
// 把原文字的 [from,to) 換成 text，並把選取範圍設成 [selStart,selEnd)。瀏覽器端再用 execCommand
// 套用（這樣 Ctrl+Z 可以復原），不支援時退回 setRangeText。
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
  { id: 'bullet', label: '項目', title: '項目符號（- ）', run: toggleBullet },
  { id: 'number', label: '編號', title: '編號（1. 2. 3.）', run: toggleNumber },
  { id: 'outdent', label: '減縮排', title: '減少縮排', run: (v, s, e) => shiftIndent(v, s, e, -1) },
  { id: 'indent', label: '加縮排', title: '增加縮排', run: (v, s, e) => shiftIndent(v, s, e, 1) },
  { id: 'quote', label: '引用', title: '引用（> ）', run: toggleQuote },
];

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

/** 在 textarea 上方加一列樣式按鈕；回傳工具列元素。 */
export function attachToolbar(ta) {
  const bar = document.createElement('div');
  bar.className = 'md-toolbar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', '文字樣式');
  const run = (tool) => apply(ta, tool.run(ta.value, ta.selectionStart, ta.selectionEnd));
  for (const t of TOOLS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `btn btn-small md-tool ${t.cls ?? ''}`.trim();
    b.textContent = t.label;
    b.title = t.title;
    b.addEventListener('mousedown', (e) => e.preventDefault()); // 不搶走輸入框的焦點與選取
    b.addEventListener('click', () => run(t));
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
  ta.before(bar);
  return bar;
}
