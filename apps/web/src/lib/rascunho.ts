// Draft of the customer's "Abrir chamado" form, kept on THIS device only (docs/etapa-4.md).
// Rules: a draft younger than 24 h is restored; one of 24 h or more is deleted; it is deleted
// when the ticket is sent, on logout, and when it cannot be read. The 24 h count starts at the
// FIRST save of the draft and is never extended by later edits, so typed text never stays on
// the device longer than the agreed 24 h. It holds only the seven text
// fields of the form (never files), and it belongs to one user id.
// Every storage access is wrapped: private mode or blocked site data must not break the form.

export const VALIDADE_RASCUNHO_MS = 24 * 60 * 60 * 1000;

export const CAMPOS_RASCUNHO = [
  'maquinaId',
  'unidadeId',
  'urgencia',
  'titulo',
  'categoriaId',
  'descricao',
  'contatoRetorno',
] as const;

export type CamposRascunho = Record<(typeof CAMPOS_RASCUNHO)[number], string>;

interface RascunhoGuardado {
  /** Epoch ms of the FIRST save of this draft. Later saves keep it: the 24 h do not restart. */
  iniciadoEm: number;
  campos: CamposRascunho;
}

/** The part of Storage this module uses (a fake one is enough for the tests). */
export type ArmazemRascunho = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const CAMPOS_VAZIOS: CamposRascunho = {
  maquinaId: '',
  unidadeId: '',
  urgencia: '',
  titulo: '',
  categoriaId: '',
  descricao: '',
  contatoRetorno: '',
};

export function chaveRascunho(usuarioId: string): string {
  return `rascunho-chamado:${usuarioId}`;
}

/** This device's localStorage, or null when the browser refuses access. */
export function armazemDoAparelho(): ArmazemRascunho | null {
  try {
    const armazem: ArmazemRascunho | undefined = globalThis.localStorage;
    return armazem ?? null;
  } catch {
    return null;
  }
}

/** Accepts only the expected shape; anything else counts as unreadable. */
function interpretar(bruto: string): RascunhoGuardado | null {
  let dados: unknown;
  try {
    dados = JSON.parse(bruto);
  } catch {
    return null;
  }
  if (typeof dados !== 'object' || dados === null) return null;
  const { iniciadoEm, campos } = dados as { iniciadoEm?: unknown; campos?: unknown };
  if (typeof iniciadoEm !== 'number' || !Number.isFinite(iniciadoEm)) return null;
  if (typeof campos !== 'object' || campos === null) return null;
  const valores = campos as Record<string, unknown>;
  const limpos: Partial<CamposRascunho> = {};
  for (const campo of CAMPOS_RASCUNHO) {
    const valor = valores[campo];
    if (typeof valor !== 'string') return null;
    limpos[campo] = valor;
  }
  return { iniciadoEm, campos: limpos as CamposRascunho };
}

/** Announced on logout so an open form cancels its pending (debounced) save. */
export const EVENTO_SAIDA_RASCUNHO = 'glpi:saida-rascunho';

/**
 * Logout: first tell the open form to drop any save still waiting for its 500 ms timer (it
 * would otherwise re-create the draft right after we delete it, leaving the text on a shared
 * device), then delete the draft.
 */
export function encerrarRascunho(
  usuarioId: string,
  armazem = armazemDoAparelho(),
  alvo: EventTarget | null = typeof window === 'undefined' ? null : window,
): void {
  alvo?.dispatchEvent(new Event(EVENTO_SAIDA_RASCUNHO));
  apagarRascunho(usuarioId, armazem);
}

export function apagarRascunho(usuarioId: string, armazem = armazemDoAparelho()): void {
  try {
    armazem?.removeItem(chaveRascunho(usuarioId));
  } catch {
    // Nothing could have been saved in a storage that refuses access.
  }
}

/**
 * The stored draft, or null when there is no usable one. An expired (24 h or more since the
 * first save), future-dated or unreadable draft is deleted on the way.
 */
function lerGuardado(
  usuarioId: string,
  agora: number,
  armazem: ArmazemRascunho | null,
): RascunhoGuardado | null {
  let bruto: string | null;
  try {
    bruto = armazem?.getItem(chaveRascunho(usuarioId)) ?? null;
  } catch {
    return null;
  }
  if (bruto === null) return null;
  const guardado = interpretar(bruto);
  if (
    !guardado ||
    guardado.iniciadoEm > agora ||
    agora - guardado.iniciadoEm >= VALIDADE_RASCUNHO_MS
  ) {
    apagarRascunho(usuarioId, armazem);
    return null;
  }
  return guardado;
}

/** The saved fields, or null when there is no usable draft. */
export function lerRascunho(
  usuarioId: string,
  agora = Date.now(),
  armazem = armazemDoAparelho(),
): CamposRascunho | null {
  return lerGuardado(usuarioId, agora, armazem)?.campos ?? null;
}

/**
 * Saves the fields. A form with nothing typed leaves no draft behind. Returns true when the
 * draft was written.
 */
export function salvarRascunho(
  usuarioId: string,
  campos: CamposRascunho,
  agora = Date.now(),
  armazem = armazemDoAparelho(),
): boolean {
  if (CAMPOS_RASCUNHO.every((campo) => campos[campo].trim() === '')) {
    apagarRascunho(usuarioId, armazem);
    return false;
  }
  const limpos: Partial<CamposRascunho> = {};
  for (const campo of CAMPOS_RASCUNHO) limpos[campo] = campos[campo];
  // Keep the start of the current draft; an expired one was just deleted, so a new window opens.
  const iniciadoEm = lerGuardado(usuarioId, agora, armazem)?.iniciadoEm ?? agora;
  const guardado: RascunhoGuardado = { iniciadoEm, campos: limpos as CamposRascunho };
  try {
    armazem?.setItem(chaveRascunho(usuarioId), JSON.stringify(guardado));
    return armazem !== null && armazem !== undefined;
  } catch {
    // Quota or private mode: the form keeps working without the draft.
    return false;
  }
}
