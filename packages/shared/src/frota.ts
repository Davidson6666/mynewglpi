import { estadoDoAgente } from './agente.js';

// The fleet summary (docs/superpowers/specs/2026-11-28-operacao-da-frota-design.md, section 3). Pure: the API reads the machines and the
// page only draws what this returns, so the whole count is tested without a database or a browser.

export interface MaquinaDaFrota {
  id: string;
  nome: string;
  clienteId: string;
  clienteNome: string;
  statusAgente: string;
  ultimoContatoEm: string | null;
  /** Version of the active agent (null when there is none). */
  versao: string | null;
}

export interface ResumoDaFrota {
  geradoEm: string;
  totais: {
    maquinas: number;
    semAgente: number;
    comAgente: number;
    online: number;
    offline: number;
    /** With an agent, but it never spoke. They are also counted in "offline". */
    nuncaFalaram: number;
  };
  /** Only machines WITH an agent; the percentage is over them. Newest version first, "desconhecida" last. */
  porVersao: { versao: string; maquinas: number; online: number; percentual: number }[];
  porCliente: {
    clienteId: string;
    clienteNome: string;
    maquinas: number;
    comAgente: number;
    online: number;
    offline: number;
    /** Stopped for at least 1 (or 7) whole days. A machine that never spoke has no date and is not counted here. */
    offlineMais1Dia: number;
    offlineMais7Dias: number;
    versoes: string[];
  }[];
  /** Machines with an agent that are offline: stopped ones (oldest first), then the ones that never spoke. */
  semContato: {
    maquinaId: string;
    nome: string;
    clienteId: string;
    clienteNome: string;
    versao: string;
    ultimoContatoEm: string | null;
    situacao: 'nunca_falou' | 'parou_de_falar';
    diasParada: number | null;
  }[];
}

export const VERSAO_DESCONHECIDA = 'desconhecida';
const DIA_MS = 24 * 60 * 60 * 1000;

function versaoOuDesconhecida(v: string | null): string {
  return v && /^\d+(\.\d+){0,3}$/.test(v) ? v : VERSAO_DESCONHECIDA;
}

/** Newest first; "desconhecida" always last. */
function compararVersoes(a: string, b: string): number {
  if (a === b) return 0;
  if (a === VERSAO_DESCONHECIDA) return 1;
  if (b === VERSAO_DESCONHECIDA) return -1;
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

const umaCasa = (n: number) => Math.round(n * 10) / 10;

export function resumoDaFrota(maquinas: MaquinaDaFrota[], agora: Date = new Date()): ResumoDaFrota {
  const totais = { maquinas: maquinas.length, semAgente: 0, comAgente: 0, online: 0, offline: 0, nuncaFalaram: 0 };
  const versoes = new Map<string, { maquinas: number; online: number }>();
  const clientes = new Map<string, ResumoDaFrota['porCliente'][number] & { _versoes: Set<string> }>();
  const semContato: ResumoDaFrota['semContato'] = [];

  for (const mq of maquinas) {
    let c = clientes.get(mq.clienteId);
    if (!c) {
      c = {
        clienteId: mq.clienteId,
        clienteNome: mq.clienteNome,
        maquinas: 0,
        comAgente: 0,
        online: 0,
        offline: 0,
        offlineMais1Dia: 0,
        offlineMais7Dias: 0,
        versoes: [],
        _versoes: new Set(),
      };
      clientes.set(mq.clienteId, c);
    }
    c.maquinas++;
    const estado = estadoDoAgente(mq.statusAgente, mq.ultimoContatoEm, agora);
    if (estado === 'sem_agente') {
      totais.semAgente++;
      continue;
    }
    totais.comAgente++;
    c.comAgente++;
    const versao = versaoOuDesconhecida(mq.versao);
    c._versoes.add(versao);
    const v = versoes.get(versao) ?? { maquinas: 0, online: 0 };
    v.maquinas++;
    versoes.set(versao, v);
    if (estado === 'online') {
      totais.online++;
      c.online++;
      v.online++;
      continue;
    }
    totais.offline++;
    c.offline++;
    if (!mq.ultimoContatoEm) {
      totais.nuncaFalaram++;
      semContato.push({
        maquinaId: mq.id, nome: mq.nome, clienteId: mq.clienteId, clienteNome: mq.clienteNome, versao,
        ultimoContatoEm: null, situacao: 'nunca_falou', diasParada: null,
      });
      continue;
    }
    const dias = Math.max(0, Math.floor((agora.getTime() - new Date(mq.ultimoContatoEm).getTime()) / DIA_MS));
    if (dias >= 1) c.offlineMais1Dia++;
    if (dias >= 7) c.offlineMais7Dias++;
    semContato.push({
      maquinaId: mq.id, nome: mq.nome, clienteId: mq.clienteId, clienteNome: mq.clienteNome, versao,
      ultimoContatoEm: mq.ultimoContatoEm, situacao: 'parou_de_falar', diasParada: dias,
    });
  }

  const porVersao = [...versoes.entries()]
    .map(([versao, v]) => ({
      versao,
      maquinas: v.maquinas,
      online: v.online,
      percentual: totais.comAgente ? umaCasa((v.maquinas / totais.comAgente) * 100) : 0,
    }))
    .sort((a, b) => compararVersoes(a.versao, b.versao));

  const porCliente = [...clientes.values()]
    .map(({ _versoes, ...c }) => ({ ...c, versoes: [..._versoes].sort(compararVersoes) }))
    .sort((a, b) => b.offlineMais1Dia - a.offlineMais1Dia || a.clienteNome.localeCompare(b.clienteNome, 'pt-BR'));

  semContato.sort((a, b) => {
    if (a.situacao !== b.situacao) return a.situacao === 'parou_de_falar' ? -1 : 1;
    if (a.situacao === 'nunca_falou') return a.nome.localeCompare(b.nome, 'pt-BR');
    return (b.diasParada ?? 0) - (a.diasParada ?? 0) || a.nome.localeCompare(b.nome, 'pt-BR');
  });

  return { geradoEm: agora.toISOString(), totais, porVersao, porCliente, semContato };
}
