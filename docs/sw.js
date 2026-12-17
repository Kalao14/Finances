/* Tirelire · service worker : hors connexion, notifications push, rappels en arrière-plan (Android). */
const V = '0421f4a06b';
const CACHE = 'tirelire-' + V;
const ASSETS = [
  './', 'app.css?v=' + V, 'core.js?v=' + V, 'cloud.js?v=' + V, 'app.js?v=' + V, 'manifest.webmanifest',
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
  try { return await Promise.race([net, new Promise((_, rej) => setTimeout(() => rej(new Error('lent')), 3500))]); }
  catch { return (await cache.match('./')) || net; }
}
/* Fichiers versionnés : cache d'abord. */
async function asset(req) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.type === 'basic') { const c = await caches.open(CACHE); c.put(req, res.clone()); }
  return res;
}

/* Notification envoyée par le serveur (alarme d'objectif, jour de paie, test). */
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Tirelire', {
    body: d.body || 'Ouvre Tirelire pour voir où tu en es.', tag: d.tag || 'tirelire', renotify: true,
    icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { view: d.view || 'objectifs' }
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const view = (e.notification.data && e.notification.data.view) || 'objectifs';
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) if ('focus' in w) { w.postMessage({ type: 'route', view }); return w.focus(); }
    return self.clients.openWindow('./#' + view);
  })());
});

/* Le navigateur a renouvelé l'abonnement : on se réabonne et on renvoie le programme d'alarmes. */
const b64uDec = s => { const t = s.replace(/-/g, '+').replace(/_/g, '/'); const b = atob(t + '==='.slice((t.length + 3) % 4)); return Uint8Array.from(b, c => c.charCodeAt(0)); };
const call = body => fetch(TL.API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(body) }).then(r => r.json()).catch(() => ({}));
self.addEventListener('pushsubscriptionchange', e => {
  e.waitUntil((async () => {
    let raw;
    try { raw = await TL.IDB.get('state'); } catch { return; }
    if (!raw) return;
    const s = TL.normalize(raw), P = s.local.push;
    if (!P.on || !P.dev) return;
    const k = await call({ op: 'push-key' });
    if (!k.key) return;
    const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uDec(k.key) });
    const j = sub.toJSON();
    await call({ op: 'push-register', dev: P.dev, secret: P.secret, sub: { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, items: TL.pushItems(s) });
  })());
});

/* Android sans notifications serveur : rappels échus vérifiés en arrière-plan quand le navigateur l'accorde. */
self.addEventListener('periodicsync', e => { if (e.tag === 'tirelire-rappels') e.waitUntil(checkDue()); });
async function checkDue() {
  const wins = await self.clients.matchAll({ type: 'window' });
  if (wins.some(w => w.visibilityState === 'visible')) return;
  let raw;
  try { raw = await TL.IDB.get('state'); } catch { return; }
  if (!raw) return;
  const s = TL.normalize(raw), now = Date.now();
  if (s.local.push.on) return; // le serveur envoie déjà les alarmes
  let n = 0;
  for (const g of s.goals) {
    if (g.rem.freq === 'none' || !g.next || g.next > now) continue;
    const i = TL.goalInfo(s, g, now);
    if (i.status === 'done') continue;
    const { title, body } = TL.reminderText(s, g, i, now);
    await self.registration.showNotification(title, { body, tag: 'goal-' + g.id, renotify: true, icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { view: 'objectifs' } });
    g.last = now; g.next = TL.nextOcc(g.rem, now + 1000); n++;
  }
  if (n) { s.rev = (s.rev || 0) + 1; await TL.IDB.set('state', s); }
}
