// App Shell 離線快取（Cache-First）。僅快取同源 GET，絕不攔截或快取跨源／POST 請求。

// 每次更新 App 檔案都要改版本號，手機才會抓到新版
const CACHE_VERSION = 'emslog-v4';

const APP_SHELL = [
  './',
  './index.html',
  './css/styles.css',
  './manifest.webmanifest',
  './icons/icon.svg',
  './js/app.js',
  './js/model.js',
  './js/calc.js',
  './js/detail.js',
  './js/store.js',
  './js/service.js',
  './js/sync.js',
  './js/ui/dom.js',
  './js/ui/forms.js',
  './js/ui/detail.js',
  './js/ui/shift.js',
  './js/ui/records.js',
  './js/ui/stats.js',
  './js/ui/ce.js',
  './js/ui/settings.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // 絕不攔截非 GET 請求（例如對 script.google.com 的 POST）
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // 只處理同源請求，跨源請求交由瀏覽器原生處理
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    // 頁面導覽忽略查詢字串（例如從主畫面開啟的 ./?source=pwa）
    caches.match(request, { ignoreSearch: request.mode === 'navigate' }).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => {
          if (request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('', { status: 503, statusText: 'Offline' });
        });
    })
  );
});
