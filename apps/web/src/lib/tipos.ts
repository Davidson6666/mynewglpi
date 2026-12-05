import type { Perfil, Permissao, PermissaoIndividual, TipoUsuario } from '@glpi/shared';

// Response shapes of the user management endpoints (apps/api/src/usuarios/rotas.ts).

export interface UsuarioResumo {
  id: string;
  nome: string;
  email: string;
  tipo: TipoUsuario;
  ativo: boolean;
  mfaAtivo: boolean;
  ultimoLoginEm: string | null;
  perfis: Perfil[];
  clientes: string[];
}

export interface UsuarioDetalhado extends Omit<UsuarioResumo, 'clientes'> {
  individuais: PermissaoIndividual[];
  efetivas: Permissao[];
}

export interface PerfilDisponivel {
  codigo: Perfil;
  nome: string;
  tipo: TipoUsuario;
  permissoes: Permissao[];
  podeConceder: boolean;
}

export interface ConvitePendente {
  id: string;
  email: string;
  perfil: Perfil;
  cliente: string | null;
  criadoEm: string;
  expiraEm: string;
}

// ---------- Stage 2: records ----------

export interface ClienteResumo {
  id: string;
  codigoCliente: string;
  nome: string;
  nomeFantasia: string | null;
  cnpj: string | null;
  ativo: boolean;
  maquinasAtivas: number;
  /** Of the active ones, those whose agent talked in the last 15 minutes. */
  maquinasOnline: number;
  /** Installed by a deployment code and waiting for the team to approve. */
  maquinasAguardando: number;
  naCarteira: boolean;
}

export interface Setor {
  id: string;
  unidadeId: string;
  nome: string;
  ativo: boolean;
}

export interface Unidade {
  id: string;
  clienteId: string;
  nome: string;
  endereco: string | null;
  responsavelLocal: string | null;
  ativo: boolean;
  maquinasAtivas: number;
  setores: Setor[];
}

export interface Contrato {
  id: string;
  tipo: 'avulso' | 'mensal' | 'por_horas';
  horasIncluidas: string | null;
  inicio: string;
  fim: string | null;
  ativo: boolean;
}

export interface ClienteDetalhe {
  id: string;
  codigoCliente: string;
  razaoSocial: string;
  nomeFantasia: string | null;
  cnpj: string | null;
  endereco: string | null;
  observacoesInternas: string | null;
  ativo: boolean;
  /** The team may send remote actions to the machines of this customer (born off). */
  acoesRemotasAtivas: boolean;
  unidades: Unidade[];
  contratos: Contrato[];
  tecnicos: { id: string; nome: string }[];
  usuariosCliente: {
    id: string;
    nome: string;
    email: string;
    ativo: boolean;
    unidadeIds: string[];
  }[];
}

export interface MaquinaResumo {
  id: string;
  nome: string;
  clienteId: string;
  unidadeId: string;
  unidade: string;
  setorId: string | null;
  setor: string | null;
  usuarioAtual: string | null;
  patrimonio: string | null;
  sistemaOperacional: string | null;
  ipInterno: string | null;
  statusAgente: string;
  ultimoContatoEm: string | null;
  ativo: boolean;
  /** Came from an installer by a customer code and waits for the team to approve it (customers never see it). */
  pendenteAprovacao: boolean;
  /** The machine score (team only; null without inventory). */
  nota?: number | null;
  faixa?: import('@glpi/shared').FaixaNota | null;
  /** The active agent is the legacy one (Windows 7 / Server 2008 R2, inventory only). Team only. */
  agenteLegado?: boolean;
  /** Version of the active agent (team only; null without an agent). */
  versaoAgente?: string | null;
  /** The upgrade verdict, whether the memory is soldered and the free slots (team only, 2026-11-16; null without inventory). */
  veredito?: import('@glpi/shared').VereditoDeUpgrade | null;
  memoriaSoldada?: boolean | null;
  slotsLivres?: number | null;
  /** When the machine was registered (team only, 2026-12-05). */
  cadastradaEm?: string | null;
}

export interface MaquinaFicha {
  id: string;
  nome: string;
  clienteId: string;
  unidadeId: string;
  setorId: string | null;
  patrimonio: string | null;
  serial: string | null;
  usuarioAtual: string | null;
  sistemaOperacional: string | null;
  ipInterno: string | null;
  /** Team only. The ID itself is revealed on demand (audited). */
  temAnydesk?: boolean;
  /** Team only: the active agent is the legacy one (inventory only). */
  agenteLegado?: boolean;
  modoAcessoPadrao: import('@glpi/shared').ModoAcesso;
  statusAgente: 'sem_agente' | 'com_agente';
  ultimoContatoEm: string | null;
  /** Fields whose current value came from the agent (the rest was typed). */
  camposColetados: string[];
  garantiaAte: string | null;
  notaFiscal: string | null;
  ativo: boolean;
  pendenteAprovacao: boolean;
  cliente: { id: string; nome: string; codigo: string };
  unidade: { id: string; nome: string };
  setor: { id: string; nome: string | null } | null;
  tags: string[];
}

