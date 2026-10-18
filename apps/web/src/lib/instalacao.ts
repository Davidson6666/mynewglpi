// Install banner of the portal (step 12). The browser offers "install" through the
// beforeinstallprompt event. It can fire on the login screen, before the person signs in, so the
// listener starts with the app (main.tsx) and keeps the event until the banner can show it.
// The banner itself appears only after login (Casca). A "not now" hides it for 30 days; that
// choice is a device preference, kept in localStorage, never in the account.

export const CHAVE_INSTALACAO_DISPENSADA = 'instalacao-dispensada-ate';
export const DIAS_DISPENSA_INSTALACAO = 30;

const MS_DIA = 24 * 60 * 60 * 1000;

/** The browser's install offer (not in the standard DOM typings). */
export interface EventoInstalacao extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

/** "Not now" pressed at `agora`: no banner until 30 days later (epoch ms). */
export function calcularDispensaAte(agora: Date): number {
  return agora.getTime() + DIAS_DISPENSA_INSTALACAO * MS_DIA;
}

/**
 * The banner shows only when the browser offered the install, the app is not installed yet and
 * the 30 days of "not now" are over. A missing, NaN or infinite `dispensadoAte` counts as "never
 * dismissed".
 */
export function deveMostrarInstalacao({
  agora,
  dispensadoAte,
  jaInstalado,
  temEvento,
}: {
  agora: Date;
  dispensadoAte: number | null;
  jaInstalado: boolean;
  temEvento: boolean;
}): boolean {
  if (!temEvento || jaInstalado) return false;
  if (dispensadoAte === null || !Number.isFinite(dispensadoAte)) return true;
  return agora.getTime() >= dispensadoAte;
}

/** The stored "not now" time, or null when there is none or it is not a number. */
export function lerDispensaAte(): number | null {
  try {
    const bruto = globalThis.localStorage?.getItem(CHAVE_INSTALACAO_DISPENSADA) ?? null;
    if (bruto === null || bruto.trim() === '') return null;
    const valor = Number(bruto);
    return Number.isFinite(valor) ? valor : null;
  } catch {
    // Storage refused (private mode, blocked data): the banner just shows again next time.
    return null;
  }
}

export function guardarDispensa(agora: Date): number {
  const ate = calcularDispensaAte(agora);
  try {
    globalThis.localStorage?.setItem(CHAVE_INSTALACAO_DISPENSADA, String(ate));
  } catch {
    // Nothing to do: the banner will show again when storage works.
  }
  return ate;
}

/** Whether this page already runs as an installed app (standalone window or iOS home screen). */
export function jaInstaladoNoAparelho(): boolean {
  if (typeof window === 'undefined') return false;
  const emTelaCheia =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const nav = navigator as Navigator & { standalone?: boolean };
  return emTelaCheia || nav.standalone === true;
}

// ---------- Event store (read with useSyncExternalStore) ----------

export interface EstadoInstalacao {
  /** The offer the browser made and that has not been used yet; null when there is none. */
  evento: EventoInstalacao | null;
  /** The app was installed (appinstalled seen) or runs as an installed app. */
  instalado: boolean;
}

let estado: EstadoInstalacao = { evento: null, instalado: false };
let iniciado = false;
const ouvintes = new Set<() => void>();

function mudar(proximo: EstadoInstalacao): void {
  estado = proximo;
  for (const ouvinte of ouvintes) ouvinte();
}

/**
 * Starts listening for the browser's install offer. Called once from main.tsx, before the first
 * screen, so an offer made on the login screen is not missed. Calling it again does nothing.
 */
export function iniciarInstalacao(): void {
  if (iniciado || typeof window === 'undefined') return;
  iniciado = true;
  estado = { ...estado, instalado: jaInstaladoNoAparelho() };
  window.addEventListener('beforeinstallprompt', (e) => {
    // Keep the offer for later: the browser would show its own bar otherwise.
    e.preventDefault();
    mudar({ ...estado, evento: e as EventoInstalacao });
  });
  window.addEventListener('appinstalled', () => {
    mudar({ evento: null, instalado: true });
  });
}

/** The offer has been used (install asked, or answered): it cannot be shown again. */
export function gastarEvento(): void {
  mudar({ ...estado, evento: null });
}

export function assinarInstalacao(ouvinte: () => void): () => void {
  ouvintes.add(ouvinte);
  return () => {
    ouvintes.delete(ouvinte);
  };
}

export function obterEstadoInstalacao(): EstadoInstalacao {
  return estado;
}
