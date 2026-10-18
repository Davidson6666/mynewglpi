// Service worker of the portal (docs/etapa-4.md, step 12). Written by hand, no package.
//
// WHAT IT KEEPS (a closed list, nothing else, ever):
//   1. the static shell of the app (the files of the build: page, scripts, styles, icons);
//   2. the public emergency data, fetched WITHOUT cookies (`credentials: 'omit'`), so the copy is
//      always the anonymous one.
// WHAT IT NEVER KEEPS: any other /api answer, attachments, pages with customer data, or any
// answer that is authenticated or marked private or no-store. Navigations are never stored per
// address (the address of a ticket page is customer data); offline, they get the static shell.
//
// A shared device must not keep customer data after logout: the cache holds none to begin with,
// and on logout (and at every start) everything outside the closed list is deleted anyway.
//
// The version and the list of files below are filled in by the build (vite.config.ts). A new
// build has a new version: the activation deletes every cache of an older one.

const VERSAO = '__VERSAO__';
const PREFIXO = 'cybertec-casca-';
const CACHE = PREFIXO + VERSAO;
const DADOS_EMERGENCIA = '/api/publico/emergencia';
const CASCA = '/index.html';
/** The static files of this build (paths), written by the build. */
const PRECACHE = __PRECACHE__;

const PERMITIDOS = new Set([...PRECACHE, CASCA, DADOS_EMERGENCIA]);

/** The closed list of paths that may ever be stored. Nothing under /api but the emergency data. */
function permitido(caminho) {
  if (caminho === DADOS_EMERGENCIA) return true;
  if (caminho.startsWith('/api/')) return false;
  return PERMITIDOS.has(caminho);
}

/** A response may be stored only if it is a plain, successful, public one. */
function respostaGuardavel(resposta) {
  if (!resposta || resposta.status !== 200 || resposta.type !== 'basic') return false;
  const controle = (resposta.headers.get('cache-control') || '').toLowerCase();
  if (/(^|[ ,])(no-store|private)([ ,]|$)/.test(controle)) return false;
  // An answer that sets a cookie is tied to a person: never kept. (A browser hides this header
  // from scripts; the check is for the day it does not.)
  if (resposta.headers.has('set-cookie')) return false;
  if (resposta.headers.get('vary') === '*') return false;
  return true;
}

/** The ONLY place that writes to the cache. */
async function guardar(caminho, resposta) {
  if (!permitido(caminho) || !respostaGuardavel(resposta)) return;
  const cache = await caches.open(CACHE);
  await cache.put(caminho, resposta);
}

async function buscarSemCookies(caminho) {
  return fetch(caminho, { credentials: 'omit', cache: 'no-cache' });
}

/** Deletes every cache that is not the current one, and any entry outside the closed list. */
async function limparTudoQueNaoDevia() {
  for (const nome of await caches.keys()) {
    if (nome !== CACHE) await caches.delete(nome);
  }
  const cache = await caches.open(CACHE);
  for (const pedido of await cache.keys()) {
    const caminho = new URL(pedido.url).pathname;
    if (!permitido(caminho)) await cache.delete(pedido);
  }
}

self.addEventListener('install', (evento) => {
  evento.waitUntil(
    (async () => {
      for (const caminho of [...new Set([CASCA, ...PRECACHE])]) {
        const resposta = await buscarSemCookies(caminho);
        if (!respostaGuardavel(resposta)) throw new Error('precache: ' + caminho);
        await guardar(caminho, resposta);
      }
      // The emergency data is best effort: the page still installs without it.
      try {
        await guardar(DADOS_EMERGENCIA, await buscarSemCookies(DADOS_EMERGENCIA));
      } catch {
        /* offline at install time */
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    (async () => {
      await limparTudoQueNaoDevia();
      await self.clients.claim();
    })(),
  );
});

// The page tells the worker when the person logs out.
self.addEventListener('message', (evento) => {
  if (evento.data && evento.data.tipo === 'sair') evento.waitUntil(limparTudoQueNaoDevia());
});

self.addEventListener('fetch', (evento) => {
  const pedido = evento.request;
  if (pedido.method !== 'GET') return;
  const url = new URL(pedido.url);
  if (url.origin !== self.location.origin) return;
  const caminho = url.pathname;

  // The one /api answer that may work offline.
  // Exact path only: any query string (or another spelling) is just another /api request.
  if (caminho === DADOS_EMERGENCIA && url.search === '') {
    evento.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        try {
          // Always asked without cookies, whatever the page sent.
          const resposta = await buscarSemCookies(caminho);
          if (resposta.ok) {
            await guardar(caminho, resposta.clone());
            return resposta;
          }
          // The server answered with an error (limit, outage): the last good copy is better.
          return (await cache.match(caminho)) || resposta;
        } catch (erro) {
          const guardada = await cache.match(caminho);
          if (guardada) return guardada;
          throw erro;
        }
      })(),
    );
    return;
  }

  // Everything else under /api (data, attachments, session): straight to the network.
  if (caminho.startsWith('/api/')) return;

  // Page loads: the network first; offline, the static shell. Never stored per address.
  if (pedido.mode === 'navigate') {
    evento.respondWith(
      (async () => {
        try {
          return await fetch(pedido);
        } catch (erro) {
          const cache = await caches.open(CACHE);
          const casca = await cache.match(CASCA);
          if (casca) return casca;
          throw erro;
        }
      })(),
    );
    return;
  }

  // Static files of the build: from the cache, else the network (not stored: only the closed
  // list is stored, and it was stored at install).
  if (permitido(caminho)) {
    evento.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        return (await cache.match(caminho)) || fetch(pedido);
      })(),
    );
  }
});
