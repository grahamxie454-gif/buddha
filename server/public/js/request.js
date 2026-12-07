// 送出 JSON 請求的共用函式（帶 CSRF 權杖）。
const csrf = () => document.querySelector('meta[name="csrf-token"]')?.content ?? '';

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
