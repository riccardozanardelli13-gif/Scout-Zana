/* =====================================================================
   Service Worker - Scout Basket Live Pro
   Cosa fa:
   1) salva l'app (index.html) per aprirla anche senza internet
   2) salva la libreria pdf-lib, così il PDF si crea anche offline
   3) quando sei online mostra SEMPRE la versione più recente dell'app
   Per forzare un aggiornamento dopo una modifica: cambia VERSION.
   ===================================================================== */

const VERSION = 'v3';
const CACHE_APP = 'sb-app-' + VERSION;   // pagina e file dell'app
const CACHE_LIB = 'sb-lib-v1';           // librerie esterne (cambia solo se cambi versione pdf-lib)
const PDF_LIB = 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js';
const APP_SHELL = ['./', 'index.html'];
const NETWORK_TIMEOUT_MS = 4000;         // oltre questo tempo, in offline/rete lenta usa la copia salvata

/* ---------- INSTALL: scarica e salva i file necessari ---------- */
self.addEventListener('install', (event) => {
  self.skipWaiting(); // attiva subito la nuova versione
  event.waitUntil((async () => {
    // 1) file dell'app: se uno manca non blocca l'installazione
    const app = await caches.open(CACHE_APP);
    await Promise.all(APP_SHELL.map((url) => app.add(new Request(url, { cache: 'reload' })).catch(() => {})));

    // 2) pdf-lib: richiesta "no-cors" (risposta opaca, ma utilizzabile dal tag <script>)
    const lib = await caches.open(CACHE_LIB);
    if (!(await lib.match(PDF_LIB))) {
      try { await lib.put(PDF_LIB, await fetch(PDF_LIB, { mode: 'no-cors' })); } catch (e) { /* riprova al primo uso */ }
    }
  })());
});

/* ---------- ACTIVATE: elimina le vecchie versioni della cache ---------- */
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = [CACHE_APP, CACHE_LIB];
    const names = await caches.keys();
    await Promise.all(names.filter((n) => !keep.includes(n)).map((n) => caches.delete(n)));
    await self.clients.claim(); // controlla subito le pagine già aperte
  })());
});

/* ---------- Strategie ---------- */

// Rete prima (con timeout), poi copia salvata. Usata per la pagina: così gli aggiornamenti arrivano subito.
async function networkFirst(request) {
  const cache = await caches.open(CACHE_APP);
  try {
    const response = await Promise.race([
      fetch(request, { cache: 'no-cache' }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), NETWORK_TIMEOUT_MS)),
    ]);
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  } catch (e) {
    return (await cache.match(request)) || (await cache.match('index.html')) || (await cache.match('./')) ||
      new Response('Offline: apri l\'app almeno una volta con internet.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

// Copia salvata subito, aggiornamento in background. Usata per gli altri file dell'app.
async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_APP);
  const cached = await cache.match(request);
  const update = fetch(request).then((response) => {
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  }).catch(() => cached);
  return cached || update;
}

// Copia salvata prima, rete solo se manca. Usata per pdf-lib (non cambia mai).
async function cacheFirst(request) {
  const cache = await caches.open(CACHE_LIB);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && (response.ok || response.type === 'opaque')) cache.put(request, response.clone());
  return response;
}

/* ---------- FETCH: smista le richieste ---------- */
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return; // ignora tutto ciò che non è lettura

  if (request.url === PDF_LIB) {
    event.respondWith(cacheFirst(request));
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // altri siti: gestione normale del browser

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
  } else {
    event.respondWith(staleWhileRevalidate(request));
  }
});

/* ---------- MESSAGGI: la pagina può chiedere l'aggiornamento immediato ---------- */
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
