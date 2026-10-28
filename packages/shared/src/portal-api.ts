// Customer portal contracts (docs/etapa-4.md, step 7). What the portal API returns is
// deliberately small and already translated: the customer never receives an internal status
// name, a technician's full name, an internal comment, a confirmed urgency, a deadline of the
// SLA, an AnyDesk ID or anything about remote sessions.
import { z } from 'zod';
import {
  ROTULO_URGENCIA,
  STATUS_CHAMADO,
  URGENCIAS,
  type StatusChamado,
  type Urgencia,
} from './chamados.js';
import { MINUTOS_POR_DIA_UTIL } from './calendario.js';
import {
  PRAZO_PRIMEIRO_ATENDIMENTO_TEXTO,
  TIPOS_SOLICITACAO_LGPD,
  type StatusSolicitacaoLgpd,
  type TipoSolicitacaoLgpd,
} from './portal.js';

export interface ChamadoPortalResumo {
  id: string;
  /** Customer code + sequence, e.g. HOSP-EX-12. */
  numero: string;
  titulo: string;
  /** Urgency the customer chose, in store-website words (Crítico, Alto, Normal, Baixo). */
  urgencia: string;
  /** Already in customer language (never the internal status name). */
  statusTexto: string;
  /** True when the customer must act: answer the team, or confirm the solution. */
  precisaDeAcao: boolean;
  encerrado: boolean;
  /** First name only. */
  tecnico: string | null;
  unidade: string | null;
  maquina: string | null;
  abertoEm: string;
}

export interface EventoPortal {
  texto: string;
  em: string;
}

export interface ComentarioPortal {
  id: string;
  /** "Você", or the first name of the author. */
  autor: string;
  daEquipe: boolean;
  texto: string;
  criadoEm: string;
}

/**
 * What the customer can do on a ticket right now, decided by the server (the screen only draws
 * the buttons). `reabrir`: "mesmo" = the same ticket goes back to work; "novo" = more than 7
 * days after closing, so a new ticket linked to this one is created.
 */
export interface AcoesChamadoPortal {
  comentar: boolean;
  confirmar: boolean;
  reabrir: 'mesmo' | 'novo' | null;
}

export interface ChamadoLigadoPortal {
  id: string;
  numero: string;
}

export interface ChamadoPortalDetalhe extends ChamadoPortalResumo {
  descricao: string;
  /** Only once resolved or closed. */
  resumoSolucao: string | null;
  /** When the confirmation window ends (only while resolved). */
  prazoConfirmacaoEm: string | null;
  /** Business days left to confirm (same calendar as the SLA); only while resolved. */
  diasUteisRestantes: number | null;
  /** Ready-to-show sentence about the confirmation time left; only while resolved. */
  prazoConfirmacaoTexto: string | null;
  acoes: AcoesChamadoPortal;
  /** The ticket this one continues (reopened after 7 days), when the user may see it. */
  origem: ChamadoLigadoPortal | null;
  /** Tickets opened to continue this one, when the user may see them. */
  continuacoes: ChamadoLigadoPortal[];
  linhaDoTempo: EventoPortal[];
  comentarios: ComentarioPortal[];
}

export interface InicioPortal {
  precisaDeAcao: ChamadoPortalResumo[];
  emAndamento: ChamadoPortalResumo[];
  /** True when there is nothing open: the screen says "Nenhum chamado em aberto". */
  vazio: boolean;
}

/** Privacy of the team: the customer sees only the first name of a technician. */
export function primeiroNome(nome: string | null | undefined): string | null {
  const n = nome?.trim().split(/\s+/)[0];
  return n ? n : null;
}

