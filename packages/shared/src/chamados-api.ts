import { z } from 'zod';
import { MODOS_ACESSO, RESULTADOS_ENCERRAMENTO, STATUS_PAUSA, URGENCIAS } from './chamados.js';

// Request contracts of the stage 3 API. Messages are pt-BR.

const texto = (min: number, max: number, vazio: string) =>
  z
    .string()
    .trim()
    .min(min, { error: vazio })
    .max(max, { error: `Use no máximo ${max} caracteres.` });

const opcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const uuidOpcional = z
  .uuid()
  .nullish()
  .transform((v) => v ?? null);

export const abrirChamadoSchema = z.object({
  clienteId: z.uuid({ error: 'Escolha o cliente.' }),
  unidadeId: uuidOpcional,
  setorId: uuidOpcional,
  maquinaId: uuidOpcional,
  solicitanteNome: opcional(120),
  titulo: texto(3, 120, 'Escreva um título curto.'),
  descricao: texto(3, 10000, 'Descreva o problema.'),
  urgenciaDeclarada: z.enum(URGENCIAS, { error: 'Escolha a urgência informada pelo cliente.' }),
});
export type AbrirChamadoInput = z.input<typeof abrirChamadoSchema>;

export const FILTROS_FILA = ['minha_carteira', 'sem_responsavel', 'atrasados', 'meus'] as const;
export const listarChamadosSchema = z.object({
  filtro: z.enum(FILTROS_FILA).optional(),
  encerrados: z.enum(['1']).optional(),
  clienteId: z.uuid().optional(),
  maquinaId: z.uuid().optional(),
});

export const atribuirSchema = z.object({ responsavelId: z.uuid() });

/** Pause / resume. Resolution, confirmation and reopening have their own endpoints. */
export const mudarStatusSchema = z.object({
  status: z.enum(['em_atendimento', ...STATUS_PAUSA], { error: 'Escolha o novo status.' }),
});

export const urgenciaSchema = z.object({
  urgencia: z.enum(URGENCIAS),
  motivo: opcional(500),
});

export const comentarioSchema = z.object({
  texto: texto(1, 10000, 'Escreva o comentário.'),
  interno: z.boolean(),
});

export const resolverSchema = z.object({
  resumo: texto(5, 5000, 'Escreva o resumo da solução.'),
});

export const confirmarSchema = z.object({ observacao: opcional(500) });

export const reabrirSchema = z.object({
  motivo: texto(5, 1000, 'Explique por que o problema continua.'),
});

export const visitaSchema = z.object({
  agendadaPara: z.iso.datetime({ offset: true, error: 'Informe data e hora da visita.' }),
  observacoes: opcional(2000),
});

export const marcoVisitaSchema = z.object({
  marco: z.enum(['saida', 'chegada', 'retorno']),
  observacoes: opcional(2000),
});

export const iniciarSessaoSchema = z.object({
  modo: z.enum(MODOS_ACESSO),
  pessoaAceitouNome: opcional(120),
});

export const encerrarSessaoSchema = z.object({
  resultado: z.enum(RESULTADOS_ENCERRAMENTO, { error: 'Informe como terminou a conexão.' }),
});

const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { error: 'Use HH:MM.' });

export const horariosSchema = z.object({
  dias: z
    .array(
      z.object({
        diaSemana: z.number().int().min(0).max(6),
        inicio: hora,
        fim: hora,
        pausaInicio: hora.nullable(),
        pausaFim: hora.nullable(),
      }),
    )
    .max(7),
});

export const feriadoSchema = z
  .object({
    data: z.iso.date({ error: 'Informe a data.' }),
    descricao: texto(2, 120, 'Informe a descrição.'),
    tipo: z.enum(['fechado', 'horario_reduzido']),
    horarioInicio: hora.nullish().transform((v) => v ?? null),
    horarioFim: hora.nullish().transform((v) => v ?? null),
  })
  .refine(
    (f) =>
      f.tipo === 'fechado' || (f.horarioInicio && f.horarioFim && f.horarioFim > f.horarioInicio),
    {
      error: 'Para horário reduzido, informe início e fim.',
      path: ['horarioFim'],
    },
  );

export const politicaSlaSchema = z.object({
  prazoRespostaMin: z.number().int().min(1).max(100_000),
  prazoResolucaoMin: z.number().int().min(1).max(1_000_000),
  resolucaoContagem: z.enum(['corrido', 'expediente']),
  alertaPercentual: z.number().int().min(1).max(99),
  escalarSemResponsavelMin: z.number().int().min(1).max(100_000).nullable(),
});

export const urgenciaParamSchema = z.object({ urgencia: z.enum(URGENCIAS) });
