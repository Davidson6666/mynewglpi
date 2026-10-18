// Installable portal (docs/etapa-4.md, step 12): registers the hand-written service worker
// (public/sw.js) and cleans the device's caches when the person logs out.

/** Prefix of the only cache the worker uses (keep in sync with public/sw.js). */
export const PREFIXO_CACHE = 'cybertec-casca-';

/** Registers the worker in the production build only (in development the files are not built). */
export function registrarServicoDeCache(): void {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Without the worker the portal still works; only the offline emergency page is lost.
    });
  });
}

/**
 * On logout nothing of the account may stay in a cache of this device. The worker keeps none (it
 * stores a closed list of public files), so this is a second lock: tell the worker to delete
 * anything outside its list, and delete here every cache that is not the worker's own. It never
 * blocks the logout: errors are swallowed on purpose.
 */
export async function limparCachesAoSair(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const registro = await navigator.serviceWorker.getRegistration();
      registro?.active?.postMessage({ tipo: 'sair' });
    }
    if ('caches' in window) {
      for (const nome of await caches.keys()) {
        if (!nome.startsWith(PREFIXO_CACHE)) await caches.delete(nome);
      }
    }
  } catch {
    // Best effort.
  }
}