/** "17/10/2026 às 14:30", Brasília time. */
export function formatarDataHoraCliente(d: Date): string {
  const f = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const p = Object.fromEntries(f.map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} às ${p.hour}:${p.minute}`;
}

export function ehStatus(v: unknown): v is StatusChamado {
  return typeof v === 'string' && (STATUS_CHAMADO as readonly string[]).includes(v);
}

/** Highlighted on the customer's screen: the team waits for the customer. */
export function precisaDeAcao(status: StatusChamado): boolean {
  return status === 'aguardando_cliente' || status === 'resolvido';
}

// ---------- Opening a ticket (step 8) ----------

/** Global categories offered on the form (docs/etapa-4.md). Seeded by the reference sync. */
export const CATEGORIAS_PADRAO = [
  'Internet',
  'Impressora',
  'Computador lento',
  'Sistema',
  'E-mail',
  'Outros',
] as const;

/** Customer-side limits (the database repeats them). */
export const LIMITES_CHAMADO_PORTAL = { titulo: 80, descricao: 5000, contato: 60 } as const;
const LIMITE_DESCRICAO = LIMITES_CHAMADO_PORTAL.descricao;

/** The four urgency levels with the example each one shows on the form (docs/etapa-4.md). */
export const URGENCIAS_PORTAL: readonly {
  valor: Urgencia;
  rotulo: string;
  exemplo: string;
  prazo: string;
}[] = [
  {
    valor: 'critica',
    rotulo: ROTULO_URGENCIA.critica,
    exemplo:
      'A operação parou, por exemplo a rede ou o servidor está fora do ar e ninguém consegue trabalhar.',
    prazo: PRAZO_PRIMEIRO_ATENDIMENTO_TEXTO.critica,
  },
  {
    valor: 'alta',
    rotulo: ROTULO_URGENCIA.alta,
    exemplo: 'Um setor parado ou com problema grave e sem alternativa.',
    prazo: PRAZO_PRIMEIRO_ATENDIMENTO_TEXTO.alta,
  },
  {
    valor: 'media',
    rotulo: ROTULO_URGENCIA.media,
    exemplo: 'Rotina do dia a dia, como lentidão, impressora ou configuração.',
    prazo: PRAZO_PRIMEIRO_ATENDIMENTO_TEXTO.media,
  },
  {
    valor: 'baixa',
    rotulo: ROTULO_URGENCIA.baixa,
    exemplo: 'Sem urgência, como instalação de programa, dúvida ou ajuste simples.',
    prazo: PRAZO_PRIMEIRO_ATENDIMENTO_TEXTO.baixa,
  },
];

const textoLimpo = (min: number, max: number, vazio: string, longo: string) =>
  z.string({ error: vazio }).trim().min(min, { error: vazio }).max(max, { error: longo });

const opcionalUuid = z.preprocess((v) => (v === '' ? null : v), z.uuid().nullish());

/**
 * Body of POST /api/portal/chamados. Strict: unknown keys (status, responsavelId,
 * urgenciaConfirmada, clienteId, solicitanteId...) are refused, never ignored. The API
 * validates every field; the form only helps.
 */
export const abrirChamadoPortalSchema = z
  .object({
    maquinaId: opcionalUuid,
    unidadeId: opcionalUuid,
    urgencia: z.enum(URGENCIAS, { error: 'Escolha a urgência.' }),
    titulo: textoLimpo(
      3,
      LIMITES_CHAMADO_PORTAL.titulo,
      'Escreva um título curto.',
      `O título pode ter até ${LIMITES_CHAMADO_PORTAL.titulo} caracteres.`,
    ),
    categoriaId: opcionalUuid,
    descricao: textoLimpo(
      10,
      LIMITE_DESCRICAO,
      'Conte o que está acontecendo, com pelo menos 10 letras.',
      `A descrição pode ter até ${LIMITE_DESCRICAO} caracteres.`,
    ),
    // One key per attempt, generated when the person starts filling the form (step 12). Sending
    // again with the same key returns the ticket already created; the same key with other content
    // is refused.
    chaveEnvio: z.uuid({ error: 'Recarregue a página e tente de novo.' }).optional(),
    // Only the session of a COMPUTER sends it (docs/acesso-pelo-pc.md): the name the person picked from the list or typed ("outra pessoa").
    // It is told, never proven. The API refuses it for anyone else and requires it for a computer.
    pessoaInformada: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z
        .string({ error: 'Escolha quem está abrindo o chamado.' })
        .transform((v) => v.replace(/\p{Cc}/gu, '').trim())
        .pipe(
          z
            .string()
            .min(2, { error: 'Escreva o nome de quem está abrindo o chamado.' })
            .max(80, { error: 'O nome pode ter até 80 letras.' }),
        )
        .optional(),
    ),
    contatoRetorno: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
      z
        .string()
        .trim()
        .max(LIMITES_CHAMADO_PORTAL.contato, {
          error: `O contato pode ter até ${LIMITES_CHAMADO_PORTAL.contato} caracteres.`,
        })
        .regex(/^[\p{L}\p{N}\s().,+\-/:]+$/u, { error: 'Use só letras, números e ( ) + - . , / :' })
        .nullish(),
    ),
  })
  .strict();
export type AbrirChamadoPortalInput = z.input<typeof abrirChamadoPortalSchema>;

export interface FormularioChamadoPortal {
  /** Units released to the user. */
  unidades: { id: string; nome: string }[];
  /** Machines the user may pick (name and sector only: no technical data). */
  maquinas: {
    id: string;
    nome: string;
    setor: string | null;
    unidadeId: string;
    /** Linked to the person's own account: listed first, and the others trigger a warning (never a block). */
    minha: boolean;
  }[];
  categorias: { id: string; nome: string }[];
  /** Account data used to prefill "Contato para retorno". */
  conta: { nome: string; email: string };
  /** False while upload is off (no scanner yet): the form says so instead of offering it. */
  anexos: { ativo: boolean; arquivos: number; bytesPorArquivo: number; bytesTotal: number };
}

export interface NovoChamadoPortalResposta {
  id: string;
  numero: string;
  urgencia: string;
  /** First-response time promised for the chosen urgency (store website words). */
  prazoPrimeiroAtendimento: string;
}

export function prazoDaUrgencia(u: Urgencia): string {
  return PRAZO_PRIMEIRO_ATENDIMENTO_TEXTO[u];
}

// ---------- Portal search ----------

export const buscaPortalSchema = z.object({
  q: z
    .string()
    .trim()
    .min(2, { error: 'Escreva ao menos 2 letras.' })
    .max(80, { error: 'A busca pode ter até 80 caracteres.' }),
});

export interface BuscaPortal {
  chamados: ChamadoPortalResumo[];
  /** Name, unit and sector only: no technical data. */
  maquinas: { id: string; nome: string; unidade: string; setor: string | null }[];
}

// ---------- Comments, confirmation and reopening (step 9) ----------

export const LIMITES_COMENTARIO_PORTAL = { texto: 2000, descricaoReabertura: 1500 } as const;

/** A customer comment: plain text, always public, no editing. */
export const comentarioPortalSchema = z
  .object({
    texto: z
      .string({ error: 'Escreva a mensagem.' })
      .trim()
      .min(1, { error: 'Escreva a mensagem.' })
      .max(LIMITES_COMENTARIO_PORTAL.texto, {
        error: `A mensagem pode ter até ${LIMITES_COMENTARIO_PORTAL.texto} caracteres.`,
      }),
  })
  .strict();

/** "O problema continua": a short description of what is still happening is required. */
export const reabrirPortalSchema = z
  .object({
    descricao: z
      .string({ error: 'Conte o que continua acontecendo.' })
      .trim()
      .min(10, { error: 'Conte o que continua acontecendo, com pelo menos 10 letras.' })
      .max(LIMITES_COMENTARIO_PORTAL.descricaoReabertura, {
        error: `A descrição pode ter até ${LIMITES_COMENTARIO_PORTAL.descricaoReabertura} caracteres.`,
      }),
  })
  .strict();

export interface ReaberturaPortalResposta {
  /** The ticket to open next: the same one, or the new one created after 7 days. */
  id: string;
  numero: string;
  novo: boolean;
}

/** Sentence about the confirmation time left, from the business minutes left. */
export function textoPrazoConfirmacao(minutosRestantes: number): string {
  if (minutosRestantes <= 0) return 'O prazo para confirmar termina agora.';
  if (minutosRestantes < MINUTOS_POR_DIA_UTIL) return 'Falta menos de 1 dia útil para confirmar.';
  const dias = Math.ceil(minutosRestantes / MINUTOS_POR_DIA_UTIL);
  return dias === 1
    ? 'Falta 1 dia útil para confirmar.'
    : `Faltam ${dias} dias úteis para confirmar.`;
}

// ---------- Step 10: my machines, my company and contacts, WhatsApp consent ----------

/** What the customer sees about a machine: never IP, serial, patrimony, current user or AnyDesk. */
export interface MaquinaPortalResumo {
  id: string;
  nome: string;
  setor: string | null;
  unidade: string;
  /** "Não informado" until the agent exists (stage 5). */
  status: string;
  /** Date of the latest ticket on this machine that the user may see; null when none. */
  ultimoChamadoEm: string | null;
  /** The team linked this computer to the person's own account ("Quem usa"). Never says who uses the others. */
  minha: boolean;
}

export interface MaquinaPortalDetalhe extends MaquinaPortalResumo {
  /** Tickets of this machine that the user may see (own tickets; the manager sees all). */
  chamados: ChamadoPortalResumo[];
}

/** Customer words for the agent status. Only "Não informado" exists until stage 5. */
export function statusMaquinaParaCliente(statusAgente: string): string {
  if (statusAgente === 'online') return 'Online';
  if (statusAgente === 'offline') return 'Offline';
  return 'Não informado';
}

export interface PessoaPortal {
  nome: string;
  perfil: 'Gestor do cliente' | 'Usuário';
  /** Only for the customer manager; common users see name and profile. */
  email: string | null;
  voce: boolean;
}

export interface UnidadePortal {
  id: string;
  nome: string;
  endereco: string | null;
  responsavelLocal: string | null;
  setores: string[];
}

export interface EmpresaPortal {
  nome: string;
  nomeFantasia: string | null;
  endereco: string | null;
  unidades: UnidadePortal[];
  pessoas: PessoaPortal[];
  /** True for the customer manager: the "Minha equipe" screen is available. */
  podeGerirEquipe: boolean;
}

export interface EmpresasPortal {
  empresas: EmpresaPortal[];
}

/** WhatsApp consent (only stored in stage 4; no message is ever sent). */
export interface WhatsappPortal {
  /** Date of the last consent; never erased. */
  aceitoEm: string | null;
  /** Date the consent was withdrawn; null while it holds. */
  retiradoEm: string | null;
  ativo: boolean;
}

// ---------- Step 11: notices to the customer (portal bell and e-mail) ----------

/** The only two facts that notify a customer: a status change and a public team reply. */
export const TIPOS_AVISO_PORTAL = ['status_alterado', 'comentario'] as const;
export type TipoAvisoPortal = (typeof TIPOS_AVISO_PORTAL)[number];

/**
 * One plain sentence per NEW status. Used by the bell and by the e-mail. It never carries
 * anything typed by anyone (no title, description, comment, technician or attachment name).
 */
export const TEXTO_AVISO_STATUS: Record<StatusChamado, string> = {
  aberto: 'O seu chamado foi recebido',
  em_atendimento: 'O seu chamado está sendo atendido',
  aguardando_cliente: 'Precisamos de uma resposta sua',
  aguardando_peca: 'O seu chamado está aguardando peça',
  visita_agendada: 'Foi marcada uma visita para o seu chamado',
  resolvido: 'O seu chamado foi resolvido. Confirme se está funcionando',
  fechado: 'O seu chamado foi encerrado',
};

export const TEXTO_AVISO_RESPOSTA = 'A equipe respondeu ao seu chamado';

/** `detalhe` is the new status code of a `status_alterado` notice; anything else is generic. */
export function textoAvisoPortal(tipo: TipoAvisoPortal, detalhe: string | null): string {
  if (tipo === 'comentario') return TEXTO_AVISO_RESPOSTA;
  const status = STATUS_CHAMADO.find((s) => s === detalhe);
  return status ? TEXTO_AVISO_STATUS[status] : 'O seu chamado teve uma atualização';
}

export interface AvisoPortal {
  id: string;
  tipo: TipoAvisoPortal;
  texto: string;
  chamadoId: string;
  /** Customer code + sequence, e.g. HOSP-EX-12. */
  numero: string;
  criadoEm: string;
  lido: boolean;
}

export interface AvisosPortal {
  /** Unread notices about tickets this user can still see (same set as the list). */
  naoLidos: number;
  avisos: AvisoPortal[];
}

/**
 * Which e-mail notices the person wants. The bell cannot be turned off, and the access and
 * security e-mails (invitation, password recovery, new device, account deactivated) are not here:
 * they cannot be turned off at all. `avisosEquipe` (off by default) only has an effect for the
 * customer manager: also hear about colleagues' tickets of the units they manage.
 */
export const preferenciasAvisoSchema = z
  .object({ emailStatus: z.boolean(), emailResposta: z.boolean(), avisosEquipe: z.boolean() })
  .strict();
export type PreferenciasAvisoPortal = z.infer<typeof preferenciasAvisoSchema>;

// ---------- Step 12: public emergency page (no login) ----------

/** Opening hours of one weekday (0 = Sunday), as the store configured them. */
export interface HorarioAtendimentoPublico {
  diaSemana: number;
  inicio: string;
  fim: string;
  pausaInicio: string | null;
  pausaFim: string | null;
}

/**
 * Everything the emergency page shows. It holds no customer, ticket, machine or user data: only
 * how to reach the store, when it is open and the next days it is closed.
 */
export interface EmergenciaPublica {
  /** Phone as it should be read (digits, spaces, parentheses); null if not configured yet. */
  telefone: string | null;
  /** WhatsApp number with country and area code, digits only; null if not configured yet. */
  whatsapp: string | null;
  horarios: HorarioAtendimentoPublico[];
  /** The next closed holidays, ISO dates. */
  feriados: { data: string; descricao: string }[];
  /** When the server built this answer (shown when the page is read from the offline cache). */
  geradoEm: string;
}

/** The WhatsApp link: the number and NOTHING else (no text, no data). */
export function linkWhatsappLoja(numero: string): string {
  return `https://wa.me/${numero}`;
}

