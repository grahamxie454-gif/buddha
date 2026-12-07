// 原文逐句留言（ADR 0053）與整段留言（ADR 0054，取代舊的個人筆記）。
// 點左欄原文一句，右欄「留言」分頁顯示那一句的留言；沒選句子時列出全段的留言（整段在最前、其後依句序）；
// 輸入框隨時可用，可選「這一句」或「整段」。留言內容是簡易 Markdown（ADR 0056），一律用 createElement 建 DOM（mdToDom），不經 innerHTML。
import { parseHash } from './hashstate.js';
import { mdToDom } from './md.js';
import { attachToolbar } from './mdedit.js';
import { request } from './request.js';

const taipei = (iso) =>
  new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
const count = (s) => [...s].length;
const VIS = { private: '私人', class: '同班級', public: '完全公開' };
const VIS_KEY = 'buddha:comment-vis';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(label, cls, onClick) {
  const b = el('button', `btn btn-small ${cls ?? ''}`.trim(), label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

export function initComments() {
  const root = document.getElementById('comments-root');
  const left = document.getElementById('yuanwen-content');
  if (!root || !left) return;
  const { scripture, segment, class: className } = root.dataset;
  const max = Number(root.dataset.max);
  const listEl = root.querySelector('.cm-list');
  const statusEl = root.querySelector('.cm-status');
  const focusBox = root.querySelector('.cm-focus');
  const quoteEl = root.querySelector('.cm-quote');
  const form = root.querySelector('.cm-form');
  const input = form.querySelector('.cm-input');
  attachToolbar(input);
  const counter = form.querySelector('.note-counter');
  const save = form.querySelector('.cm-save');
  const errorBox = form.querySelector('.cm-error');
  const tabCount = document.getElementById('comments-count');

  let all = [];
  let focus = null; // 目前選的句序號
  let busy = false;
  let userPickedTarget = false; // 使用者自己選過「寫在哪裡」就不再被點句子蓋掉

  // ---- 同班級選項 ----
  const classRadio = form.querySelector('input[value="class"]');
  if (className) form.querySelector('.cm-class-name').textContent = `（${className}）`;
  else {
    classRadio.disabled = true;
    form.querySelector('.cm-class-name').textContent = '（你目前不屬於任何班級）';
  }
  const radios = [...form.querySelectorAll('input[name="cm-vis"]')];
  try {
    const last = localStorage.getItem(VIS_KEY);
    const r = radios.find((x) => x.value === last && !x.disabled);
    if (r) r.checked = true;
  } catch {
    // 略過
  }
  const sentenceRadio = form.querySelector('input[name="cm-target"][value="sentence"]');
  const wholeRadio = form.querySelector('input[name="cm-target"][value="whole"]');
  for (const r of [sentenceRadio, wholeRadio]) {
    r.addEventListener('change', () => {
      userPickedTarget = true;
    });
  }
  const chosenVis = () => radios.find((r) => r.checked)?.value ?? 'private';

  // ---- 原文句子 ----
  const fragments = (n) => [...left.querySelectorAll(`.sn[data-n="${n}"]`)];
  const sentenceText = (n) =>
    fragments(n)
      .map((f) => f.textContent)
      .join('')
      .replace(/\s+/g, '')
      .slice(0, 40);

  function markSentences() {
    for (const e of left.querySelectorAll('.sn.has-cc')) {
      e.classList.remove('has-cc');
      e.removeAttribute('data-cc');
    }
    const counts = new Map();
    for (const c of all) if (!c.deleted) counts.set(c.n, (counts.get(c.n) ?? 0) + 1);
    for (const [n, k] of counts) {
      if (n === null) continue; // 整段留言不標在句子上
      const frags = fragments(n);
      const last = frags[frags.length - 1];
      if (!last) continue;
      last.classList.add('has-cc');
      last.dataset.cc = String(k);
    }
    if (tabCount) {
      const total = [...counts.values()].reduce((a, b) => a + b, 0);
      tabCount.querySelector('.n').textContent = String(total);
      tabCount.hidden = total === 0;
    }
  }

  // ---- 畫面 ----
  function commentItem(c, { reply = false } = {}) {
    const li = el('li', `cm-item${reply ? ' cm-reply' : ''}${c.hidden ? ' is-hidden' : ''}`);
    li.dataset.commentId = String(c.id);
    const meta = el('p', 'cm-meta');
    meta.append(el('strong', 'cm-author', c.author));
    if (c.mine) meta.append(el('span', 'tag', '我'));
    const time = el('time', 'cm-time', taipei(c.createdAt));
    time.setAttribute('datetime', c.createdAt);
    meta.append(' ', time);
    if (!reply) {
      const v = el('span', 'tag', c.visibility === 'class' && c.className ? c.className : VIS[c.visibility]);
      meta.append(' ', v);
    }
    if (c.edited) meta.append(el('span', 'cm-edited', '（已編輯）'));
    li.append(meta);

    if (c.deleted) {
      li.append(el('p', 'cm-gone', '（這則留言已被作者刪除）'));
    } else if (c.hidden && !c.body) {
      li.append(el('p', 'cm-gone', '此留言已被隱藏'));
    } else {
      if (c.hidden) {
        const why = el('p', 'cm-hidden-note');
        why.textContent = `已隱藏（只有你和管理者看得到）：${c.hiddenReason ?? ''}${c.hiddenBy ? `\u3000— ${c.hiddenBy}` : ''}`;
        li.append(why);
      }
      const bodyEl = el('div', 'cm-body');
      bodyEl.append(mdToDom(c.body));
      li.append(bodyEl);
    }

    const actions = el('div', 'cm-actions');
    if (!reply && c.visibility !== 'private' && !c.deleted) {
      actions.append(button('回覆', 'cm-reply-btn', () => openReply(li, c)));
    }
    if (c.mine && !c.deleted) {
      actions.append(button('編輯', '', () => openEdit(li, c)));
      actions.append(button('刪除', '', () => askDelete(li, c, actions)));
    }
    if (c.canManage && !c.deleted) {
      if (c.hidden) actions.append(button('取消隱藏', '', () => unhide(c, li)));
      else actions.append(button('隱藏', '', () => openHide(li, c)));
    }
    if (actions.children.length > 0) li.append(actions);
    const err = el('p', 'note-error cm-item-error');
    err.setAttribute('role', 'alert');
    err.hidden = true;
    li.append(err);
    return li;
  }

  function threadList(top) {
    const ul = el('ul', 'cm-thread');
    for (const c of top) {
      const li = commentItem(c);
      const replies = all.filter((r) => r.parentId === c.id);
      if (replies.length > 0) {
        const ru = el('ul', 'cm-replies');
        for (const r of replies) ru.append(commentItem(r, { reply: true }));
        li.append(ru);
      }
      ul.append(li);
    }
    return ul;
  }

  function render() {
    listEl.replaceChildren();
    focusBox.hidden = focus === null;
    sentenceRadio.disabled = focus === null;
    if (focus === null) wholeRadio.checked = true;
    else if (!userPickedTarget) sentenceRadio.checked = true;
    const tops = all.filter((c) => c.parentId === null);
    if (focus !== null) {
      quoteEl.textContent = `第 ${focus} 句：「${sentenceText(focus)}…」`;
      const mine = tops.filter((c) => c.n === focus);
      statusEl.textContent = mine.length === 0 ? '這一句還沒有留言，你可以寫第一則。' : '';
      if (mine.length > 0) listEl.append(threadList(mine));
      updateForm();
      return;
    }
    if (tops.length === 0) {
      statusEl.textContent = '這一段還沒有留言。點選一句原文，或選「整段」，就可以開始留言。';
      updateForm();
      return;
    }
    statusEl.textContent = '';
    const byN = new Map();
    for (const c of tops) {
      if (!byN.has(c.n)) byN.set(c.n, []);
      byN.get(c.n).push(c);
    }
    for (const [n, group] of byN) {
      const sec = el('section', 'cm-group');
      const head = el('h3', 'cm-group-head');
      if (n === null) {
        head.textContent = '整段';
        sec.append(head, threadList(group));
        listEl.append(sec);
        continue;
      }
      const jump = button(`第 ${n} 句：「${sentenceText(n) || group[0].excerpt.slice(0, 40)}…」`, 'cm-jump', () =>
        gotoSentence(n),
      );
      head.append(jump);
      sec.append(head, threadList(group));
      listEl.append(sec);
    }
    updateForm();
  }

  async function load() {
    try {
      const r = await request(
        'GET',
        `/api/comments?scripture=${encodeURIComponent(scripture)}&segment=${encodeURIComponent(segment)}`,
      );
      all = r.comments;
    } catch (err) {
      statusEl.textContent = `留言載入失敗：${err.message}`;
      return;
    }
    markSentences();
    render();
  }

  function gotoSentence(n) {
    const f = fragments(n)[0];
    if (!f) return;
    f.click(); // 交給既有的逐句功能處理標亮；再由 track 同步到這裡
    f.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    setFocus(n);
  }

  function setFocus(n) {
    if (focus === n) return;
    focus = n;
    userPickedTarget = false;
    render();
  }

  // ---- 表單（新增） ----
  function updateForm() {
    const n = count(input.value);
    const over = n > max;
    counter.textContent = over ? `已超過 ${n - max} 字，請刪減後再送出` : `還可輸入 ${max - n} 字`;
    counter.classList.toggle('is-over', over);
    save.disabled = busy || over || input.value.trim() === '';
  }
  input.addEventListener('input', updateForm);
  input.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (save.disabled) return;
    busy = true;
    errorBox.hidden = true;
    updateForm();
    try {
      const vis = chosenVis();
      const whole = focus === null || wholeRadio.checked;
      await request('POST', '/api/comments', {
        scripture,
        segment,
        n: whole ? null : focus,
        body: input.value,
        visibility: vis,
      });
      try {
        localStorage.setItem(VIS_KEY, vis);
      } catch {
        // 略過
      }
      input.value = '';
      // 整段留言要在全段清單才看得到：從單句檢視回到全段
      if (whole && focus !== null) {
        focus = null;
        userPickedTarget = false;
      }
      await load();
    } catch (err) {
      errorBox.textContent = `送出失敗：${err.message}`;
      errorBox.hidden = false;
    } finally {
      busy = false;
      updateForm();
    }
  });

  // ---- 每則的操作 ----
  const itemError = (li) => li.querySelector(':scope > .cm-item-error');
  const fail = (li, err, verb) => {
    const box = itemError(li);
    box.textContent = `${verb}失敗：${err.message}`;
    box.hidden = false;
  };

  /** 在某則下面開一個小表單（回覆／編輯／隱藏共用）。 */
  function inlineForm(li, { label, initial = '', multiline = true, submitLabel, onSubmit, maxLen }) {
    li.querySelector(':scope > .cm-inline')?.remove();
    const f = el('form', 'cm-inline');
    const id = `cm-in-${Math.random().toString(36).slice(2, 8)}`;
    const lab = el('label', 'note-label', label);
    lab.htmlFor = id;
    const field = multiline ? el('textarea', 'note-input') : el('input', 'cm-reason');
    field.id = id;
    if (multiline) field.rows = 3;
    else field.type = 'text';
    field.value = initial;
    if (maxLen) field.maxLength = maxLen;
    const ok = el('button', 'btn btn-gold btn-small', submitLabel);
    ok.type = 'submit';
    const cancel = button('取消', '', () => f.remove());
    f.append(lab, field, el('div', 'cm-inline-actions'));
    if (multiline) attachToolbar(field);
    f.lastChild.append(ok, cancel);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (field.value.trim() === '') return;
      ok.disabled = true;
      itemError(li).hidden = true;
      try {
        await onSubmit(field.value);
        await load();
      } catch (err) {
        ok.disabled = false;
        fail(li, err, submitLabel);
      }
    });
    li.insertBefore(f, itemError(li));
    field.focus();
  }

  const openReply = (li, c) =>
    inlineForm(li, {
      label: '回覆',
      submitLabel: '送出回覆',
      onSubmit: (body) => request('POST', `/api/comments/${c.id}/replies`, { body }),
    });
  const openEdit = (li, c) =>
    inlineForm(li, {
      label: '編輯留言',
      initial: c.body,
      submitLabel: '儲存修改',
      onSubmit: (body) => request('PATCH', `/api/comments/${c.id}`, { body }),
    });
  const openHide = (li, c) =>
    inlineForm(li, {
      label: '隱藏原因（作者與管理者看得到）',
      multiline: false,
      maxLen: 200,
      submitLabel: '確定隱藏',
      onSubmit: (reason) => request('POST', `/api/comments/${c.id}/hide`, { reason }),
    });
  async function unhide(c, li) {
    try {
      await request('POST', `/api/comments/${c.id}/unhide`, {});
      await load();
    } catch (err) {
      fail(li, err, '取消隱藏');
    }
  }
  function askDelete(li, c, actions) {
    const original = [...actions.childNodes];
    const ask = el('span', 'note-confirm', '確定要刪除這則留言？');
    const yes = button('確定刪除', '', async () => {
      yes.disabled = true;
      try {
        await request('DELETE', `/api/comments/${c.id}`);
        await load();
      } catch (err) {
        yes.disabled = false;
        fail(li, err, '刪除');
      }
    });
    const no = button('取消', '', () => actions.replaceChildren(...original));
    actions.replaceChildren(ask, yes, no);
    yes.focus();
  }

  root.querySelector('.cm-all').addEventListener('click', () => {
    focus = null;
    render();
  });

  // ---- 追蹤點到哪一句 ----
  // 其他模組（逐句對應、講記）處理完點擊後再判斷：再點同一句、而且沒有任何標記，就是取消選取。
  const domSelectedN = () => {
    const e = left.querySelector('.sent.is-selected, .sn.is-lect-sel');
    return e ? Number(e.dataset.s ?? e.dataset.n) : null;
  };
  function track(e) {
    const t = e.target instanceof Element ? e.target.closest('.sn[data-n]') : null;
    if (!t) return;
    if (t.dataset.outline) {
      focus = null;
      render();
      return;
    }
    const sel = getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim() !== '') return;
    const prev = focus;
    setTimeout(() => {
      const n = Number(t.dataset.n);
      if (domSelectedN() === null && prev === n) {
        focus = null;
        render();
      } else setFocus(n);
    }, 0);
  }
  left.addEventListener('click', track);
  left.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') track(e);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || focus === null) return;
    const t = e.target;
    if (t instanceof Element && t.closest('input, textarea, select, [contenteditable="true"]')) return;
    setTimeout(() => {
      if (!/[#&]s=\d+/.test(location.hash)) {
        focus = null;
        render();
      }
    }, 0);
  });
  addEventListener('hashchange', () => {
    const s = parseHash().s;
    if (s === null) {
      if (focus !== null) {
        focus = null;
        render();
      }
    } else if (s !== focus && fragments(s).length > 0) setFocus(s);
  });

  // 起始：網址帶 s= 就先選那一句
  const s0 = parseHash().s;
  if (s0 !== null && fragments(s0).length > 0) focus = s0;
  updateForm();
  load();
}
