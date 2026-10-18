// Draft of the customer's "Abrir chamado" form, kept on THIS device only (docs/etapa-4.md).
// Rules: a draft younger than 24 h is restored; one of 24 h or more is deleted; it is deleted
// when the ticket is sent, on logout, and when it cannot be read. The 24 h count starts at the
// FIRST save of the draft and is never extended by later edits, so typed text never stays on
// the device longer than the agreed 24 h. It holds only the seven text
// fields of the form (never files) and the send key of the form (step 12: the API uses it so a
// retry after a lost answer never creates a second ticket). It belongs to one user id.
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
  /** Send key of the form (uuid). Missing in drafts saved before step 12. */
  chaveEnvio?: string;
}

/** The part of Storage this module uses (a fake one is enough for the tests). */
export type ArmazemRascunho = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** What a restored draft gives back: the fields and the send key of that form, if any. */
export interface RascunhoRestaurado {
  campos: CamposRascunho;
  chaveEnvio: string | null;
}

export const CAMPOS_VAZIOS: CamposRascunho = {
  maquinaId: '',
  unidadeId: '',
  urgencia: '',
  titulo: '',
  categoriaId: '',
  descricao: '',
  contatoRetorno: '',
};

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function chaveRascunho(usuarioId: string): string {
  return `rascunho-chamado:${usuarioId}`;
}

/**
 * A new send key (uuid v4). crypto.randomUUID exists only in secure contexts (https or
 * localhost); on a plain http address on the store network the same bytes come from
 * getRandomValues, so the form never fails for that reason.
 */
export function gerarChaveEnvio(): string {
  const cripto = globalThis.crypto;
  if (typeof cripto.randomUUID === 'function') return cripto.randomUUID();
  const bytes = new Uint8Array(16);
  cripto.getRandomValues(bytes);
  // Version 4 and the RFC 4122 variant bits.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * The send key of a form that is being filled: created at the first change of any field and
 * kept (the same key goes on every retry) until the ticket is sent.
 */
export function chaveAoAlterar(atual: string | null): string {
  return atual ?? gerarChaveEnvio();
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
  const { iniciadoEm, campos, chaveEnvio } = dados as {
    iniciadoEm?: unknown;
    campos?: unknown;
    chaveEnvio?: unknown;
  };
  if (typeof iniciadoEm !== 'number' || !Number.isFinite(iniciadoEm)) return null;
  if (typeof campos !== 'object' || campos === null) return null;
  if (
    chaveEnvio !== undefined &&
    (typeof chaveEnvio !== 'string' || !REGEX_UUID.test(chaveEnvio))
  ) {
    return null;
  }
  const valores = campos as Record<string, unknown>;
  const limpos: Partial<CamposRascunho> = {};
  for (const campo of CAMPOS_RASCUNHO) {
    const valor = valores[campo];
    if (typeof valor !== 'string') return null;
    limpos[campo] = valor;
  }
  const guardado: RascunhoGuardado = { iniciadoEm, campos: limpos as CamposRascunho };
  if (typeof chaveEnvio === 'string') guardado.chaveEnvio = chaveEnvio;
  return guardado;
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

/** The saved fields and send key, or null when there is no usable draft. */
export function lerRascunhoGuardado(
  usuarioId: string,
  agora = Date.now(),
  armazem = armazemDoAparelho(),
): RascunhoRestaurado | null {
  const guardado = lerGuardado(usuarioId, agora, armazem);
  if (!guardado) return null;
  return { campos: guardado.campos, chaveEnvio: guardado.chaveEnvio ?? null };
}

/** The saved fields, or null when there is no usable draft. */
export function lerRascunho(
  usuarioId: string,
  agora = Date.now(),
  armazem = armazemDoAparelho(),
): CamposRascunho | null {
  return lerRascunhoGuardado(usuarioId, agora, armazem)?.campos ?? null;
}

/** True while a usable draft (younger than 24 h) exists on this device. */
export function temRascunhoVivo(
  usuarioId: string,
  agora = Date.now(),
  armazem = armazemDoAparelho(),
): boolean {
  return lerGuardado(usuarioId, agora, armazem) !== null;
}

/**
 * Saves the fields. A form with nothing typed leaves no draft behind. Returns true when the
 * draft was written. The send key is kept: the one passed in, or else the one already saved
 * for this draft (so a save that does not know the key never drops it).
 */
export function salvarRascunho(
  usuarioId: string,
  campos: CamposRascunho,
  agora = Date.now(),
  armazem = armazemDoAparelho(),
  chaveEnvio?: string,
): boolean {
  if (CAMPOS_RASCUNHO.every((campo) => campos[campo].trim() === '')) {
    apagarRascunho(usuarioId, armazem);
    return false;
  }
  const limpos: Partial<CamposRascunho> = {};
  for (const campo of CAMPOS_RASCUNHO) limpos[campo] = campos[campo];
  // Keep the start of the current draft; an expired one was just deleted, so a new window opens.
  const anterior = lerGuardado(usuarioId, agora, armazem);
  const guardado: RascunhoGuardado = {
    iniciadoEm: anterior?.iniciadoEm ?? agora,
    campos: limpos as CamposRascunho,
  };
  const chave = chaveEnvio ?? anterior?.chaveEnvio;
  if (chave) guardado.chaveEnvio = chave;
  try {
    armazem?.setItem(chaveRascunho(usuarioId), JSON.stringify(guardado));
    return armazem !== null && armazem !== undefined;
  } catch {
    // Quota or private mode: the form keeps working without the draft.
    return false;
  }
}