// ---------- Step 13: LGPD requests and the "Acessos" panel ----------

/** Days the store has to answer a request. PROVISIONAL until a lawyer or accountant confirms. */
export const PRAZO_LGPD_DIAS = 15;
/** How long a copy of the data stays available before the file is deleted. */
export const VALIDADE_COPIA_LGPD_DIAS = 7;

export const TEXTO_STATUS_LGPD: Record<StatusSolicitacaoLgpd, string> = {
  aberta: 'Recebido',
  em_andamento: 'Em análise',
  concluida: 'Concluído',
  recusada: 'Recusado',
};
export const TEXTO_TIPO_LGPD: Record<TipoSolicitacaoLgpd, string> = {
  copia: 'Cópia dos meus dados',
  exclusao: 'Exclusão dos meus dados',
};

/** A customer user asks for a copy or the deletion of THEIR OWN data. Nothing else is accepted. */
export const criarSolicitacaoLgpdSchema = z
  .object({ tipo: z.enum(TIPOS_SOLICITACAO_LGPD, { error: 'Escolha o tipo de pedido.' }) })
  .strict();

export interface SolicitacaoLgpdPortal {
  id: string;
  tipo: TipoSolicitacaoLgpd;
  tipoTexto: string;
  status: StatusSolicitacaoLgpd;
  statusTexto: string;
  criadaEm: string;
  /** When the request ended (concluded or refused). */
  encerradaEm: string | null;
  /** Provisional deadline: 15 calendar days after the request. */
  prazoEm: string;
  /** Only for a refused request: the person reads why. */
  motivoRecusa: string | null;
  /** Only for a request for a copy that was concluded. */
  copia: { disponivel: boolean; expiraEm: string; expirou: boolean } | null;
}

