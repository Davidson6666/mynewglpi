import type {
  FichaCampoExtra,
  FichaCliente,
  FichaEntrada,
  PropostaDaImportacao,
  TipoAtivoFicha,
  VerSenhaDaFicha,
} from '@glpi/shared';
import { api, ErroDaApi } from './api';
import { baixarPorGet } from './baixar';

// The customer sheet in the browser (David, 2026-11-07): the form state, how it becomes the document the API saves, and the calls to
// export, import and show a password. A password is never in a reading: a form field holds "keep" (nothing sent), "set" (the text typed)
// or "erase" (null), and only who may see passwords ever gets a field for it.

export type SenhaForm =
  { modo: 'manter' } | { modo: 'definir'; texto: string } | { modo: 'apagar' };

export interface ExtraForm {
  /** Local key of the row (the id once saved). */
  chave: string;
  id?: string;
  rotulo: string;
  secreto: boolean;
  /** The text of a normal field. */
  valor: string;
  /** A secret field already has a value kept. */
  temValor: boolean;
  /** The value of a secret field. */
  senha: SenhaForm;
}

export interface ContatoForm {
  chave: string;
  id?: string;
  funcao: string;
  nome: string;
  email: string;
  telefone: string;
  extras: ExtraForm[];
}

export interface AtivoForm {
  chave: string;
  id?: string;
  tipo: TipoAtivoFicha;
  nome: string;
  marcaModelo: string;
  ipAcesso: string;
  usuario: string;
  observacoes: string;
  /** Where the equipment is (the network map): the id of a unit and of a sector, or '' for none. */
  unidadeId: string;
  setorId: string;
  temSenha: boolean;
  senha: SenhaForm;
  extras: ExtraForm[];
}

export interface FichaForm {
  geral: {
    inscricaoEstadual: string;
    telefonePrincipal: string;
    horarioFuncionamento: string;
    dataCadastro: string;
    tecnicoResponsavel: string;
  };
  contatos: ContatoForm[];
  ativos: AtivoForm[];
  extras: ExtraForm[];
}

let contador = 0;
const chaveNova = () => `novo-${++contador}`;
const manter: SenhaForm = { modo: 'manter' };

export const novoExtra = (): ExtraForm => ({
  chave: chaveNova(),
  rotulo: '',
  secreto: false,
  valor: '',
  temValor: false,
  senha: manter,
});

export const novoContato = (): ContatoForm => ({
  chave: chaveNova(),
  funcao: '',
  nome: '',
  email: '',
  telefone: '',
  extras: [],
});

export const novoAtivo = (tipo: TipoAtivoFicha = 'roteador'): AtivoForm => ({
  chave: chaveNova(),
  tipo,
  nome: '',
  marcaModelo: '',
  ipAcesso: '',
  usuario: '',
  observacoes: '',
  unidadeId: '',
  setorId: '',
  temSenha: false,
  senha: manter,
  extras: [],
});

const extraDoServidor = (e: FichaCampoExtra): ExtraForm => ({
  chave: e.id,
  id: e.id,
  rotulo: e.rotulo,
  secreto: e.secreto,
  valor: e.valor ?? '',
  temValor: e.temValor,
  senha: manter,
});

/** The form of a reading. */
export function fichaParaForm(f: FichaCliente): FichaForm {
  return {
    geral: {
      inscricaoEstadual: f.geral.inscricaoEstadual ?? '',
      telefonePrincipal: f.geral.telefonePrincipal ?? '',
      horarioFuncionamento: f.geral.horarioFuncionamento ?? '',
      dataCadastro: f.geral.dataCadastro ?? '',
      tecnicoResponsavel: f.geral.tecnicoResponsavel ?? '',
    },
    contatos: f.contatos.map((c) => ({
      chave: c.id,
      id: c.id,
      funcao: c.funcao,
      nome: c.nome ?? '',
      email: c.email ?? '',
      telefone: c.telefone ?? '',
      extras: c.extras.map(extraDoServidor),
    })),
    ativos: f.ativos.map((a) => ({
      chave: a.id,
      id: a.id,
      tipo: a.tipo,
      nome: a.nome ?? '',
      marcaModelo: a.marcaModelo ?? '',
      ipAcesso: a.ipAcesso ?? '',
      usuario: a.usuario ?? '',
      observacoes: a.observacoes ?? '',
      unidadeId: a.unidadeId ?? '',
      setorId: a.setorId ?? '',
      temSenha: a.temSenha,
      senha: manter,
      extras: a.extras.map(extraDoServidor),
    })),
    extras: f.extras.map(extraDoServidor),
  };
}

/** Nothing for "keep", null for "erase", the text for "set". */
function senhaParaEntrada(s: SenhaForm): { senha?: string | null } {
  if (s.modo === 'manter') return {};
  return { senha: s.modo === 'apagar' ? null : s.texto };
}

function extraParaEntrada(e: ExtraForm) {
  const base = { ...(e.id ? { id: e.id } : {}), rotulo: e.rotulo, secreto: e.secreto };
  if (!e.secreto) return { ...base, valor: e.valor };
  const { senha } = senhaParaEntrada(e.senha);
  return senha === undefined ? base : { ...base, valor: senha };
}

