/* AllInOneVision — Service Worker
   Met l'application en cache pour un fonctionnement hors-ligne
   et permet l'installation depuis le navigateur (PWA). */

// 🏷️ Version publiée : mise à jour automatiquement par publier-site.cmd (même numéro que dans index.html)
const VERSION = '1.0.79';
const CACHE = 'vocabvision-' + VERSION;
const ASSETS = [
  './',
  './index.html',
  './app.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-512-maskable.png',
  './icon-192-maskable.png',
  './apple-touch-icon.png',
  './favicon-32.png',
  './favicon.svg'
];

// 📲 1.0.67 : « Partager vers AllInOneVision » (appli installée) : le texte, le lien ou les fichiers reçus sont
// gardés un instant dans le cache « aiov-share », puis l'appli s'ouvre avec ?shared=1 et les range (Tablette, mots…).
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'POST') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.endsWith('/share-target')) return;
  event.respondWith((async () => {
    try {
      const form = await req.formData();
      const cache = await caches.open('aiov-share');
      for (const k of await cache.keys()) await cache.delete(k);
      const meta = { title: String(form.get('title') || ''), text: String(form.get('text') || ''), url: String(form.get('url') || ''), files: [], at: Date.now() };
      const files = form.getAll('files').filter((f) => f && typeof f === 'object' && f.size);
      for (let i = 0; i < files.length && i < 20; i++) {
        const f = files[i], key = './share/f' + i;
        await cache.put(key, new Response(f, { headers: { 'content-type': f.type || 'application/octet-stream' } }));
        meta.files.push({ key, name: f.name || ('fichier-' + (i + 1)), type: f.type || '', size: f.size });
      }
      await cache.put('./share/meta', new Response(JSON.stringify(meta), { headers: { 'content-type': 'application/json' } }));
    } catch (e) {}
    return Response.redirect(new URL('./?shared=1', self.registration.scope).href, 303);
  })());
});

// Installation : on pré-charge la coquille de l'app
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

// Activation : on nettoie les anciens caches de l'appli (📴 1.0.74 : jamais « aiov-audio », les audios gardés hors ligne)
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE && !k.startsWith('aiov-')).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Récupération : réseau d'abord (pour la synchro Google Sheets),
// repli sur le cache si hors-ligne.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Tout ce qui vient d'un autre site (synchro Google, Cloudflare R2, polices, GitHub…) passe directement
  // par le réseau, sans le service worker : le streaming audio (requêtes « Range ») reste ainsi intact.
  if (url.origin !== self.location.origin) {
    return;
  }

  // version.json (« y a-t-il une nouvelle version ? ») : toujours le réseau, jamais le cache
  if (url.pathname.endsWith('version.json')) return;

  // La page elle-même : on demande toujours au serveur s'il y a plus récent
  // (sinon le navigateur peut garder l'ancienne version jusqu'à 10 minutes après une publication).
  const fresh = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('.html');
  event.respondWith(
    (fresh ? fetch(req, { cache: 'no-cache' }) : fetch(req))
      .then((res) => {
        // met à jour le cache des ressources de l'app
        if (res && res.status === 200 && url.origin === self.location.origin) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req)
        .then((r) => r || (url.pathname.endsWith('.js') ? caches.match(req, { ignoreSearch: true }) : null))
        .then((r) => r || caches.match('./index.html')))
  );
});

// 🔔 1.0.67 : les rappels quand l'appli est fermée (service de rappels sur Cloudflare, Web Push)
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { body: event.data ? event.data.text() : '' }; }
  const title = d.title || 'AllInOneVision';
  const opts = { body: d.body || '', icon: './icon-192.png?v=11', badge: './favicon-32.png?v=11', tag: d.tag || 'aiov', renotify: true, data: { url: d.url || './' } };
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const vis = list.find((c) => c.focused || c.visibilityState === 'visible');
    if (vis) { vis.postMessage({ type: 'aiov-reminder', title, body: opts.body, url: opts.data.url }); return; }   // appli à l'écran : un petit message
    await self.registration.showNotification(title, opts);
  })());
});
// un toucher sur la notification : on ouvre l'appli (ou on la ramène devant) au bon endroit
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || './', self.registration.scope).href;
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const c = list.find((w) => w.url.startsWith(self.registration.scope));
    if (c) { try { await c.focus(); } catch (e) {} c.postMessage({ type: 'aiov-go', url }); return; }
    await self.clients.openWindow(url);
  })());
});
