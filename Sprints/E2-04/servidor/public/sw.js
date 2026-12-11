'use strict';
importScripts('/bd.js', '/sincronizacao.js');
const CACHE = 'interface-v2';
const INTERFACE = ['/', '/index.html', '/estilos.css', '/app.js', '/formulario.js', '/bd.js', '/sincronizacao.js', '/manifest.webmanifest', '/icones/icone-192.png', '/icones/icone-512.png'];
self.addEventListener('install', event => event.waitUntil((async () => { const cache = await caches.open(CACHE); await cache.addAll(INTERFACE); await self.skipWaiting(); })()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const nome of await caches.keys()) if (nome.startsWith('interface-') && nome !== CACHE) await caches.delete(nome);
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  // API, rotas de autenticação (/v1/auth/*, /v1/sessao) e mosaicos externos: network-only.
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/v1/')) return;
  if (!INTERFACE.includes(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE); const guardada = await cache.match(url.pathname);
    return guardada || fetch(event.request);
  })());
});
async function avisar(dados) { for (const pagina of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) pagina.postMessage(dados); }
let emCurso;
function sincronizar() {
  if (!emCurso) emCurso = (async () => {
    try { const r = await executarSincronizacao(); await avisar(r); return r; }
    catch (e) { await avisar({ tipo: 'falha-sincronizacao', mensagem: e.message }); throw e; }
    finally { emCurso = null; }
  })();
  return emCurso;
}
self.addEventListener('sync', event => { if (event.tag === 'sincronizar-reporta') event.waitUntil(sincronizar()); });
self.addEventListener('message', event => {
  if (event.data && event.data.tipo === 'sincronizar') event.waitUntil(sincronizar().catch(() => {}));
});
