// Service worker: app shell offline (stale-while-revalidate). No toca las llamadas a Dropbox.
const C = 'folio-__VERSION__';
const ASSETS = ['./', 'index.html', 'app.js?v=__VERSION__', 'app.css?v=__VERSION__', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(ASSETS))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== 'GET') return;
  const isNav = e.request.mode === 'navigate';
  e.respondWith(caches.open(C).then(async c => {
    const hit = await c.match(isNav ? 'index.html' : e.request, { ignoreSearch: isNav });
    const net = fetch(e.request).then(r => { if (r.ok && !isNav) c.put(e.request, r.clone()); if (r.ok && isNav) c.put('index.html', r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});
