// 「繼續閱讀」只屬於登入者：存在伺服器，依帳號各自一份（M5、ADR 0069）。
// 訪客不記錄，也不顯示；先前版本留在瀏覽器 localStorage 的紀錄會被清掉，免得不同人共用同一台瀏覽器時互相看到。

/** 清掉舊版留在瀏覽器本機的紀錄（buddha:progress:*）。 */
function clearLegacyLocalProgress() {
  try {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith('buddha:progress:')) localStorage.removeItem(k);
    }
  } catch {
    // 無痕模式或不能存取儲存空間：略過
  }
}
clearLegacyLocalProgress();

/** 登入者（頁面有 CSRF meta）記到伺服器，換裝置也接得上；訪客不記錄；失敗不影響閱讀。 */
export function saveProgress(code, id) {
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
