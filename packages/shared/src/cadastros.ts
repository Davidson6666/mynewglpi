// Controlled values of the records model (docs/glossario.md, "Valores controlados").

export const TIPOS_CONTRATO = ['avulso', 'mensal', 'por_horas'] as const;
export type TipoContrato = (typeof TIPOS_CONTRATO)[number];

export const ROTULO_TIPO_CONTRATO: Record<TipoContrato, string> = {
  avulso: 'Avulso',
  mensal: 'Mensal',
  por_horas: 'Por horas',
};

// Online/offline is derived from the last contact (estadoDoAgente), not stored.
export const STATUS_AGENTE = ['sem_agente', 'com_agente'] as const;
export type StatusAgente = (typeof STATUS_AGENTE)[number];

export const TIPOS_EVENTO_MAQUINA = [
  'maquina_criada',
  'maquina_desativada',
  'maquina_reativada',
  'troca_usuario',
  'troca_anydesk',
  'troca_sistema',
  'troca_ip',
  // Stage 5 (agent); in the enum now so the history table never has to change.
  'troca_hardware',
  'instalacao_agente',
  'revogacao_agente',
  // Stage 5, step 3: the collected serial differs from the typed one (once per pair of serials).
  'serial_divergente',
  // Stage 5, step 6: the agent updated itself, or refused / undid an update (the reason is a code, never a path).
  'atualizacao_agente',
  'atualizacao_agente_recusada',
  // Stage 5, step 7: a machine that came from an installer was approved or refused by the team.
  'maquina_aprovada',
  'maquina_recusada',
  // Stage 5, step 8: a remote action was asked for, and how it ended (a code, never a path or a message of the system).
  'acao_remota_pedida',
  'acao_remota_concluida',
] as const;
export type TipoEventoMaquina = (typeof TIPOS_EVENTO_MAQUINA)[number];

export const ROTULO_EVENTO_MAQUINA: Record<TipoEventoMaquina, string> = {
  maquina_criada: 'Máquina cadastrada',
  maquina_desativada: 'Máquina desativada',
  maquina_reativada: 'Máquina reativada',
  troca_usuario: 'Troca de usuário',
  troca_anydesk: 'Troca de ID do AnyDesk',
  troca_sistema: 'Troca de sistema operacional',
  troca_ip: 'Troca de IP',
  troca_hardware: 'Troca de hardware',
  instalacao_agente: 'Agente instalado',
  revogacao_agente: 'Agente revogado',
  serial_divergente: 'Serial divergente',
  atualizacao_agente: 'Agente atualizado',
  atualizacao_agente_recusada: 'Atualização do agente recusada',
  maquina_aprovada: 'Máquina aprovada',
  maquina_recusada: 'Máquina recusada',
  acao_remota_pedida: 'Ação remota pedida',
  acao_remota_concluida: 'Ação remota concluída',
};

/** Machine fields a user with only `editar_maquinas` may change (also enforced by a DB trigger). */
export const CAMPOS_OPERACIONAIS_MAQUINA = [
  'usuarioAtual',
  'anydeskId',
  'sistemaOperacional',
  'ipInterno',
  'setorId',
  'modoAcessoPadrao',
  'tags',
] as const;

/** Validates a CNPJ (14 digits and check digits). Accepts punctuation. */
export function cnpjValido(valor: string): boolean {
  const d = valor.replace(/\D/g, '');
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const digito = (base: string) => {
    let soma = 0;
    let peso = base.length - 7;
    for (const c of base) {
      soma += Number(c) * peso;
      peso = peso === 2 ? 9 : peso - 1;
    }
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = digito(d.slice(0, 12));
  const d2 = digito(d.slice(0, 12) + String(d1));
  return d.endsWith(`${d1}${d2}`);
}

export function formatarCnpj(valor: string | null): string {
  const d = (valor ?? '').replace(/\D/g, '');
  if (d.length !== 14) return valor ?? '';
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

/** Days until the warranty ends (negative when expired), or null without a date. */
export function diasParaFimDaGarantia(
  garantiaAte: string | null,
  hoje = new Date(),
): number | null {
  if (!garantiaAte) return null;
  const fim = Date.parse(`${garantiaAte}T00:00:00Z`);
  const base = Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate());
  return Math.round((fim - base) / 86_400_000);
}

/** Warranty alert threshold (days). */
export const GARANTIA_ALERTA_DIAS = 30;
