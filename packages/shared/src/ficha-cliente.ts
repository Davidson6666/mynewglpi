import { z } from 'zod';

// The customer sheet, "ficha do cliente" (David, 2026-11-07; docs/superpowers/specs/2026-11-07-ficha-do-cliente-design.md): general data,
// key contacts and network assets of a customer, with free extra fields. Team only. Passwords and secret extra fields are kept encrypted
// and are never part of a reading: the screen gets only "has a password".

export const TIPOS_ATIVO_FICHA = [
  'roteador',
  'link_internet',
  'switch',
  'access_point',
  'servidor_nas',
  'nobreak',
  'outro',
] as const;
export type TipoAtivoFicha = (typeof TIPOS_ATIVO_FICHA)[number];

export const ROTULO_TIPO_ATIVO: Record<TipoAtivoFicha, string> = {
  roteador: 'Roteador / gateway',
  link_internet: 'Link de internet',
  switch: 'Switch',
  access_point: 'Access point / Wi-Fi',
  servidor_nas: 'Servidor local / NAS',
  nobreak: 'Nobreak / filtro de linha',
  outro: 'Outro',
};

export const LIMITES_FICHA = {
  contatos: 50,
  ativos: 100,
  /** Extra fields of the whole sheet (general, of the contacts and of the assets together). */
  extras: 300,
  texto: 300,
  observacoes: 2000,
  rotulo: 100,
  valorExtra: 2000,
} as const;