/** The document the API saves. `atualizadoEm` is the moment of the reading this edit started from. */
export function formParaEntrada(form: FichaForm, atualizadoEm: string | null): FichaEntrada {
  const g = form.geral;
  return {
    atualizadoEm,
    geral: {
      inscricaoEstadual: g.inscricaoEstadual,
      telefonePrincipal: g.telefonePrincipal,
      horarioFuncionamento: g.horarioFuncionamento,
      dataCadastro: g.dataCadastro === '' ? null : g.dataCadastro,
      tecnicoResponsavel: g.tecnicoResponsavel,
    },
    contatos: form.contatos.map((c) => ({
      ...(c.id ? { id: c.id } : {}),
      funcao: c.funcao,
      nome: c.nome,
      email: c.email,
      telefone: c.telefone,
      extras: c.extras.map(extraParaEntrada),
    })),
    ativos: form.ativos.map((a) => ({
      ...(a.id ? { id: a.id } : {}),
      tipo: a.tipo,
      nome: a.nome,
      marcaModelo: a.marcaModelo,
      ipAcesso: a.ipAcesso,
      usuario: a.usuario,
      ...senhaParaEntrada(a.senha),
      observacoes: a.observacoes,
      // The place is always sent (null clears it); a sector never travels without its unit.
      unidadeId: a.unidadeId === '' ? null : a.unidadeId,
      setorId: a.unidadeId === '' || a.setorId === '' ? null : a.setorId,
      extras: a.extras.map(extraParaEntrada),
    })),
    extras: form.extras.map(extraParaEntrada),
  };
}

/** The proposal of an import, as a form to review. The passwords of the file are set to be saved; who had a password still has one. */
export function propostaParaForm(p: PropostaDaImportacao, atual: FichaCliente): FichaForm {
  const comSenha = new Set(atual.ativos.filter((a) => a.temSenha).map((a) => a.id));
  const localAtual = new Map(atual.ativos.map((a) => [a.id, a] as const));
  const extra = (e: PropostaDaImportacao['ficha']['extras'][number]): ExtraForm => {
    const texto = e.valor ?? '';
    return {
      chave: e.id ?? chaveNova(),
      ...(e.id ? { id: e.id } : {}),
      rotulo: e.rotulo,
      secreto: e.secreto,
      valor: e.secreto ? '' : texto,
      temValor: e.secreto && e.id !== undefined,
      senha: e.secreto && e.valor ? { modo: 'definir', texto: e.valor } : manter,
    };
  };
  return {
    geral: {
      inscricaoEstadual: p.ficha.geral.inscricaoEstadual ?? '',
      telefonePrincipal: p.ficha.geral.telefonePrincipal ?? '',
      horarioFuncionamento: p.ficha.geral.horarioFuncionamento ?? '',
      dataCadastro: p.ficha.geral.dataCadastro ?? '',
      tecnicoResponsavel: p.ficha.geral.tecnicoResponsavel ?? '',
    },
    contatos: p.ficha.contatos.map((c) => ({
      chave: c.id ?? chaveNova(),
      ...(c.id ? { id: c.id } : {}),
      funcao: c.funcao,
      nome: c.nome ?? '',
      email: c.email ?? '',
      telefone: c.telefone ?? '',
      extras: c.extras.map(extra),
    })),
    ativos: p.ficha.ativos.map((a) => ({
      chave: a.id ?? chaveNova(),
      ...(a.id ? { id: a.id } : {}),
      tipo: a.tipo,
      nome: a.nome ?? '',
      marcaModelo: a.marcaModelo ?? '',
      ipAcesso: a.ipAcesso ?? '',
      usuario: a.usuario ?? '',
      observacoes: a.observacoes ?? '',
      // The spreadsheet has no place: whoever was already somewhere keeps it.
      unidadeId: (a.id ? localAtual.get(a.id)?.unidadeId : null) ?? '',
      setorId: (a.id ? localAtual.get(a.id)?.setorId : null) ?? '',
      temSenha: a.id !== undefined && comSenha.has(a.id),
      senha: a.senha ? { modo: 'definir', texto: a.senha } : manter,
      extras: a.extras.map(extra),
    })),
    extras: p.ficha.extras.map(extra),
  };
}

// ---------------------------------------------------------------- calls

const MSG_REDE = 'Não foi possível enviar a planilha. Verifique sua conexão e tente de novo.';

export function salvarFicha(clienteId: string, entrada: FichaEntrada): Promise<FichaCliente> {
  return api<FichaCliente>(`/api/clientes/${clienteId}/ficha`, { metodo: 'PUT', corpo: entrada });
}

export async function senhaDaFicha(
  clienteId: string,
  alvo: VerSenhaDaFicha['alvo'],
  itemId: string,
): Promise<string> {
  const r = await api<{ senha: string }>(`/api/clientes/${clienteId}/ficha/senha`, {
    corpo: { alvo, itemId },
  });
  return r.senha;
}

/** Downloads the sheet as a spreadsheet or a PDF (with the passwords only when asked for). Returns the file name. */
export function exportarFicha(
  clienteId: string,
  formato: 'xlsx' | 'pdf',
  comSenhas: boolean,
): Promise<string> {
  return baixarPorGet(
    `/api/clientes/${clienteId}/ficha/exportar?formato=${formato}&senhas=${comSenhas ? '1' : '0'}`,
    `ficha.${formato}`,
  );
}

/** POST of the spreadsheet; the answer is a PROPOSAL (nothing is saved). */
export async function importarFicha(
  clienteId: string,
  arquivo: File,
): Promise<PropostaDaImportacao> {
  const corpo = new FormData();
  corpo.append('arquivo', arquivo, arquivo.name);
  let r: Response;
  try {
    r = await fetch(`/api/clientes/${clienteId}/ficha/importar`, {
      method: 'POST',
      credentials: 'same-origin',
      body: corpo,
    });
  } catch {
    throw new ErroDaApi(0, MSG_REDE);
  }
  const dados: unknown = await r.json().catch(() => null);
  if (!r.ok) {
    const mensagem = (dados as { mensagem?: unknown } | null)?.mensagem;
    throw new ErroDaApi(r.status, typeof mensagem === 'string' ? mensagem : MSG_REDE);
  }
  return dados as PropostaDaImportacao;
}
