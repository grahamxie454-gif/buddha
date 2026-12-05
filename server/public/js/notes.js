// 「我的筆記」：新增、編輯、刪除。清單由伺服器輸出（重新整理與換裝置都在），
// 這裡只負責互動；筆記內容一律以 textContent 寫入，不當成 HTML。
const csrf = () => document.querySelector('meta[name="csrf-token"]')?.content ?? '';
const fmt = (n) => n.toLocaleString('en-US');
const count = (s) => [...s].length;
const taipei = (iso) =>
  new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');

/** 送出請求；失敗時丟出帶 message 與 retryable 的 Error（重試只對網路、伺服器與登入逾時有意義）。 */
export async function request(method, url, payload) {
  let res;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        'X-CSRF-Token': csrf(),
        ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
  } catch {
    throw Object.assign(new Error('連線失敗，請檢查網路後再試。'), { retryable: true });
  }
  if (res.ok) return res.status === 204 ? null : res.json();
  let message = '';
  try {
    message = (await res.json()).error ?? '';
  } catch {
    // 不是 JSON（例如代理伺服器的錯誤頁）
  }
  if (res.status === 401) message = '登入已逾時，請在另一個分頁重新登入後再試。';
  else if (res.status === 403) message = '安全檢查失敗，請重新整理頁面後再試（內容請先複製保存）。';
  const retryable = res.status === 401 || res.status === 429 || res.status >= 500;
  if (!message || res.status >= 500) message = '伺服器暫時無法處理，請稍後再試。';
  throw Object.assign(new Error(message), { retryable });
}

/** 在錯誤區顯示訊息；可重試時附「重試」鈕。輸入框的內容不動。 */
function showError(box, err, retry, verb = '儲存') {
  box.textContent = '';
  const text = document.createElement('span');
  text.textContent = `${verb}失敗：${err.message}`;
  box.append(text);
  if (err.retryable && retry) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-small note-retry';
    b.textContent = '重試';
    b.addEventListener('click', retry);
    box.append(' ', b);
  }
  box.hidden = false;
}

/** 表單：字數剩餘、儲存鈕狀態、送出與錯誤顯示。submit(body) 成功就算完成。 */
function wireForm(form, submit) {
  const input = form.querySelector('textarea');
  const counter = form.querySelector('.note-counter');
  const save = form.querySelector('.note-save');
  const error = form.querySelector('.note-error');
  const max = Number(form.dataset.max);
  let busy = false;

  const update = () => {
    const n = count(input.value);
    const over = n > max;
    counter.textContent = over
      ? `已超過 ${fmt(n - max)} 字，請刪減後再儲存`
      : `還可輸入 ${fmt(max - n)} 字`;
    counter.classList.toggle('is-over', over);
    save.disabled = busy || over || input.value.trim() === '';
  };
  const run = async () => {
    if (save.disabled) return;
    busy = true;
    form.setAttribute('aria-busy', 'true');
    error.hidden = true;
    update();
    const sent = input.value;
    input.readOnly = true;
    try {
      await submit(sent);
    } catch (err) {
      showError(error, err, run);
    } finally {
      busy = false;
      input.readOnly = false;
      form.removeAttribute('aria-busy');
      update();
    }
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    run();
  });
  input.addEventListener('input', update);
  input.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      run();
    }
  });
  // 窄螢幕：鍵盤彈出後把輸入框捲回可見範圍
  input.addEventListener('focus', () => {
    if (matchMedia('(max-width: 900px)').matches) {
      setTimeout(() => input.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300);
    }
  });
  update();
  return {
    input,
    reset() {
      input.value = '';
      error.hidden = true;
      update();
    },
  };
}

export function initNotes() {
  const root = document.getElementById('notes-root');
  if (!root) return;
  const { scripture, segment } = root.dataset;
  const list = root.querySelector('.note-list');
  const empty = root.querySelector('.notes-empty');
  const tpl = root.querySelector('#note-template');
  const editTpl = root.querySelector('#note-edit-template');
  const tabCount = document.getElementById('notes-count');

  const sync = () => {
    const n = list.children.length;
    empty.hidden = n > 0;
    if (tabCount) {
      tabCount.querySelector('.n').textContent = String(n);
      tabCount.hidden = n === 0;
    }
  };

  const fill = (li, note) => {
    li.dataset.noteId = String(note.id);
    li.querySelector('.note-body').textContent = note.body;
    const time = li.querySelector('.note-time');
    time.textContent = taipei(note.createdAt);
    time.setAttribute('datetime', note.createdAt);
    li.querySelector('.note-edited').hidden = Date.parse(note.updatedAt) - Date.parse(note.createdAt) <= 0;
  };

  const newForm = root.querySelector('.note-form--new');
  const composer = wireForm(newForm, async (body) => {
    const note = await request('POST', '/api/notes', { scripture, segment, body });
    const li = tpl.content.firstElementChild.cloneNode(true);
    fill(li, note);
    list.prepend(li);
    composer.reset();
    sync();
    composer.input.focus();
  });

  function startEdit(li) {
    if (li.classList.contains('is-editing')) return;
    const id = li.dataset.noteId;
    const view = li.querySelector('.note-body');
    const form = editTpl.content.firstElementChild.cloneNode(true);
    const inputId = `note-edit-${id}`;
    form.querySelector('textarea').id = inputId;
    form.querySelector('textarea').setAttribute('aria-describedby', `${inputId}-count`);
    form.querySelector('label').htmlFor = inputId;
    form.querySelector('.note-counter').id = `${inputId}-count`;
    const close = () => {
      form.remove();
      view.hidden = false;
      li.classList.remove('is-editing');
      li.querySelector('.note-edit').focus();
    };
    const editor = wireForm(form, async (body) => {
      const note = await request('PATCH', `/api/notes/${id}`, { body });
      fill(li, note);
      close();
    });
    editor.input.value = view.textContent;
    editor.input.dispatchEvent(new Event('input'));
    form.querySelector('.note-cancel').addEventListener('click', close);
    li.classList.add('is-editing');
    view.hidden = true;
    li.querySelector('.note-meta').after(form);
    editor.input.focus();
  }

  function askDelete(li) {
    const actions = li.querySelector('.note-actions');
    const error = li.querySelector(':scope > .note-item-error');
    const original = [...actions.childNodes];
    const restore = () => {
      actions.replaceChildren(...original);
      actions.querySelector('.note-delete').focus();
    };
    const ask = document.createElement('span');
    ask.className = 'note-confirm';
    ask.textContent = '確定要刪除這則筆記？';
    const yes = document.createElement('button');
    yes.type = 'button';
    yes.className = 'btn btn-small note-confirm-yes';
    yes.textContent = '確定刪除';
    const no = document.createElement('button');
    no.type = 'button';
    no.className = 'btn btn-small';
    no.textContent = '取消';
    no.addEventListener('click', () => {
      error.hidden = true;
      restore();
    });
    const doDelete = async () => {
      yes.disabled = true;
      error.hidden = true;
      try {
        await request('DELETE', `/api/notes/${li.dataset.noteId}`);
        li.remove();
        sync();
        composer.input.focus();
      } catch (err) {
        yes.disabled = false;
        showError(error, err, doDelete, '刪除');
      }
    };
    yes.addEventListener('click', doDelete);
    actions.replaceChildren(ask, yes, no);
    yes.focus();
  }

  list.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('button') : null;
    const li = btn?.closest('.note');
    if (!btn || !li) return;
    if (btn.classList.contains('note-edit')) startEdit(li);
    else if (btn.classList.contains('note-delete')) askDelete(li);
  });
  sync();
}
