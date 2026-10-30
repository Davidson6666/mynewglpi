import { z } from 'zod';
import { DESLOCAMENTO_BRASILIA_MIN } from './calendario.js';

// Reports (stage 6, docs/etapa-6.md "Relatórios"). A report is a title, a period and a list of sections, each one a plain table: the
// same structure is drawn on the screen and written to CSV and to PDF, so the three always agree.

export const TIPOS_RELATORIO = [
  'mensal_cliente',
  'tecnicos',
  'sla',
  'reaberturas',
  'inventario',
] as const;
export type TipoRelatorio = (typeof TIPOS_RELATORIO)[number];

export const ROTULO_TIPO_RELATORIO: Record<TipoRelatorio, string> = {
  mensal_cliente: 'Mensal por cliente',
  tecnicos: 'Produtividade por técnico',
  sla: 'Cumprimento do SLA',
  reaberturas: 'Reaberturas',
  inventario: 'Inventário de máquinas',
};

export const FORMATOS_RELATORIO = ['csv', 'pdf'] as const;
export type FormatoRelatorio = (typeof FORMATOS_RELATORIO)[number];

/** The longest period a report may cover, in days. */
export const PERIODO_MAXIMO_DIAS = 366;
export const RECOMENDACOES_MAX = 2000;

const data = z
  .string({ error: 'Informe a data no formato AAAA-MM-DD.' })
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a data no formato AAAA-MM-DD.');

function dataValida(s: string): boolean {
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** The period, as two local dates (Brasília), both included. */
const periodoBase = z.object({ de: data, ate: data });

function refinarPeriodo<T extends { de: string; ate: string }>(v: T, ctx: z.RefinementCtx): void {
  if (!dataValida(v.de) || !dataValida(v.ate)) {
    ctx.addIssue({ code: 'custom', message: 'Data inválida.', path: ['de'] });
    return;
  }
  if (v.ate < v.de) {
    ctx.addIssue({
      code: 'custom',
      message: 'A data final não pode ser antes da inicial.',
      path: ['ate'],
    });
    return;
  }
  const dias =
    (Date.parse(`${v.ate}T12:00:00Z`) - Date.parse(`${v.de}T12:00:00Z`)) / 86_400_000 + 1;
  if (dias > PERIODO_MAXIMO_DIAS) {
    ctx.addIssue({
      code: 'custom',
      message: `O período pode ter no máximo ${PERIODO_MAXIMO_DIAS} dias.`,
      path: ['ate'],
    });
  }
}

/** Filters of the machine inventory only (ignored by the other reports). The period is not used by it: the report is the state of today. */
const filtrosDoInventario = {
  unidadeId: z.uuid().optional(),
  etiqueta: z.string().trim().min(1).max(40).optional(),
};

export const consultaRelatorioSchema = periodoBase
  .extend({ clienteId: z.uuid().optional(), ...filtrosDoInventario })
  .strict()
  .superRefine(refinarPeriodo);
export type ConsultaRelatorio = z.infer<typeof consultaRelatorioSchema>;

export const exportarRelatorioSchema = periodoBase
  .extend({
    clienteId: z.uuid().optional(),
    ...filtrosDoInventario,
    formato: z.enum(FORMATOS_RELATORIO, { error: 'Escolha CSV ou PDF.' }).default('csv'),
    /** Written by the team for the monthly report of a customer; goes into the file, is never stored. */
    recomendacoes: z
      .string()
      .transform((v) => v.replace(/[^\P{Cc}\n]/gu, '').trim())
      .pipe(z.string().max(RECOMENDACOES_MAX, `No máximo ${RECOMENDACOES_MAX} letras.`))
      .optional(),
  })
  .strict()
  .superRefine(refinarPeriodo);
export type ExportarRelatorio = z.infer<typeof exportarRelatorioSchema>;

export const tipoRelatorioParamSchema = z.object({ tipo: z.enum(TIPOS_RELATORIO) }).strict();

/** Instants of a period: midnight of the first day to midnight after the last day, Brasília time. */
export function limitesDoPeriodo(de: string, ate: string): { inicio: Date; fimExclusivo: Date } {
  const meiaNoite = (dia: string) =>
    new Date(Date.parse(`${dia}T00:00:00Z`) - DESLOCAMENTO_BRASILIA_MIN * 60_000);
  const seguinte = new Date(Date.parse(`${ate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  return { inicio: meiaNoite(de), fimExclusivo: meiaNoite(seguinte) };
}

/** First and last day of the month of a local date, as AAAA-MM-DD. */
export function mesDaData(dia: string): { de: string; ate: string } {
  const [ano, mes] = dia.split('-').map(Number) as [number, number];
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const mm = String(mes).padStart(2, '0');
  return { de: `${ano}-${mm}-01`, ate: `${ano}-${mm}-${String(ultimo).padStart(2, '0')}` };
}

export interface ColunaDoRelatorio {
  chave: string;
  rotulo: string;
  /** Relative width of the column in the PDF (1 when absent). The screen and the CSV ignore it. */
  peso?: number;
  /**
   * Where the column goes. Absent: everywhere. `csv`: only the CSV (the spreadsheet; the screen and the PDF do not show it). `leitura`: only the
   * screen and the PDF (the CSV does not carry it). Lets one report keep a wide spreadsheet and a page that is still legible.
   */
  destino?: 'csv' | 'leitura';
}
export type CelulaDoRelatorio = string | number | null;
export interface SecaoDoRelatorio {
  titulo: string;
  colunas: ColunaDoRelatorio[];
  linhas: Record<string, CelulaDoRelatorio>[];
}

export interface RelatorioGerado {
  tipo: TipoRelatorio;
  titulo: string;
  periodo: { de: string; ate: string };
  /** Name of the customer when the report is about one. */
  cliente: string | null;
  geradoEm: string;
  secoes: SecaoDoRelatorio[];
  /** A sentence about what the numbers mean (for example: "somente os seus números"). */
  nota: string | null;
}