export interface LgpdPortal {
  prazoDias: number;
  /** Always true until the lawyer or accountant confirms the deadline. */
  prazoProvisorio: boolean;
  validadeCopiaDias: number;
  solicitacoes: SolicitacaoLgpdPortal[];
}

/** The team refuses ONLY when a retention duty applies, and says why (the person reads it). */
export const recusarSolicitacaoLgpdSchema = z
  .object({
    motivo: textoLimpo(
      10,
      500,
      'Explique o motivo da recusa, com pelo menos 10 letras.',
      'O motivo pode ter até 500 caracteres.',
    ),
  })
  .strict();

/** Deleting is never automatic: the team confirms it explicitly. */
export const executarExclusaoLgpdSchema = z
  .object({ confirmar: z.literal(true, { error: 'Confirme a exclusão.' }) })
  .strict();

export interface SolicitacaoLgpdEquipe {
  id: string;
  cliente: { id: string; nome: string };
  pessoa: { nome: string; email: string };
  tipo: TipoSolicitacaoLgpd;
  tipoTexto: string;
  status: StatusSolicitacaoLgpd;
  statusTexto: string;
  criadaEm: string;
  prazoEm: string;
  /** Open and past the provisional deadline. */
  atrasada: boolean;
  encerradaEm: string | null;
  motivoRecusa: string | null;
  observacoesInternas: string | null;
  copia: { disponivel: boolean; expiraEm: string } | null;
}

export interface AcessoPortal {
  quando: string;
  usuario: string;
  /** Plain sentence ("Abriu um chamado"). */
  texto: string;
}
