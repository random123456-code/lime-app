const CACHE_NAME = 'lime-app-v5';
const APP_BASE_URL = new URL('./', self.location.href);
const APP_BASE_PATH = APP_BASE_URL.pathname;
const APP_SHELL_URLS = [
  APP_BASE_URL.href,
  new URL('manifest.webmanifest', APP_BASE_URL).href,
  new URL('icons/lime.svg', APP_BASE_URL).href,
  new URL('icons/lime-mark.png', APP_BASE_URL).href,
];

self.addEventListener('install', event => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const response = await fetch(APP_BASE_URL);
      if (!response.ok) throw new Error(`Could not cache app shell: ${response.status}`);
      const html = await response.clone().text();
      await cache.put(APP_BASE_URL, response);
      await cache.addAll(APP_SHELL_URLS.slice(1));

      const assets = [];
      const assetPattern = /(?:src|href)=["']([^"']+\.(?:js|css))["']/g;
      let match;
      while ((match = assetPattern.exec(html))) {
        assets.push(new URL(match[1], self.location.origin).href);
      }
      await cache.addAll([...new Set(assets)]);
    })(),
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys.filter(key => key.startsWith('lime-app-') && key !== CACHE_NAME).map(key => caches.delete(key)),
      ),
    ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(response => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(CACHE_NAME).then(cache => cache.put(APP_BASE_URL, copy));
          }
          return response;
        })
        .catch(async () => (await caches.match(request)) || (await caches.match(APP_BASE_URL.href))),
    );
    return;
  }

  if (!url.pathname.startsWith(APP_BASE_PATH)) return;

  if (['script', 'style', 'image', 'font'].includes(request.destination)) {
    event.respondWith(
      caches.match(request).then(
        cached =>
          cached ||
          fetch(request).then(async response => {
            if (response.ok) {
              await caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone()));
            }
            return response;
          }),
      ),
    );
  }
});
