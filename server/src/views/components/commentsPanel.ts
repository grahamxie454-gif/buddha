import { COMMENT_MAX_CHARS } from '../../services/comments.js';
import { html, type Raw } from '../html.js';

/**
 * 段落頁右欄的「留言」面板（登入者才會產生；ADR 0053）。
 * 這裡只輸出骨架；留言清單與表單由 /static/js/comments.js 取得 /api/comments 後以 textContent 畫出，
 * 所以留言內容不會被當成 HTML。
 */
export function commentsPanel(d: {
  scripture: string;
  segId: string;
  /** 目前所在的班級名稱；沒有班級則為 null（不能選「同班級」） */
  className: string | null;
}): Raw {
  return html`<div
    class="comments"
    id="comments-root"
    data-scripture="${d.scripture}"
    data-segment="${d.segId}"
    data-class="${d.className ?? ''}"
    data-max="${COMMENT_MAX_CHARS}"
  >
    <p class="cm-hint">
      點選左邊的一句原文，就能看到、也能寫下那一句的留言；也可以選「整段」，寫這一段整體的心得或筆記。
    </p>
    <div class="cm-focus" hidden>
      <p class="cm-quote"></p>
      <button type="button" class="btn btn-small cm-all">顯示全段的留言</button>
    </div>
    <form class="cm-form">
      <fieldset class="cm-target">
        <legend>寫在哪裡</legend>
        <label class="cm-target-sentence"
          ><input type="radio" name="cm-target" value="sentence" disabled /> 這一句</label
        >
        <label><input type="radio" name="cm-target" value="whole" checked /> 整段</label>
      </fieldset>
      <label class="note-label" for="cm-input">寫下留言</label>
      <textarea
        id="cm-input"
        class="note-input cm-input"
        rows="4"
        maxlength="${COMMENT_MAX_CHARS * 2}"
        placeholder="寫下心得、問題或提醒…"
        aria-describedby="cm-counter"
      ></textarea>
      <p class="cm-md-hint">
        所見即所得：用上方按鈕設定粗體、斜體、項目、編號、縮排、引用；行首輸入「- 」「1. 」「&gt;
        」再按空白也會自動轉換。想直接編輯標記請按「純文字」。
      </p>
      <fieldset class="cm-vis">
        <legend>誰看得到</legend>
        <label><input type="radio" name="cm-vis" value="private" checked /> 私人（只有我）</label>
        <label class="cm-vis-class"
          ><input type="radio" name="cm-vis" value="class" /> 同班級<span
            class="cm-class-name"
          ></span
        ></label>
        <label><input type="radio" name="cm-vis" value="public" /> 完全公開（所有登入的人）</label>
      </fieldset>
      <p class="note-counter" id="cm-counter" aria-live="polite"></p>
      <p class="note-error cm-error" role="alert" hidden></p>
      <button type="submit" class="btn btn-gold cm-save" disabled>送出留言</button>
    </form>
    <p class="cm-status" role="status" aria-live="polite"></p>
    <div class="cm-list"></div>
    <noscript><p class="notice-box">留言需要開啟瀏覽器的 JavaScript。</p></noscript>
  </div>`;
}
