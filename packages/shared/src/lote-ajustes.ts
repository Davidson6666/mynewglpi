import { z } from 'zod';
import { AJUSTES_SEM_DESFAZER, CLASSE_AJUSTE, ehIdDeAjuste, type IdDeAjuste } from './ajustes.js';

// The batch of Windows tweaks and the packages (docs/superpowers/specs/2026-12-04-lote-de-ajustes-design.md): a named, ordered list of
// tweaks (package) launched on up to 100 machines of one customer; the server keeps the queue and runs one action per machine at a time.

export const MAX_MAQUINAS_LOTE = 100;
export const MAX_AJUSTES_LOTE = 30;

export const ACOES_LOTE = ['aplicar', 'desfazer'] as const;
export type AcaoDoLote = (typeof ACOES_LOTE)[number];

export const ESTADOS_LOTE = ['na_fila', 'em_andamento', 'concluido', 'cancelado'] as const;
export type EstadoLote = (typeof ESTADOS_LOTE)[number];

export const ESTADOS_MAQUINA_LOTE = ['na_fila', 'em_andamento', 'concluida', 'falhou', 'pulada', 'cancelada'] as const;
export type EstadoMaquinaLote = (typeof ESTADOS_MAQUINA_LOTE)[number];

export const ROTULO_ESTADO_LOTE: Record<EstadoLote, string> = {
  na_fila: 'Na fila',
  em_andamento: 'Em andamento',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
};

export const ROTULO_ESTADO_MAQUINA_LOTE: Record<EstadoMaquinaLote, string> = {
  na_fila: 'Na fila',
  em_andamento: 'Em andamento',
  concluida: 'Concluída',
  falhou: 'Falhou',
  pulada: 'Pulada',
  cancelada: 'Cancelada',
};

/** Why a machine is left out of a batch (no endless queue): a fixed list, each with a plain sentence for the screen. */
export const MOTIVOS_PULO = [
  'offline',
  'acoes_desligadas',
  'agente_legado',
  'desativada_ou_aguardando',
  'ja_em_lote',
  'limite_de_acoes',
  'sem_permissao',
] as const;
export type MotivoPulo = (typeof MOTIVOS_PULO)[number];

export const ROTULO_MOTIVO_PULO: Record<MotivoPulo, string> = {
  offline: 'A máquina estava offline: o agente não falava com o sistema há mais de 15 minutos.',
  acoes_desligadas: 'As ações remotas estão desligadas para este cliente.',
  agente_legado: 'A máquina usa o agente legado, que só faz inventário.',
  desativada_ou_aguardando: 'A máquina está desativada ou ainda aguarda aprovação.',
  ja_em_lote: 'A máquina já está em outro lote que não terminou.',
  limite_de_acoes: 'Foram pedidas ações demais nesta máquina na última hora.',
  sem_permissao: 'Quem lançou o lote não pode mais aplicar ajustes nesta máquina.',
};

const idDeAjuste = z.string().refine(ehIdDeAjuste, 'Escolha só ajustes da lista.');

const listaDeAjustes = z
  .array(idDeAjuste)
  .min(1, 'Escolha pelo menos um ajuste.')
  .max(MAX_AJUSTES_LOTE, `Escolha no máximo ${MAX_AJUSTES_LOTE} ajustes.`)
  .refine((l) => new Set(l).size === l.length, 'Um ajuste não pode aparecer duas vezes.');

export const criarPacoteSchema = z
  .object({
    nome: z.string().trim().min(1, 'Dê um nome ao pacote.').max(80, 'O nome pode ter no máximo 80 letras.'),
    /** null = a general package, useful to every customer. */
    clienteId: z.string().uuid().nullable(),
    ajustes: listaDeAjustes,
  })
  .strict();
export type CriarPacote = z.infer<typeof criarPacoteSchema>;

export const criarLoteSchema = z
  .object({
    clienteId: z.string().uuid(),
    maquinaIds: z
      .array(z.string().uuid())
      .min(1, 'Escolha pelo menos uma máquina.')
      .max(MAX_MAQUINAS_LOTE, `Escolha no máximo ${MAX_MAQUINAS_LOTE} máquinas.`)
      .refine((l) => new Set(l).size === l.length, 'Uma máquina não pode aparecer duas vezes.'),
    acao: z.enum(ACOES_LOTE),
    pacoteId: z.string().uuid().optional(),
    ajustes: listaDeAjustes.optional(),
    frase: z.string().max(100).optional(),
  })
  .strict()
  .refine((l) => (l.pacoteId === undefined) !== (l.ajustes === undefined), {
    message: 'Escolha um pacote ou ajustes soltos, não os dois.',
    path: ['pacoteId'],
  });
export type CriarLote = z.infer<typeof criarLoteSchema>;

/** The phrase for N machines, e.g. "sim quero aplicar em 3 máquinas". */
export const fraseDoLote = (n: number): string => `sim quero aplicar em ${n} ${n === 1 ? 'máquina' : 'máquinas'}`;

const normalizar = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');

/** Ignores case, accents and extra spaces; the number must be right. */
export const fraseDoLoteConfere = (digitado: string, n: number): boolean => normalizar(digitado) === normalizar(fraseDoLote(n));

/** A batch asks for the phrase when some tweak is advanced or cannot be undone. */
export function loteExigeFrase(ajustes: readonly IdDeAjuste[], _acao: AcaoDoLote): boolean {
  return ajustes.some((a) => CLASSE_AJUSTE[a] === 'avancado' || AJUSTES_SEM_DESFAZER.includes(a));
}

export interface PacoteDeAjustes {
  id: string;
  nome: string;
  clienteId: string | null;
  clienteNome: string | null;
  ajustes: IdDeAjuste[];
  alteradoEm: string;
}

export interface MaquinaDoLote {
  maquinaId: string;
  maquinaNome: string;
  estado: EstadoMaquinaLote;
  motivoPulo: MotivoPulo | null;
  /** The code the failure ended with (a short fixed code), when the machine failed. */
  motivoFalha: string | null;
  ajusteAtual: IdDeAjuste | null;
  posicaoAtual: number;
}

export interface LoteDeAjustes {
  id: string;
  clienteId: string;
  clienteNome: string;
  acao: AcaoDoLote;
  ajustes: IdDeAjuste[];
  estado: EstadoLote;
  criadoEm: string;
  encerradoEm: string | null;
  contagens: Record<EstadoMaquinaLote, number>;
  /** Only in the detail of one batch. */
  maquinas?: MaquinaDoLote[];
}