/** Optional text: trimmed, an empty text becomes null. */
const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use no máximo ${max} letras.`)
    .nullish()
    .transform((v) => (v === undefined || v === null || v === '' ? null : v));

const dataIso = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a data no formato aaaa-mm-dd.')
  .nullish()
  .transform((v) => v ?? null);

/**
 * A free extra field. For a secret one, `valor` is: absent = keep what is kept, null = erase, text = set (only for who may see passwords).
 * For a normal one, `valor` is the text (null counts as empty).
 */
export const campoExtraSchema = z
  .object({
    id: z.uuid().optional(),
    rotulo: z
      .string()
      .trim()
      .min(1, 'Dê um nome ao campo.')
      .max(LIMITES_FICHA.rotulo, `Use no máximo ${LIMITES_FICHA.rotulo} letras.`),
    secreto: z.boolean().default(false),
    valor: z
      .string()
      .max(LIMITES_FICHA.valorExtra, `Use no máximo ${LIMITES_FICHA.valorExtra} letras.`)
      .nullable()
      .optional(),
  })
  .strict();
export type CampoExtraEntrada = z.input<typeof campoExtraSchema>;

const extrasDoItem = z.array(campoExtraSchema).max(LIMITES_FICHA.extras).default([]);

export const contatoSchema = z
  .object({
    id: z.uuid().optional(),
    funcao: z
      .string()
      .trim()
      .min(1, 'Diga a função do contato (por exemplo, Responsável financeiro).')
      .max(LIMITES_FICHA.texto, `Use no máximo ${LIMITES_FICHA.texto} letras.`),
    nome: textoOpcional(LIMITES_FICHA.texto),
    email: z
      .union([z.literal(''), z.email('Escreva um e-mail válido.').max(254)])
      .nullish()
      .transform((v) => (v ? v : null)),
    telefone: textoOpcional(LIMITES_FICHA.texto),
    extras: extrasDoItem,
  })
  .strict();

export const ativoSchema = z
  .object({
    id: z.uuid().optional(),
    tipo: z.enum(TIPOS_ATIVO_FICHA),
    /** What the person calls it ("Roteador da recepção"). */
    nome: textoOpcional(LIMITES_FICHA.texto),
    marcaModelo: textoOpcional(LIMITES_FICHA.texto),
    ipAcesso: textoOpcional(LIMITES_FICHA.texto),
    usuario: textoOpcional(LIMITES_FICHA.texto),
    /** Absent = keep, null = erase, text = set (only for who may see passwords). */
    senha: z
      .string()
      .min(1, 'A senha não pode ser vazia. Para apagar, limpe o campo.')
      .max(LIMITES_FICHA.texto)
      .nullable()
      .optional(),
    observacoes: textoOpcional(LIMITES_FICHA.observacoes),
    /** Where the equipment is (2026-11-14, the network map): absent = keep, null = no place, an id = that unit / that sector. */
    unidadeId: z.uuid().nullable().optional(),
    setorId: z.uuid().nullable().optional(),
    extras: extrasDoItem,
  })
  .strict()
  .refine((a) => !a.setorId || Boolean(a.unidadeId), {
    message: 'Escolha a unidade do setor.',
    path: ['setorId'],
  });

export const geralDaFichaSchema = z
  .object({
    inscricaoEstadual: textoOpcional(LIMITES_FICHA.texto),
    telefonePrincipal: textoOpcional(LIMITES_FICHA.texto),
    horarioFuncionamento: textoOpcional(LIMITES_FICHA.texto),
    dataCadastro: dataIso,
    tecnicoResponsavel: textoOpcional(LIMITES_FICHA.texto),
  })
  .strict();

/** The whole document sent to save the sheet. Items with an `id` are updated, without one created, the ones left out are erased. */
export const fichaSchema = z
  .object({
    /** The moment of the reading this edit starts from; the save is refused when someone saved in between. Absent on the first save. */
    atualizadoEm: z.iso.datetime().nullish(),
    geral: geralDaFichaSchema,
    contatos: z.array(contatoSchema).max(LIMITES_FICHA.contatos, 'Há contatos demais.'),
    ativos: z.array(ativoSchema).max(LIMITES_FICHA.ativos, 'Há ativos demais.'),
    extras: z.array(campoExtraSchema).max(LIMITES_FICHA.extras, 'Há campos demais.'),
  })
  .strict()
  .superRefine((f, ctx) => {
    const total =
      f.extras.length +
      f.contatos.reduce((n, c) => n + c.extras.length, 0) +
      f.ativos.reduce((n, a) => n + a.extras.length, 0);
    if (total > LIMITES_FICHA.extras) {
      ctx.addIssue({
        code: 'custom',
        message: 'Há campos extras demais na ficha.',
        path: ['extras'],
      });
    }
  });
export type FichaEntrada = z.input<typeof fichaSchema>;
export type FichaValidada = z.output<typeof fichaSchema>;

// ---------- What the API answers (never a password) ----------

export interface FichaCampoExtra {
  id: string;
  rotulo: string;
  secreto: boolean;
  /** Null for a secret one (use `temValor`). */
  valor: string | null;
  temValor: boolean;
}

export interface FichaContato {
  id: string;
  funcao: string;
  nome: string | null;
  email: string | null;
  telefone: string | null;
  extras: FichaCampoExtra[];
}

export interface FichaAtivo {
  id: string;
  tipo: TipoAtivoFicha;
  nome: string | null;
  marcaModelo: string | null;
  ipAcesso: string | null;
  usuario: string | null;
  temSenha: boolean;
  observacoes: string | null;
  /** Where the equipment is (null: no place defined yet). */
  unidadeId: string | null;
  setorId: string | null;
  extras: FichaCampoExtra[];
}

export interface FichaCliente {
  /** The moment of the last save; null while nobody saved the sheet. Send it back when saving. */
  atualizadoEm: string | null;
  /** The customer's own record, shown with the sheet (changed in "Editar" of the customer, or by Bling). */
  cadastro: {
    razaoSocial: string;
    nomeFantasia: string | null;
    cnpj: string | null;
    endereco: string | null;
  };
  geral: {
    inscricaoEstadual: string | null;
    telefonePrincipal: string | null;
    horarioFuncionamento: string | null;
    dataCadastro: string | null;
    tecnicoResponsavel: string | null;
  };
  contatos: FichaContato[];
  ativos: FichaAtivo[];
  extras: FichaCampoExtra[];
  /** Who reads the sheet may also see passwords (and so save them). */
  podeVerSenhas: boolean;
  podeEditar: boolean;
}

export const FORMATOS_EXPORTACAO_FICHA = ['xlsx', 'pdf'] as const;
export type FormatoExportacaoFicha = (typeof FORMATOS_EXPORTACAO_FICHA)[number];

export const exportarFichaQuerySchema = z
  .object({
    formato: z.enum(FORMATOS_EXPORTACAO_FICHA),
    senhas: z
      .enum(['0', '1'])
      .default('0')
      .transform((v) => v === '1'),
  })
  .strict();

/** "Mostrar" a password: which kind of item, and which one. */
export const verSenhaDaFichaSchema = z
  .object({ alvo: z.enum(['ativo', 'extra']), itemId: z.uuid() })
  .strict();
export type VerSenhaDaFicha = z.infer<typeof verSenhaDaFichaSchema>;

/** What the import answers: the proposed document (to review and save) and the notices about what was left out or kept. */
export interface PropostaDaImportacao {
  ficha: FichaValidada;
  avisos: string[];
}
