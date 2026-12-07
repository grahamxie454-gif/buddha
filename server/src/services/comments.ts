/** 留言的純函式：內容驗證與可見範圍。不碰資料庫，方便單元測試（ADR 0053）。 */

export const COMMENT_MAX_CHARS = 20_000;
export const HIDE_REASON_MAX = 200;
export type Visibility = 'private' | 'class' | 'public';

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export type TextCheck = { ok: true; text: string } | { ok: false; error: string };

function checkText(value: unknown, what: string, max: number): TextCheck {
  if (typeof value !== 'string') return { ok: false, error: `請輸入${what}。` };
  const text = value.replace(/\r\n?/g, '\n').trim();
  if (text === '') return { ok: false, error: `${what}不能是空白。` };
  if (text.includes('\u0000') || LONE_SURROGATE.test(text)) {
    return { ok: false, error: `${what}含有無法儲存的字元。` };
  }
  const n = Array.from(text).length;
  if (n > max) return { ok: false, error: `${what}不能超過 ${max} 字（目前 ${n} 字）。` };
  return { ok: true, text };
}

export const checkCommentBody = (v: unknown): TextCheck =>
  checkText(v, '留言內容', COMMENT_MAX_CHARS);
export const checkHideReason = (v: unknown): TextCheck => checkText(v, '隱藏原因', HIDE_REASON_MAX);

export const isVisibility = (v: unknown): v is Visibility =>
  v === 'private' || v === 'class' || v === 'public';

export const VISIBILITY_LABEL: Record<Visibility, string> = {
  private: '私人',
  class: '同班級',
  public: '完全公開',
};
