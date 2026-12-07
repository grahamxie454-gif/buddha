// Service Worker（ADR 0057）。只快取「書本內容」讓斷線時還能看讀過的頁面；
// 私人內容（留言、後台、我的頁面、登入、API）一律不快取。登出時由 pwa.js 清掉所有 buddha- 開頭的快取。
// 在線上時一律先向伺服器要最新的（網路優先），所以更新網站後不會卡在舊版。
const VERSION = 'v2'; // v2（ADR 0062）：換楷體字型，清掉舊快取
const PAGES = `buddha-pages-${VERSION}`;
const ASSETS = `buddha-assets-${VERSION}`;
const MAX_PAGES = 300;
const NET_TIMEOUT_MS = 5000;
const DENY = /^\/(admin|me|auth|join|api|healthz|sw\.js|manifest\.webmanifest|robots\.txt)(\/|$)/;

/** 這個網址可以放進快取嗎（只看網址；回應另外檢查）。 */
function cacheable(url) {
  if (url.origin !== self.location.origin) return false;
  return !DENY.test(url.pathname);
}

/** 這個回應可以存嗎：成功、非重新導向、沒有要求 no-store。 */
function storable(res) {
  if (!res || res.status !== 200 || res.type === 'opaque' || res.redirected) return false;
  return !/no-store|private-only/i.test(res.headers.get('cache-control') ?? '');
}

async function trim(cache) {
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_PAGES))) await cache.delete(k);
}

function fetchWithTimeout(req, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    fetch(req).then(
      (r) => {
        clearTimeout(t);
        resolve(r);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

async function networkFirst(req, cacheName, { timeout = NET_TIMEOUT_MS, fallback } = {}) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetchWithTimeout(req, timeout);
    if (res.status >= 500) {
      // 連得到代理但站台沒在跑（例如主機關機、更新中）：有存過的就用存的，沒有才顯示伺服器的回應
      const old = await cache.match(req);
      return old ?? res;
    }
    if (storable(res)) {
      await cache.put(req, res.clone());
      if (cacheName === PAGES) await trim(cache);
    }
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: false });
    if (hit) return hit;
    if (fallback) {
      const fb = await fallback();
      if (fb) return fb;
    }
    throw err;
  }
}

async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (storable(res)) await cache.put(req, res.clone());
  return res;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(PAGES);
      await cache.add(new Request('/offline', { cache: 'reload' })).catch(() => {});
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const k of await caches.keys()) {
        if (k.startsWith('buddha-') && k !== PAGES && k !== ASSETS) await caches.delete(k);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!cacheable(url)) return;
  if (req.headers.has('range')) return; // 音檔等分段請求不處理

  if (req.mode === 'navigate') {
    event.respondWith(
      networkFirst(req, PAGES, {
        fallback: async () => (await caches.open(PAGES)).match('/offline'),
      }),
    );
    return;
  }
  // 字型分片檔不會變：快取優先，沒有才下載（離線讀書要靠它）
  if (url.pathname.startsWith('/static/fonts/')) {
    event.respondWith(cacheFirst(req, ASSETS));
    return;
  }
  if (url.pathname.startsWith('/static/')) {
    event.respondWith(networkFirst(req, ASSETS, { timeout: 8000 }));
    return;
  }
  // 各層的延後載入片段：/{經典}/{段}/layer/{層}/
  if (/\/layer\/[^/]+\/?$/.test(url.pathname)) {
    event.respondWith(networkFirst(req, PAGES));
  }
});
