// Cambia VERSION cuando modifiques archivos de la app para forzar la actualización.
const VERSION = 'v14';
const CACHE = `gastos-${VERSION}`;

const SHELL = [
  './', 'index.html', 'gasto.html', 'manifest.webmanifest', 'gastos.css', 'config.js', 'gastoscore.js', 'core.js', 'swipe.js', 'main.js',
  'cloud.js', 'inbox.js', 'screens/resumen.js', 'screens/subs.js', 'screens/auto.js', 'screens/ajustes.js',
  'shared/styles.css', 'shared/anim.css', 'shared/auth.js', 'shared/authcore.js', 'shared/synccore.js', 'shared/safepush.js',
  'shared/confirm.js', 'shared/animcore.js',
  'shared/anim.js', 'shared/pwa.js', 'shared/firebase-config.js', 'shared/fonts/manrope.woff2',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Cada archivo por separado: si uno falla, no se cae toda la instalación.
    await Promise.all(SHELL.map(f => cache.add(f).catch(() => {})));
    // Módulos de Firebase Auth: así la comprobación de sesión también funciona sin conexión.
    await Promise.all([
      'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js',
      'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js'
    ].map(u => cache.add(u).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())
  );
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const fresh = await fetch(request);
    if (fresh.ok) cache.put(request, fresh.clone());
    return fresh;
  } catch (err) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    throw err;
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  const refresh = fetch(request)
    .then(res => { if (res.ok || res.type === 'opaque') cache.put(request, res.clone()); return res; })
    .catch(() => cached);
  return cached || refresh;
}

self.addEventListener('fetch', event => {
  // Las lecturas de Firestore y del login van siempre a la red: una copia guardada daría cifras viejas
  if (new URL(event.request.url).hostname.endsWith('.googleapis.com')) return;
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin && (request.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('.json'))) {
    event.respondWith(networkFirst(request));
    return;
  }
  event.respondWith(staleWhileRevalidate(request));
});
