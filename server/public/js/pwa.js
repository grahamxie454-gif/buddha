// PWA（ADR 0057）：註冊 Service Worker；離線時顯示提示；登出時清掉離線快取（共用裝置不留下書頁）。
const CACHE_PREFIX = 'buddha-';

export async function clearOfflineCaches() {
  if (!('caches' in window)) return;
  try {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX)).map((k) => caches.delete(k)));
  } catch {
    // 略過
  }
}

function offlineBar() {
  const bar = document.createElement('div');
  bar.className = 'offline-bar';
  bar.setAttribute('role', 'status');
  bar.textContent = '目前沒有網路：只能看讀過的頁面；留言與登入要連線後才能用。';
  bar.hidden = true;
  document.body.prepend(bar);
  const sync = () => {
    bar.hidden = navigator.onLine;
  };
  addEventListener('online', sync);
  addEventListener('offline', sync);
  sync();
}

function init() {
  offlineBar();
  // 登出：先清完快取再送出表單
  for (const f of document.querySelectorAll('form[action="/auth/logout"]')) {
    f.addEventListener('submit', async (e) => {
      if (f.dataset.cleared === '1') return;
      e.preventDefault();
      await clearOfflineCaches();
      f.dataset.cleared = '1';
      f.requestSubmit();
    });
  }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    });
  }
}

init();
