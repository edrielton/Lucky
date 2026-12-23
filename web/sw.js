/**
 * Lucky Command Center — Service Worker
 *
 * Oferece suporte offline e cache de estáticos para a PWA.
 * Atualiza o cache quando há nova versão.
 */

const CACHE_NAME = "lucky-cc-v2";
const STATIC_ASSETS = [
  "/css/style.css",
  "/js/api.js",
  "/js/app.js",
  "/js/dashboard-cycles.js",
  "/assets/favicon.svg",
];

// Instala o service worker e coloca arquivos estáticos em cache
// (index.html NÃO é cacheado para evitar servir versão antiga com login)
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    }).then(() => self.skipWaiting())
  );
});

// Ativa o service worker e limpa caches antigos (incluindo o v1 com login)
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.filter((name) => name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      );
    }).then(() => self.clients.claim())
  );
});

// Intercepta requisições: rede primeiro para navegações, cache para assets
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Não intercepte requisições de API (SSE/REST)
  if (url.pathname.startsWith("/api/")) {
    return;
  }

  // Para navegações (index.html), sempre busca na rede primeiro
  if (event.request.mode === "navigate" || url.pathname === "/" || url.pathname === "/index.html") {
    event.respondWith(
      fetch(event.request).catch(() => {
        return caches.match("/index.html");
      })
    );
    return;
  }

  // Para assets estáticos: cache primeiro, rede como fallback
  event.respondWith(
    caches.match(event.request).then((cached) => {
      return cached || fetch(event.request).then((response) => {
        if (response.status === 200 && event.request.method === "GET") {
          const responseClone = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseClone);
          });
        }
        return response;
      });
    })
  );
});

// Notifica clientes quando há nova versão disponível
self.addEventListener("message", (event) => {
  if (event.data === "skipWaiting") {
    self.skipWaiting();
  }
});