export interface EventoMaquina {
  id: string;
  tipo: import('@glpi/shared').TipoEventoMaquina;
  // Mostly text; hardware changes carry nested values, so the type stays open.
  dadosAnteriores: Record<string, unknown> | null;
  dadosNovos: Record<string, unknown> | null;
  ocorridoEm: string;
  autor: string | null;
}

export interface ResultadoBusca {
  clientes: { id: string; codigoCliente: string; nome: string }[];
  maquinas: {
    id: string;
    nome: string;
    cliente: string;
    unidade: string;
    setor: string | null;
    usuarioAtual: string | null;
    correspondencia: 'nome' | 'ip' | 'usuario' | 'serial' | 'patrimonio' | 'cliente' | null;
    ipInterno: string | null;
    serial: string | null;
    patrimonio: string | null;
    sensivel: boolean;
  }[];
}

export interface Carteira {
  tecnicos: { id: string; nome: string; email: string; clienteIds: string[] }[];
  clientes: { id: string; codigoCliente: string; nome: string }[];
}

export interface PreviaImportacao {
  tipo: import('@glpi/shared').TipoImportacao;
  total: number;
  validas: number;
  comErro: number;
  erros: { linha: number; resumo: string; mensagens: string[] }[];
  amostra: { linha: number; resumo: string }[];
}

// ---------- Stage 3: tickets ----------

type U = import('@glpi/shared').Urgencia;
type S = import('@glpi/shared').StatusChamado;

export interface ChamadoFila {
  id: string;
  numero: number;
  codigoCliente: string;
  cliente: string;
  titulo: string;
  urgenciaDeclarada: U;
  urgenciaConfirmada: U | null;
  status: S;
  responsavel: string | null;
  responsavelId: string | null;
  abertoEm: string;
  primeiroAtendimentoEm: string | null;
  prazoPrimeiroAtendimento: string;
  prazoResolucao: string | null;
  maquina: string | null;
  /** The customer wrote after the team's last action (API: CLIENTE_RESPONDEU). */
  clienteRespondeu: boolean;
}

export interface ChamadoDetalhe {
  id: string;
  numero: number;
  numeroExibido: string;
  cliente: { id: string; nome: string; codigo: string };
  unidade: { id: string; nome: string | null } | null;
  setor: { id: string; nome: string | null } | null;
  maquina: {
    id: string;
    nome: string;
    temAnydesk: boolean;
    modoAcessoPadrao: import('@glpi/shared').ModoAcesso;
  } | null;
  solicitanteNome: string | null;
  /** Opened on the portal of a computer: the name was told by the person, not proven. */
  viaComputador?: boolean;
  /** Other phone or extension the customer gave for the reply (portal, step 8). */
  contatoRetorno?: string | null;
  titulo: string;
  descricao: string;
  urgenciaDeclarada: U;
  urgenciaConfirmada: U | null;
  status: S;
  responsavel: { id: string; nome: string | null } | null;
  abertoEm: string;
  primeiroAtendimentoEm: string | null;
  prazoPrimeiroAtendimento: string;
  prazoResolucao: string | null;
  resolvidoEm: string | null;
  prazoConfirmacao: string | null;
  fechadoEm: string | null;
  resumoSolucao: string | null;
  /** The customer wrote after the team's last action (API: CLIENTE_RESPONDEU). */
  clienteRespondeu: boolean;
  reaberturas: number;
  chamadoOrigemId: string | null;
  comentarios: { id: string; texto: string; interno: boolean; autor: string; criadoEm: string }[];
  eventos: {
    id: string;
    tipo: import('@glpi/shared').TipoEventoChamado;
    dados: Record<string, unknown> | null;
    autor: string | null;
    criadoEm: string;
  }[];
  sessoes: {
    id: string;
    tecnicoId: string;
    tecnico: string;
    modo: import('@glpi/shared').ModoAcesso;
    pessoaAceitouNome: string | null;
    iniciadaEm: string;
    encerradaEm: string | null;
    resultado: import('@glpi/shared').ResultadoSessao;
  }[];
  visitas: {
    id: string;
    tecnico: string;
    agendadaPara: string | null;
    saidaEm: string | null;
    chegadaEm: string | null;
    retornoEm: string | null;
    observacoes: string | null;
  }[];
  pausas: { id: string; motivo: S; inicio: string; fim: string | null }[];
}

export interface Notificacao {
  id: string;
  tipo: import('@glpi/shared').TipoNotificacao;
  canal: string;
  status: string;
  chamadoId: string | null;
  /** Only for a disk notice (tipo disco_falhando). */
  maquinaId?: string | null;
  maquinaNome?: string | null;
  numero: number | null;
  titulo: string | null;
  criadaEm: string;
  lidaEm: string | null;
}

export interface Expediente {
  horarios: {
    id: string;
    diaSemana: number;
    inicio: string;
    fim: string;
    pausaInicio: string | null;
    pausaFim: string | null;
  }[];
  feriados: {
    id: string;
    data: string;
    descricao: string;
    tipo: 'fechado' | 'horario_reduzido';
    horarioInicio: string | null;
    horarioFim: string | null;
  }[];
  politicas: {
    id: string;
    urgencia: U;
    prazoRespostaMin: number;
    prazoResolucaoMin: number;
    resolucaoContagem: 'corrido' | 'expediente';
    alertaPercentual: number;
    escalarSemResponsavelMin: number | null;
  }[];
}
