// The network map of a customer (David, 2026-11-14; docs/superpowers/specs/2026-11-14-mapa-de-rede-design.md): the warnings the team sees on
// the "Rede" tab, worked out ONLY from what the agent already sends (the main IPv4 of each machine) and from the network equipment typed in
// the customer sheet. Pure and shared, so the rules are tested once. Everything is judged inside ONE unit: two units may legitimately use the
// same 192.168.0.x range.

export interface MaquinaDaRede {
  id: string;
  nome: string;
  unidadeId: string;
  /** The main IPv4 of the machine (the first one the agent reports), or null. */
  ip: string | null;
  /** The machine has an agent (without one, a missing IP is not a problem to report). */
  temAgente: boolean;
}

export interface EquipamentoDaRede {
  id: string;
  nome: string;
  /** Null: no place defined; such equipment never takes part in a warning. */
  unidadeId: string | null;
  /** What was typed in "IP / acesso local" (it may carry words after the address). */
  ipAcesso: string | null;
}

export const TIPOS_AVISO_DE_REDE = [
  'ip_repetido',
  'ip_igual_a_equipamento',
  'sem_ip',
  'fora_da_faixa',
] as const;
export type TipoAvisoDeRede = (typeof TIPOS_AVISO_DE_REDE)[number];

export const TITULO_AVISO_DE_REDE: Record<TipoAvisoDeRede, string> = {
  ip_repetido: 'IP repetido na mesma unidade',
  ip_igual_a_equipamento: 'IP igual ao de um equipamento de rede',
  sem_ip: 'Máquina com agente e sem IP',
  fora_da_faixa: 'Máquina fora da faixa de IP da unidade',
};

export interface ItemDeAvisoDeRede {
  maquinaIds: string[];
  equipamentoIds: string[];
  texto: string;
}

export interface AvisoDeRede {
  tipo: TipoAvisoDeRede;
  titulo: string;
  itens: ItemDeAvisoDeRede[];
}

const IPV4 = /\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g;

function ipValido(partes: string[]): boolean {
  return partes.length === 4 && partes.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}

/** The first valid IPv4 address written inside a text ("http://192.168.1.254:8080 (admin)" gives 192.168.1.254), or null. */
export function primeiroIpv4(texto: string | null | undefined): string | null {
  for (const m of (texto ?? '').matchAll(IPV4)) {
    const partes = [m[1], m[2], m[3], m[4]] as string[];
    if (ipValido(partes)) return partes.map((p) => String(Number(p))).join('.');
  }
  return null;
}

/** An IP exactly as the agent sends it (nothing around it), or null when it is not a valid IPv4. */
function ipDaMaquina(ip: string | null): string | null {
  if (ip === null) return null;
  const partes = ip.trim().split('.');
  return ipValido(partes) ? partes.map((p) => String(Number(p))).join('.') : null;
}

const faixaDe = (ip: string) => ip.split('.').slice(0, 3).join('.');
const semDhcp = (ip: string) => ip.startsWith('169.254.');

function porUnidade<T extends { unidadeId: string }>(lista: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of lista) m.set(x.unidadeId, [...(m.get(x.unidadeId) ?? []), x]);
  return m;
}

/** The share of the machines with an IP that the commonest range must cover before another range is called "out of the range". */
const PARTE_DA_FAIXA = 0.6;
const MINIMO_DE_MAQUINAS_PARA_A_FAIXA = 3;

