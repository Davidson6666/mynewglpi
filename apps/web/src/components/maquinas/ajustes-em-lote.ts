// The batch of the Windows tweaks (2026-11-21): one request per marked tweak, in the order of the screen, never repeated. The screen sends them
// one after the other and stops at the first failure (docs/superpowers/specs/2026-11-21-tela-de-ajustes-como-o-christitus.md).

export type AcaoDeAjuste = 'ajuste_aplicar' | 'ajuste_desfazer';

const PENDENTES = new Set(['aguardando', 'em_execucao']);

/**
 * The server takes ONE pending action per machine, so the batch waits for the answer of a request before it asks the next one.
 * Asks `buscar` for the state of the action until it is no longer pending; returns that state, or null when the attempts run out.
 */
export async function esperarResposta(
  buscar: () => Promise<string>,
  opcoes: { espera: () => Promise<void>; tentativas: number },
): Promise<string | null> {
  for (let i = 0; i < opcoes.tentativas; i++) {
    const estado = await buscar();
    if (!PENDENTES.has(estado)) return estado;
    if (i < opcoes.tentativas - 1) await opcoes.espera();
  }
  return null;
}

export function sequenciaDoLote(marcados: readonly string[], acao: AcaoDeAjuste): { acao: AcaoDeAjuste; alvo: string }[] {
  const vistos = new Set<string>();
  const pedidos: { acao: AcaoDeAjuste; alvo: string }[] = [];
  for (const alvo of marcados) {
    if (vistos.has(alvo)) continue;
    vistos.add(alvo);
    pedidos.push({ acao, alvo });
  }
  return pedidos;
}
