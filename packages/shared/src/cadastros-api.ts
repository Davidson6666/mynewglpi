import { z } from 'zod';
import { TIPOS_IMPORTACAO } from './auditoria.js';
import { TIPOS_CONTRATO, cnpjValido } from './cadastros.js';
import { MODOS_ACESSO } from './chamados.js';

// Request contracts of the stage 2 records API. Messages are pt-BR (shown as-is).

/** Optional text: trims, and turns an empty string into null. */
const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: `Use no máximo ${max} caracteres.` })
    .nullish()
    .transform((v) => (v ? v : null));

const textoObrigatorio = (max: number, mensagem: string) =>
  z
    .string()
    .trim()
    .min(1, { error: mensagem })
    .max(max, { error: `Use no máximo ${max} caracteres.` });

export const codigoClienteSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,19}$/, {
    error: 'Use até 20 letras sem acento, números, "-" ou "_", começando por letra ou número.',
  });

export const cnpjSchema = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v.replace(/\D/g, '') : null))
  .refine((v) => v === null || cnpjValido(v), { error: 'CNPJ inválido. Confira os números.' });

/** AnyDesk: 9 or 10 digits (spaces ignored) or an alias such as nome@ad. */
export const anydeskSchema = z
  .string()
  .trim()
  .nullish()
  .transform((v) => {
    if (!v) return null;
    const semEspacos = v.replace(/\s/g, '');
    return /^\d+$/.test(semEspacos) ? semEspacos : semEspacos.toLowerCase();
  })
  .refine(
    (v) => v === null || /^\d{9,10}$/.test(v) || /^[a-z0-9._-]{1,50}@[a-z0-9._-]{1,30}$/.test(v),
    {
      error: 'ID do AnyDesk inválido. Use os 9 ou 10 números ou o apelido (ex.: nome@ad).',
    },
  );

export const ipSchema = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || z.ipv4().safeParse(v).success || z.ipv6().safeParse(v).success, {
    error: 'IP inválido. Exemplo: 192.168.0.10.',
  });

const dataOpcional = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || z.iso.date().safeParse(v).success, { error: 'Data inválida.' });

const tagsSchema = z
  .array(z.string().trim().min(1).max(40, { error: 'Cada tag pode ter até 40 caracteres.' }))
  .max(20, { error: 'Use no máximo 20 tags.' })
  // Case-insensitive de-duplication, keeping the first spelling.
  .transform((ts) =>
    ts.filter((t, i) => ts.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i),
  );

// ---------- Clientes ----------

export const clienteSchema = z.object({
  codigoCliente: codigoClienteSchema,
  razaoSocial: textoObrigatorio(200, 'Informe a razão social ou o nome.'),
  nomeFantasia: textoOpcional(200),
  cnpj: cnpjSchema,
  endereco: textoOpcional(500),
  observacoesInternas: textoOpcional(4000),
});
export type ClienteInput = z.input<typeof clienteSchema>;

export const listarClientesSchema = z.object({
  busca: z.string().trim().max(100).optional(),
  carteira: z.enum(['minha']).optional(),
  inativos: z.enum(['1']).optional(),
});

// ---------- Unidades, setores e contratos ----------

export const unidadeSchema = z.object({
  nome: textoObrigatorio(120, 'Informe o nome da unidade.'),
  endereco: textoOpcional(500),
  responsavelLocal: textoOpcional(120),
});

export const setorSchema = z.object({
  nome: textoObrigatorio(120, 'Informe o nome do setor.'),
});

export const contratoSchema = z
  .object({
    tipo: z.enum(TIPOS_CONTRATO, { error: 'Escolha o tipo do contrato.' }),
    horasIncluidas: z.coerce
      .number({ error: 'Informe um número de horas.' })
      .min(0, { error: 'As horas não podem ser negativas.' })
      .max(99999)
      .nullish()
      .transform((v) => v ?? null),
    inicio: z.iso.date({ error: 'Informe a data de início.' }),
    fim: dataOpcional,
  })
  .refine((c) => c.fim === null || c.fim >= c.inicio, {
    error: 'O fim não pode ser antes do início.',
    path: ['fim'],
  });

// ---------- Máquinas ----------

const camposMaquina = {
  setorId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  patrimonio: textoOpcional(60),
  serial: textoOpcional(80),
  usuarioAtual: textoOpcional(120),
  sistemaOperacional: textoOpcional(120),
  ipInterno: ipSchema,
  anydeskId: anydeskSchema,
  garantiaAte: dataOpcional,
  notaFiscal: textoOpcional(60),
  modoAcessoPadrao: z.enum(MODOS_ACESSO).optional(),
};

export const criarMaquinaSchema = z.object({
  clienteId: z.uuid(),
  unidadeId: z.uuid({ error: 'Escolha a unidade.' }),
  nome: textoObrigatorio(120, 'Informe o nome da máquina.'),
  ...camposMaquina,
  tags: tagsSchema.default([]),
});

/** Partial update: only the keys sent are changed. */
export const alterarMaquinaSchema = z
  .object({
    unidadeId: z.uuid(),
    nome: textoObrigatorio(120, 'Informe o nome da máquina.'),
    ...camposMaquina,
    tags: tagsSchema,
  })
  .partial();
export type AlterarMaquinaInput = z.input<typeof alterarMaquinaSchema>;

export const listarMaquinasSchema = z.object({
  clienteId: z.uuid().optional(),
  unidadeId: z.uuid().optional(),
  inativas: z.enum(['1']).optional(),
  // Only the machines whose active agent is the legacy one ("Windows antigo"; team only, the database hides agents from anyone else).
  agenteLegado: z.enum(['1']).optional(),
});

// ---------- Carteira e vínculos ----------

export const carteiraSchema = z.object({
  clienteIds: z.array(z.uuid()).max(5000),
});

export const unidadesUsuarioSchema = z.object({
  clienteId: z.uuid(),
  unidadeIds: z.array(z.uuid()).max(1000),
});

// ---------- Busca ----------

export const buscaSchema = z.object({
  q: z.string().trim().min(2).max(100),
});

// ---------- Importação ----------

export const TAMANHO_MAXIMO_IMPORTACAO = 5 * 1024 * 1024;
export const LINHAS_MAXIMAS_IMPORTACAO = 5000;

export const importacaoSchema = z.object({
  tipo: z.enum(TIPOS_IMPORTACAO),
  nomeArquivo: z.string().trim().min(1).max(255),
  // Base64; 5 MB of file is about 6.7 MB of base64.
  conteudoBase64: z
    .string()
    .min(1)
    .max(Math.ceil((TAMANHO_MAXIMO_IMPORTACAO * 4) / 3) + 4),
});
export type ImportacaoInput = z.infer<typeof importacaoSchema>;

export const tipoImportacaoParamSchema = z.object({ tipo: z.enum(TIPOS_IMPORTACAO) });