/** The warnings of a customer: only the kinds that have something to say, always in the order of TIPOS_AVISO_DE_REDE. */
export function avisosDeRede(
  maquinas: MaquinaDaRede[],
  equipamentos: EquipamentoDaRede[],
): AvisoDeRede[] {
  const itens: Record<TipoAvisoDeRede, ItemDeAvisoDeRede[]> = {
    ip_repetido: [],
    ip_igual_a_equipamento: [],
    sem_ip: [],
    fora_da_faixa: [],
  };

  for (const [unidadeId, daUnidade] of porUnidade(maquinas)) {
    const comIp = daUnidade
      .map((m) => ({ m, ip: ipDaMaquina(m.ip) }))
      .filter((x): x is { m: MaquinaDaRede; ip: string } => x.ip !== null);

    // The same IP in two or more machines.
    const porIp = new Map<string, MaquinaDaRede[]>();
    for (const { m, ip } of comIp) porIp.set(ip, [...(porIp.get(ip) ?? []), m]);
    for (const [ip, grupo] of porIp) {
      if (grupo.length < 2) continue;
      itens.ip_repetido.push({
        maquinaIds: grupo.map((m) => m.id),
        equipamentoIds: [],
        texto: `${ip} está em ${grupo.map((m) => m.nome).join(' e ')}.`,
      });
    }

    // A machine with the IP of a piece of equipment of the same unit.
    for (const e of equipamentos.filter((x) => x.unidadeId === unidadeId)) {
      const ipDoEquipamento = primeiroIpv4(e.ipAcesso);
      if (!ipDoEquipamento) continue;
      for (const m of porIp.get(ipDoEquipamento) ?? []) {
        itens.ip_igual_a_equipamento.push({
          maquinaIds: [m.id],
          equipamentoIds: [e.id],
          texto: `${m.nome} usa o IP de ${e.nome} (${ipDoEquipamento}).`,
        });
      }
    }

    // An agent that reported no IP.
    for (const m of daUnidade) {
      if (m.temAgente && ipDaMaquina(m.ip) === null) {
        itens.sem_ip.push({
          maquinaIds: [m.id],
          equipamentoIds: [],
          texto: `${m.nome} não informou o IP.`,
        });
      }
    }

    // The range most machines use; a machine outside it is reported. Machines without DHCP (169.254) never make the range.
    const base = comIp.filter((x) => !semDhcp(x.ip));
    if (base.length >= MINIMO_DE_MAQUINAS_PARA_A_FAIXA) {
      const contagem = new Map<string, number>();
      for (const { ip } of base) contagem.set(faixaDe(ip), (contagem.get(faixaDe(ip)) ?? 0) + 1);
      const [faixa, quantas] = [...contagem.entries()].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
      if (quantas / base.length >= PARTE_DA_FAIXA) {
        for (const { m, ip } of comIp) {
          if (semDhcp(ip) || faixaDe(ip) !== faixa) {
            itens.fora_da_faixa.push({
              maquinaIds: [m.id],
              equipamentoIds: [],
              texto: `${m.nome} está em ${ip}; a unidade usa ${faixa}.x.`,
            });
          }
        }
      }
    }
  }

  return TIPOS_AVISO_DE_REDE.filter((t) => itens[t].length > 0).map((tipo) => ({
    tipo,
    titulo: TITULO_AVISO_DE_REDE[tipo],
    itens: itens[tipo],
  }));
}

// ---------- What GET /api/clientes/:id/rede answers ----------

export interface MaquinaNaRede {
  id: string;
  nome: string;
  /** The main IPv4 (the one the warnings compare), or null. */
  ip: string | null;
  /** How the main interface connects, from the latest inventory; null when the agent does not tell. */
  conexao: 'wifi' | 'cabo' | 'outro' | null;
  statusAgente: string;
  ultimoContatoEm: string | null;
}

export interface EquipamentoNaRede {
  id: string;
  nome: string | null;
  tipo: string;
  marcaModelo: string | null;
  ipAcesso: string | null;
}

export interface SetorDaRede {
  /** Null: "Sem setor" of the unit. */
  id: string | null;
  nome: string;
  maquinas: MaquinaNaRede[];
  equipamentos: EquipamentoNaRede[];
}

export interface UnidadeDaRede {
  id: string;
  nome: string;
  ativa: boolean;
  setores: SetorDaRede[];
}

export interface RedeDoCliente {
  unidades: UnidadeDaRede[];
  /** Network equipment whose unit was not told yet. */
  semLocal: EquipamentoNaRede[];
  avisos: AvisoDeRede[];
}
