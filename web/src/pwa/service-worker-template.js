/* Generated at build time. Static application resources only: never cache API responses. */
const VERSION = __BUILD_VERSION__;
const STATIC_PATHS = __STATIC_PATHS__;
const CACHE = '4all-web-static-' + VERSION;
const ALLOWED = new Set(STATIC_PATHS);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(STATIC_PATHS.map(path => new Request(new URL(path, self.location.origin), { cache: 'reload', credentials: 'omit' })))));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for(const notice of await self.registration.getNotifications?.()||[])if(notice.data?.messenger)notice.close();
    const previous=(await caches.keys()).filter(name=>name.startsWith('4all-web-static-')&&name!==CACHE);
    for(const name of previous.slice(0,-1))await caches.delete(name);
    await self.clients.claim();
  })());
});
self.addEventListener('message', event => {
  if (event.data?.type !== 'ACTIVATE_UPDATE') return;
  event.waitUntil((async () => {
    const client = event.source?.id && await self.clients.get(event.source.id);
    if (!client || new URL(client.url).origin !== self.location.origin) return;
    // Другие вкладки не мешают (15.11.2026): каждая сама перезагрузится, когда в ней нет операции.
    // Прошлая версия файлов остаётся в кэше, поэтому вкладка со старым кодом не ломается.
    if (event.data.safe !== true) { client.postMessage({type:'UPDATE_BLOCKED'}); return; }
    client.postMessage({type:'UPDATE_COMMIT'});
    await self.skipWaiting();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.search || request.headers.has('Authorization')) return;
  if (request.mode === 'navigate' && ['/', '/index.html'].includes(url.pathname)) {
    event.respondWith((async () => (await (await caches.open(CACHE)).match('/index.html')) || fetch(request))());
  } else if (ALLOWED.has(url.pathname)) {
    event.respondWith((async () => (await (await caches.open(CACHE)).match(url.pathname)) || fetch(request))());
  }
});
