// 「繼續閱讀」：訪客記在瀏覽器 localStorage（ADR 0014）；登入者改存伺服器（M5）。
const key = (code) => `buddha:progress:${code}`;

export function saveProgress(code, id, title) {
  try {
    localStorage.setItem(key(code), JSON.stringify({ id, title, at: Date.now() }));
  } catch {
    // 無痕模式或儲存空間已滿：略過，不影響閱讀
  }
  syncToServer(code, id);
}

/** 登入者（頁面有 CSRF meta）另外記到伺服器，換裝置也接得上；失敗不影響閱讀。 */
function syncToServer(code, id) {
  const token = document.querySelector('meta[name="csrf-token"]')?.content;
  if (!token) return;
  fetch('/api/progress', {
    method: 'PUT',
    credentials: 'same-origin',
    keepalive: true,
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token },
    body: JSON.stringify({ scripture: code, segment: id }),
  }).catch(() => {});
}

export function readProgress(code) {
  try {
    const v = JSON.parse(localStorage.getItem(key(code)) ?? 'null');
    if (v && typeof v.id === 'string' && typeof v.title === 'string') return v;
  } catch {
    // 內容損毀：視為沒有記錄
  }
  return null;
}
