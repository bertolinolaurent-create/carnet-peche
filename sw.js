/* sw.js — mode hors-ligne.
   - Fichiers de l'appli : réseau d'abord (mises à jour immédiates), copie locale si pas de réseau.
   - Tuiles de carte déjà vues : conservées (500 maximum, les plus anciennes sortent en premier).
   - Météo et autres : jamais interceptées. */
const VERSION = 'carnet-v24';
const TILES = 'carnet-tuiles';
const MAX_TILES = 500;
const SHELL = ['./', 'index.html', 'style.css?v=19', 'ui.js?v=3', 'engine.js?v=15', 'features.js?v=13', 'leaflet.js', 'leaflet.css', 'xlsx.full.min.js', 'jszip.min.js', 'manifest.webmanifest', 'aide.html', 'mode-emploi.pdf', 'icon-192.png?v=2', 'icon-512.png?v=2', 'icon.svg?v=2'];
const TILE_HOSTS = ['server.arcgisonline.com', 'tile.openstreetmap.org', 'a.tile.openstreetmap.org', 'b.tile.openstreetmap.org', 'c.tile.openstreetmap.org'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => Promise.allSettled(SHELL.map(u => c.add(u)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== TILES).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
async function trim(cache) { const keys = await cache.keys(); for (let i = 0; i < keys.length - MAX_TILES; i++) await cache.delete(keys[i]); }
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return; const url = new URL(req.url);
  if (TILE_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.open(TILES).then(async cache => {
      const hit = await cache.match(req); if (hit) return hit;
      try { const res = await fetch(req); if (res && (res.ok || res.type === 'opaque')) { cache.put(req, res.clone()).then(() => trim(cache)); } return res; } catch (err) { return new Response('', { status: 504 }); }
    }));
    return;
  }
  if (url.origin !== location.origin || /prises-.*\.json$/.test(url.pathname)) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try { const res = await fetch(req); if (res && res.ok) cache.put(req, res.clone()); return res; }
    catch (err) { return (await cache.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? await cache.match('index.html', { ignoreSearch: true }) : Response.error()); }
  })());
});
