import { z } from 'zod';
import { PLATAFORMAS_AGENTE } from './agente-atualizacao.js';
import { ALFABETO_CODIGO, TAMANHO_CODIGO, impressaoSchema } from './agente.js';

// Deployment by customer code (stage 5, step 7; docs/etapa-5.md "Passo 7"). The team generates a SECRET code for a customer (and a
// unit); the installer asks for it and the machine is created by itself in that customer, waiting for the team to approve it.
// The code is NOT the "Código do cliente" shown in the lists (that one is not secret).

/** What comes before the 16 characters, so that the installer can tell the two kinds of code apart. */
export const PREFIXO_CODIGO_IMPLANTACAO = 'IMPL';
export const DIAS_PADRAO_IMPLANTACAO = 7;
export const DIAS_MAXIMOS_IMPLANTACAO = 30;
/** Sem limite na prática (David, 2026-10-29): o código vale pelos dias e pode ser revogado a qualquer momento. */
export const LIMITE_PADRAO_IMPLANTACAO = 100000;
export const LIMITE_MAXIMO_IMPLANTACAO = 100000;
/** The longest machine name the server keeps from an installer. */
export const TAMANHO_MAXIMO_NOME_MAQUINA = 120;

/** `IMPL-XXXX-XXXX-XXXX-XXXX`. */
export function formatarCodigoImplantacao(codigo: string): string {
  return `${PREFIXO_CODIGO_IMPLANTACAO}-${codigo.match(/.{1,4}/g)?.join('-') ?? codigo}`;
}

/** Accepts the code with or without the prefix, dashes, spaces and lower case; returns the 16 characters. */
export const codigoImplantacaoSchema = z
  .string()
  .max(60)
  .transform((v) => v.replace(/[\s-]/g, '').toUpperCase())
  .transform((v) =>
    v.startsWith(PREFIXO_CODIGO_IMPLANTACAO) ? v.slice(PREFIXO_CODIGO_IMPLANTACAO.length) : v,
  )
  .refine((v) => new RegExp(`^[${ALFABETO_CODIGO}]{${TAMANHO_CODIGO}}$`).test(v), {
    message: 'O código de implantação não parece certo: confira os 16 caracteres depois de IMPL.',
  });

/** True when what was typed looks like a deployment code (it starts with IMPL), whatever else is wrong with it. */
export function pareceCodigoImplantacao(bruto: string): boolean {
  return bruto.replace(/[\s-]/g, '').toUpperCase().startsWith(PREFIXO_CODIGO_IMPLANTACAO);
}

/** What the installer sends: the code, the name of the computer, the fingerprint and the version. Nothing about customer or unit. */
export const implantarAgenteSchema = z
  .object({
    codigo: codigoImplantacaoSchema,
    // Control characters (NUL included) are dropped: the name is shown in screens and Postgres refuses NUL in text.
    nome: z
      .string()
      .max(400)
      .transform((v) => v.replace(/\p{Cc}/gu, '').trim()),
    impressao: impressaoSchema,
    versao: z.string().min(1).max(40),
    // Only the legacy agent sends it; absent means the regular agent of today.
    plataforma: z.enum(PLATAFORMAS_AGENTE).optional(),
  })
  .strict();
export type ImplantarAgente = z.infer<typeof implantarAgenteSchema>;

export interface RespostaImplantacaoAgente {
  token: string;
  intervaloBatimentoSegundos: number;
  intervaloInventarioSegundos: number;
  /** The machine waits for the team to approve it (the customer does not see it until then). */
  pendente: boolean;
}

// ---------- The team's side ----------

export const gerarCodigoImplantacaoSchema = z
  .object({
    unidadeId: z.string().uuid().nullable().default(null),
    dias: z
      .number()
      .int('Use um número inteiro de dias.')
      .min(1, 'A validade mínima é de 1 dia.')
      .max(DIAS_MAXIMOS_IMPLANTACAO, `A validade máxima é de ${DIAS_MAXIMOS_IMPLANTACAO} dias.`)
      .default(DIAS_PADRAO_IMPLANTACAO),
    limite: z
      .number()
      .int('Use um número inteiro de máquinas.')
      .min(1, 'O limite mínimo é de 1 máquina.')
      .max(LIMITE_MAXIMO_IMPLANTACAO, `O limite máximo é de ${LIMITE_MAXIMO_IMPLANTACAO} máquinas.`)
      .default(LIMITE_PADRAO_IMPLANTACAO),
  })
  .strict();
export type GerarCodigoImplantacao = z.infer<typeof gerarCodigoImplantacaoSchema>;

export interface CodigoImplantacaoGerado {
  /** Shown once, as IMPL-XXXX-XXXX-XXXX-XXXX. */
  codigo: string;
  expiraEm: string;
  unidadeNome: string;
  limite: number;
}

export type EstadoCodigoImplantacao = 'ativo' | 'esgotado' | 'vencido' | 'revogado';

export const ROTULO_ESTADO_CODIGO_IMPLANTACAO: Record<EstadoCodigoImplantacao, string> = {
  ativo: 'Ativo',
  esgotado: 'Limite atingido',
  vencido: 'Vencido',
  revogado: 'Revogado',
};

export interface CodigoImplantacaoDoCliente {
  id: string;
  unidadeNome: string;
  criadoEm: string;
  expiraEm: string;
  limite: number;
  usadas: number;
  estado: EstadoCodigoImplantacao;
}

/** A machine that came from an installer and waits for the team. */
export interface MaquinaPendente {
  id: string;
  nome: string;
  clienteId: string;
  clienteNome: string;
  unidadeNome: string;
  criadaEm: string;
  ultimoContatoEm: string | null;
  ipInterno: string | null;
  sistemaOperacional: string | null;
}
