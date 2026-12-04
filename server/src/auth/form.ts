/**
 * 解析 application/x-www-form-urlencoded。同名欄位出現多次（核取方塊）時值為字串陣列，
 * 否則為字串。結果是沒有原型的純物件，且丟棄 __proto__ 等特殊鍵。
 */
export type FormBody = Record<string, string | string[]>;

export function parseForm(raw: string): FormBody {
  const out: FormBody = Object.create(null) as FormBody;
  for (const [k, v] of new URLSearchParams(raw)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    const prev = out[k];
    if (prev === undefined) out[k] = v;
    else out[k] = ([] as string[]).concat(prev, v);
  }
  return out;
}
