// Mass-drop fleet alerts (docs/superpowers/specs/2026-11-28-operacao-da-frota-design.md, section 2). Pure: the API takes the samples and
// sends the text, so the rule is tested without a database. Messages carry only counts, the customer name and a link.

/** Key of the whole-fleet total inside `AmostraDaFrota.online` (customer ids are UUIDs, so it never collides). */
export const TODOS = 'TODOS';

export const LIMITE_GERAL_MAQUINAS = 10;
export const LIMITE_GERAL_PERCENTUAL = 20;
export const LIMITE_CLIENTE_MAQUINAS = 5;
export const LIMITE_CLIENTE_PERCENTUAL = 80;

export interface AmostraDaFrota {
  agora: string;
  /** clienteId -> online machines; `TODOS` holds the fleet total. */
  online: Record<string, number>;
}

export type TipoDeQueda = 'geral' | 'cliente';

export interface AlertaDeQueda {
  /** 'geral' or 'cliente:<clienteId>'; the repeat guard (1 hour) is keyed on it. */
  chave: string;
  tipo: TipoDeQueda;
  clienteNome?: string;
  estavamOnline: number;
  pararam: number;
  /** 0-100, one decimal. */
  percentual: number;
}

function quedaDe(antes: number, agora: number, minMaquinas: number, minPercentual: number) {
  const pararam = Math.max(0, antes - agora);
  // Integer comparison: no float rounding at the exact limits.
  if (antes <= 0 || pararam < minMaquinas || pararam * 100 < minPercentual * antes) return null;
  return { pararam, percentual: Math.round((pararam / antes) * 1000) / 10 };
}

export function decidirQuedaEmMassa(
  antes: AmostraDaFrota,
  agora: AmostraDaFrota,
  nomes: Record<string, string>,
): AlertaDeQueda[] {
  const alertas: AlertaDeQueda[] = [];
  const geral = quedaDe(antes.online[TODOS] ?? 0, agora.online[TODOS] ?? 0, LIMITE_GERAL_MAQUINAS, LIMITE_GERAL_PERCENTUAL);
  if (geral) {
    alertas.push({ chave: 'geral', tipo: 'geral', estavamOnline: antes.online[TODOS] ?? 0, ...geral });
  }
  for (const [clienteId, estavam] of Object.entries(antes.online)) {
    if (clienteId === TODOS) continue;
    const q = quedaDe(estavam, agora.online[clienteId] ?? 0, LIMITE_CLIENTE_MAQUINAS, LIMITE_CLIENTE_PERCENTUAL);
    if (!q) continue;
    alertas.push({
      chave: `cliente:${clienteId}`,
      tipo: 'cliente',
      clienteNome: nomes[clienteId] ?? 'cliente',
      estavamOnline: estavam,
      ...q,
    });
  }
  return alertas;
}

export function textoDoAlerta(a: AlertaDeQueda, appUrl: string): string {
  const quem = a.tipo === 'geral' ? 'Queda na frota' : `Queda no cliente ${a.clienteNome ?? 'cliente'}`;
  const pct = a.percentual.toFixed(1).replace('.', ',');
  return `${quem}: ${a.pararam} de ${a.estavamOnline} máquinas pararam de responder em 15 min (${pct}%).\n${appUrl}/frota`;
}
