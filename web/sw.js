/**
 * Lucky Command Center — Service Worker
 *
 * Oferece suporte offline e cache de estáticos para a PWA.
 * Atualiza o cache quando há nova versão.
 */

const CACHE_NAME = "lucky-cc-v1";
const STATIC_ASSETS = [
  "/",
  "/index.html",
  "/css/style.css",
  "/js/api.js",
  "/js/app.js",
  "/assets/favicon.svg",
];

// Instala o service worker e coloca arquivos estáticos em cache
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    }).then(() => self.skipWaiting())
  );
});

// Ativa o service worker e limpa caches antigos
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

// Intercepta requisições: tenta a rede primeiro, cai no cache se falhar
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Não intercepte requisições de API (SSE/REST)
  if (url.pathname.startsWith("/api/")) {
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) {
        return cached;
      }
      return fetch(event.request).then((response) => {
        // Só cacheia requisições GET bem-sucedidas
        if (response.status === 200 && event.request.method === "GET") {
          const responseClone = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseClone);
          });
        }
        return response;
      }).catch(() => {
        // Se estiver offline e não houver cache, mostra página básica
        if (event.request.mode === "navigate") {
          return caches.match("/index.html");
        }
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
