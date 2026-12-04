import type { NoteRow } from '../../db/queries/notes.js';
import { formatTaipei, NOTE_MAX_CHARS } from '../../services/notes.js';
import { esc, html, raw, type Raw } from '../html.js';

const MAX_TEXT = NOTE_MAX_CHARS.toLocaleString('en-US');

/** 一則筆記。內容以 esc() 跳脫後放進 white-space: pre-wrap 的容器（保留換行，不當成 HTML）。 */
function noteItem(n: {
  id: number | string;
  body: string;
  createdAt: Date | null;
  edited: boolean;
}): Raw {
  // 內容區不可含多餘空白（pre-wrap），所以這一段以字串組出，不交給 html`` 排版
  const body = raw(`<div class="note-body">${esc(n.body)}</div>`);
  const time = n.createdAt
    ? html`<time class="note-time" datetime="${n.createdAt.toISOString()}"
        >${formatTaipei(n.createdAt)}</time
      >`
    : html`<time class="note-time"></time>`;
  return html`<li class="note" data-note-id="${n.id}">
    ${body}
    <p class="note-meta">
      ${time}<span class="note-edited" ${n.edited ? '' : html`hidden`}>（已編輯）</span>
    </p>
    <p class="note-error note-item-error" role="alert" hidden></p>
    <div class="note-actions">
      <button type="button" class="btn btn-small note-edit">編輯</button>
      <button type="button" class="btn btn-small note-delete">刪除</button>
    </div>
  </li>`;
}

/** 輸入表單（新增與編輯共用；編輯用的版本放在 <template>，由 notes.js 複製）。 */
function noteForm(opts: {
  kind: 'new' | 'edit';
  inputId: string;
  label: string;
  saveLabel: string;
}): Raw {
  return html`<form
    class="note-form note-form--${opts.kind}"
    data-max="${NOTE_MAX_CHARS}"
    novalidate
  >
    <label for="${opts.inputId}" class="note-label">${opts.label}</label>
    <textarea
      id="${opts.inputId}"
      class="note-input"
      name="body"
      rows="${opts.kind === 'new' ? 5 : 6}"
      autocomplete="off"
      spellcheck="false"
      aria-describedby="${opts.inputId}-count"
      ${opts.kind === 'new' ? html`placeholder="寫下這一段的心得、問題或提醒…"` : ''}
    ></textarea>
    <p class="note-counter" id="${opts.inputId}-count">還可輸入 ${MAX_TEXT} 字</p>
    <p class="note-error" role="alert" hidden></p>
    <div class="note-form-actions">
      <button type="submit" class="btn btn-gold note-save" disabled>${opts.saveLabel}</button>
      ${opts.kind === 'edit' ? html`<button type="button" class="btn note-cancel">取消</button>` : ''}
    </div>
  </form>`;
}

/**
 * 段落頁右欄的「我的筆記」面板（登入者才會產生；訪客的 HTML 完全沒有這一段）。
 * 清單由伺服器輸出，重新整理或換裝置都在；新增、編輯、刪除由 /static/js/notes.js 以 fetch 完成。
 */
export function notesPanel(d: { scripture: string; segId: string; notes: NoteRow[] }): Raw {
  return html`<div
    class="notes"
    id="notes-root"
    data-scripture="${d.scripture}"
    data-segment="${d.segId}"
  >
    <p class="notes-hint">這裡的筆記只有你自己看得到，換裝置登入也在。</p>
    ${noteForm({ kind: 'new', inputId: 'note-new', label: '新增筆記', saveLabel: '儲存筆記' })}
    <p class="empty notes-empty" ${d.notes.length > 0 ? html`hidden` : ''}>這一段還沒有筆記</p>
    <ul class="note-list" aria-label="這一段的筆記">
      ${d.notes.map((n) =>
        noteItem({
          id: n.id,
          body: n.body,
          createdAt: n.createdAt,
          edited: n.updatedAt.getTime() - n.createdAt.getTime() > 0,
        }),
      )}
    </ul>
    <template id="note-template"
      >${noteItem({ id: '', body: '', createdAt: null, edited: false })}</template
    >
    <template id="note-edit-template"
      >${noteForm({ kind: 'edit', inputId: 'note-edit', label: '編輯筆記', saveLabel: '儲存修改' })}</template
    >
    <noscript><p class="notice-box">寫筆記需要開啟瀏覽器的 JavaScript。</p></noscript>
  </div>`;
}
