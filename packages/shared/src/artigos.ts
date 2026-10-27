import { z } from 'zod';

// Knowledge base (stage 6, docs/etapa-6.md "Base de conhecimento"; D5). An article is INTERNAL (only the team reads it) or PUBLIC (the
// customers read it in the portal, in the simplified form). A public article is generic (no customer), was reviewed by a person with
// "publicar_artigos", and holds no customer name, address, IP, AnyDesk id or password: the database refuses it otherwise.

export const VISIBILIDADES_ARTIGO = ['interno', 'publico'] as const;
export type VisibilidadeArtigo = (typeof VISIBILIDADES_ARTIGO)[number];
export const ROTULO_VISIBILIDADE_ARTIGO: Record<VisibilidadeArtigo, string> = {
  interno: 'Interno (só a equipe)',
  publico: 'Público (o cliente lê no portal)',
};

export const TITULO_ARTIGO_MIN = 3;
export const TITULO_ARTIGO_MAX = 120;
export const CORPO_ARTIGO_MAX = 20_000;
/** An article not reviewed for this many months gets a warning for the person in charge. */
export const REVISAO_ARTIGO_MESES = 6;
/** The portal suggests articles from this many letters typed. */
export const BUSCA_ARTIGO_MIN = 3;
export const SUGESTOES_NO_PORTAL = 5;

/** Why the database refuses a public article: only the KIND is said, never the text that matched. */
export const MOTIVOS_ARTIGO_PROIBIDO = [
  'nome_de_cliente',
  'endereco_de_cliente',
  'ip',
  'anydesk',
  'senha',
] as const;
export type MotivoArtigoProibido = (typeof MOTIVOS_ARTIGO_PROIBIDO)[number];
export const ROTULO_MOTIVO_ARTIGO_PROIBIDO: Record<MotivoArtigoProibido, string> = {
  nome_de_cliente: 'o nome ou o código de um cliente',
  endereco_de_cliente: 'o endereço de um cliente',
  ip: 'um endereço de rede (IP)',
  anydesk: 'um ID do AnyDesk',
  senha: 'uma senha',
};

const titulo = z
  .string()
  .transform((v) =>
    v
      .replace(/\p{Cc}/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  )
  .pipe(
    z
      .string()
      .min(TITULO_ARTIGO_MIN, `O título precisa de pelo menos ${TITULO_ARTIGO_MIN} letras.`)
      .max(TITULO_ARTIGO_MAX, `O título pode ter no máximo ${TITULO_ARTIGO_MAX} letras.`),
  );

/** Plain text with line breaks (never HTML): control characters go, "\r\n" becomes "\n", the ends are trimmed. */
const corpo = z
  .string()
  .transform((v) =>
    v
      .replace(/\r\n?/g, '\n')
      .replace(/(?!\n)\p{Cc}/gu, '')
      .trim(),
  )
  .pipe(z.string().max(CORPO_ARTIGO_MAX, `O texto pode ter no máximo ${CORPO_ARTIGO_MAX} letras.`));

const modelo = z
  .string()
  .transform((v) =>
    v
      .replace(/\p{Cc}/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  )
  .pipe(z.string().max(80, 'O modelo pode ter no máximo 80 letras.'));

export const criarArtigoSchema = z
  .object({
    titulo,
    corpo,
    categoriaId: z.uuid().nullable().optional(),
    /** Null = generic (every team user reads it). A customer = only who has that customer. */
    clienteId: z.uuid().nullable().optional(),
    modeloEquipamento: modelo.nullable().optional(),
    chamadoOrigemId: z.uuid().nullable().optional(),
  })
  .strict();
export type CriarArtigo = z.infer<typeof criarArtigoSchema>;

export const alterarArtigoSchema = z
  .object({
    titulo: titulo.optional(),
    corpo: corpo.optional(),
    categoriaId: z.uuid().nullable().optional(),
    clienteId: z.uuid().nullable().optional(),
    modeloEquipamento: modelo.nullable().optional(),
    responsavelId: z.uuid().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nada para alterar.' });
export type AlterarArtigo = z.infer<typeof alterarArtigoSchema>;

const sim = z.enum(['true', 'false']).transform((v) => v === 'true');

export const listarArtigosSchema = z
  .object({
    busca: z.string().trim().max(80).optional(),
    visibilidade: z.enum(VISIBILIDADES_ARTIGO).optional(),
    clienteId: z.uuid().optional(),
    paraRevisar: sim.optional(),
    arquivados: sim.optional(),
  })
  .strict();
export type ListarArtigos = z.infer<typeof listarArtigosSchema>;

export const buscaArtigosPortalSchema = z
  .object({
    q: z
      .string()
      .transform((v) =>
        v
          .replace(/\p{Cc}/gu, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
      )
      .pipe(
        z
          .string()
          .min(BUSCA_ARTIGO_MIN, `Digite pelo menos ${BUSCA_ARTIGO_MIN} letras.`)
          .max(80, 'Busca longa demais.'),
      ),
  })
  .strict();

export interface ArtigoResumo {
  id: string;
  titulo: string;
  visibilidade: VisibilidadeArtigo;
  arquivado: boolean;
  categoria: string | null;
  /** Null = generic. */
  cliente: string | null;
  responsavel: string;
  atualizadoEm: string;
  revisadoEm: string | null;
  /** Not reviewed for more than REVISAO_ARTIGO_MESES months. */
  paraRevisar: boolean;
}

export interface VersaoDoArtigo {
  versao: number;
  titulo: string;
  autor: string | null;
  criadoEm: string;
}

export interface ArtigoDetalhe extends ArtigoResumo {
  corpo: string;
  categoriaId: string | null;
  clienteId: string | null;
  modeloEquipamento: string | null;
  responsavelId: string;
  chamadoOrigemId: string | null;
  /** Ticket number as the team reads it ("HOSP-12"), when the article came from one. */
  chamadoOrigemNumero: string | null;
  revisadoPor: string | null;
  publicadoEm: string | null;
  /** The versions kept (the text the article had before each edit). */
  versoes: VersaoDoArtigo[];
}

/** What the portal suggests: the title and the first words. */
export interface ArtigoPortalResumo {
  id: string;
  titulo: string;
  trecho: string;
}

export interface ArtigoPortal {
  id: string;
  titulo: string;
  corpo: string;
  atualizadoEm: string;
}

/** True when the last review (or, never reviewed, the creation) is older than REVISAO_ARTIGO_MESES months. */
export function revisaoVencida(
  revisadoEm: string | Date | null,
  criadoEm: string | Date,
  agora: Date = new Date(),
): boolean {
  const base = new Date(revisadoEm ?? criadoEm);
  const limite = new Date(agora);
  limite.setUTCMonth(limite.getUTCMonth() - REVISAO_ARTIGO_MESES);
  return base.getTime() < limite.getTime();
}

/** The first words of an article, on one line, for a suggestion. */
export function trechoDoArtigo(corpoCompleto: string, max = 160): string {
  const linha = corpoCompleto.replace(/\s+/g, ' ').trim();
  return linha.length <= max ? linha : `${linha.slice(0, max - 1).trimEnd()}…`;
}
