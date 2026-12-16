/* Bolão entre Amigos — service worker
   Cache só da casca do app (HTML, manifest, ícones).
   Chamadas de API (/api/) vão SEMPRE pela rede: palpites, rankings e
   resultados nunca são servidos de cache. */
const CACHE = 'bolao-shell-v1';
const SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function offlinePage() {
  return new Response(
    '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Bolão entre Amigos</title></head>' +
    '<body style="font-family:system-ui,sans-serif;background:#101828;color:#fff;' +
    'display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px;text-align:center">' +
    '<div><div style="font-size:52px">⚽</div>' +
    '<h1 style="font-size:22px">Sem conexão agora</h1>' +
    '<p style="color:#cbd5e1">O Bolão entre Amigos precisa de internet para carregar jogos, palpites e rankings atualizados.</p>' +
    '<p style="color:#cbd5e1">Verifique sua conexão e tente de novo.</p></div></body></html>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);

  // API: sempre rede, nunca cache (dados vivos: palpites, rankings, resultados).
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') {
    event.respondWith(fetch(event.request));
    return;
  }

  if (event.request.method !== 'GET') return;

  // Navegação: rede primeiro (HTML sempre fresco), cache como reserva offline.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then(response => {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put('/index.html', copy));
          return response;
        })
        .catch(async () => (await caches.match('/index.html')) || offlinePage())
    );
    return;
  }

  // Casca estática (ícones, manifest): cache primeiro, rede atualiza em segundo plano.
  event.respondWith(
    caches.match(event.request).then(cached => {
      const network = fetch(event.request)
        .then(response => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then(cache => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
