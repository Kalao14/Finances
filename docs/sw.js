/* Tirelire · service worker : fonctionnement hors connexion, clics sur les notifications,
   et rappels en arrière-plan sur Android (Periodic Background Sync, si le navigateur l'accorde). */
const V = 'f9d6ec54bd';
const CACHE = 'tirelire-' + V;
const ASSETS = [
  './', 'app.css?v=' + V, 'core.js?v=' + V, 'app.js?v=' + V, 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png',
  'icons/badge-96.png', 'icons/favicon.svg', 'icons/favicon-32.png',
  'fonts/space-grotesk-latin-500-normal.woff2', 'fonts/space-grotesk-latin-700-normal.woff2',
  'fonts/inter-latin-400-normal.woff2', 'fonts/inter-latin-600-normal.woff2'
];
importScripts('core.js?v=' + V);

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('tirelire-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', e => { if (e.data === 'skip') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(req.mode === 'navigate' ? page(req) : asset(req));
});

/* Page : réseau d'abord (3,5 s max), sinon la copie en cache. */
async function page(req) {
  const cache = await caches.open(CACHE);
  const net = fetch(req).then(res => { if (res.ok) cache.put('./', res.clone()); return res; });
  net.catch(() => {});
  try {
    return await Promise.race([net, new Promise((_, rej) => setTimeout(() => rej(new Error('lent')), 3500))]);
  } catch {
    return (await cache.match('./')) || net;
  }
}

/* Fichiers versionnés : cache d'abord. */
async function asset(req) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.type === 'basic') { const c = await caches.open(CACHE); c.put(req, res.clone()); }
  return res;
}

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const view = (e.notification.data && e.notification.data.view) || 'objectifs';
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if ('focus' in w) { w.postMessage({ type: 'route', view }); return w.focus(); }
    }
    return self.clients.openWindow('./#' + view);
  })());
});

self.addEventListener('periodicsync', e => {
  if (e.tag === 'tirelire-rappels') e.waitUntil(checkDue());
});

/* Envoie les alarmes échues quand l'app est fermée ; l'app ouverte gère elle-même les siennes. */
async function checkDue() {
  const wins = await self.clients.matchAll({ type: 'window' });
  if (wins.some(w => w.visibilityState === 'visible')) return;
  let raw;
  try { raw = await TL.IDB.get('state'); } catch { return; }
  if (!raw) return;
  const s = TL.normalize(raw), now = Date.now();
  let n = 0;
  for (const g of s.goals) {
    if (g.rem.freq === 'none' || !g.next || g.next > now) continue;
    const i = TL.goalInfo(s, g, now);
    if (i.status === 'done') continue;
    const { title, body } = TL.reminderText(s, g, i, now);
    await self.registration.showNotification(title, {
      body, tag: 'goal-' + g.id, renotify: true, icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { view: 'objectifs' }
    });
    g.last = now;
    g.next = TL.nextOcc(g.rem, now + 1000);
    n++;
  }
  if (n) { s.rev = (s.rev || 0) + 1; await TL.IDB.set('state', s); }
}
