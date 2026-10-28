import { z } from 'zod';
import { SENHA_MAX, SENHA_MIN } from './constantes.js';
import { PERFIS, PERMISSOES, PERMISSOES_SO_POR_VINCULO, TIPOS_USUARIO } from './permissoes.js';
import { VISOES } from './visoes.js';

// Request/response contracts shared by API (validation at the edge) and web (forms).
// User-facing messages are pt-BR on purpose.

const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: 'Informe um e-mail válido.' }).max(254));

const senhaNova = z
  .string()
  .min(SENHA_MIN, { error: `A senha precisa ter pelo menos ${SENHA_MIN} caracteres.` })
  .max(SENHA_MAX, { error: `A senha pode ter no máximo ${SENHA_MAX} caracteres.` });

const codigoMfa = z
  .string()
  .trim()
  .regex(/^\d{6}$/, { error: 'O código tem 6 números.' });

const token = z.string().min(20).max(200);

export const loginSchema = z.object({
  email,
  senha: z.string().min(1, { error: 'Informe a senha.' }).max(SENHA_MAX),
});

export const mfaSchema = z.object({ codigo: codigoMfa });

export const recuperarSenhaSchema = z.object({ email });

export const redefinirSenhaSchema = z.object({ token, senha: senhaNova });

export const aceitarConviteSchema = z.object({
  token,
  nome: z.string().trim().min(2, { error: 'Informe seu nome.' }).max(120),
  senha: senhaNova,
});

/** "Criar acesso ao portal" for a name of a machine: the customer and the unit come from the machine, only the e-mail is typed. */
export const criarAcessoDaPessoaSchema = z.object({ email }).strict();

export const criarConviteSchema = z.object({
  email,
  perfil: z.enum(PERFIS),
  clienteId: z.uuid().nullable(),
});

/**
 * A customer manager invites a colleague (docs/etapa-4.md). There is NO profile field: the
 * profile is always `cliente`, decided by the server. Unknown keys (such as `perfil`) are
 * refused instead of ignored.
 */
export const convidarColegaSchema = z
  .object({
    email,
    clienteId: z.uuid(),
    unidadeIds: z.array(z.uuid()).min(1, { error: 'Escolha ao menos uma unidade.' }).max(50),
  })
  .strict();
export type ConvidarColegaInput = z.infer<typeof convidarColegaSchema>;

/** Same answer whether or not the e-mail already has an account (no account enumeration). */
export const MSG_CONVITE_COLEGA =
  'Pronto. Se o e-mail estiver correto, a pessoa vai receber as instruções para entrar.';

/** Convites per customer manager per hour (blocks using the portal to send e-mail spam). */
export const LIMITE_CONVITES_POR_HORA = 20;
/** And per rolling 24 hours, so the hourly limit cannot become bulk e-mail over a day. */
export const LIMITE_CONVITES_POR_DIA = 50;

/** Store admin marks or unmarks a customer user as manager of a customer. */
export const gestorDoClienteSchema = z.object({ clienteId: z.uuid(), eGestor: z.boolean() });

export const alterarPerfisSchema = z.object({
  perfis: z.array(z.enum(PERFIS)).min(1, { error: 'Escolha ao menos um perfil.' }),
});

export const alterarPermissoesSchema = z.object({
  individuais: z.array(
    z.object({
      // Link-only permissions (customer manager) cannot be granted individually.
      permissao: z.enum(PERMISSOES).refine((p) => !PERMISSOES_SO_POR_VINCULO.includes(p), {
        error: 'Essa permissão vem do vínculo de gestor do cliente.',
      }),
      concedida: z.boolean(),
    }),
  ),
});

export const idParamSchema = z.object({ id: z.uuid() });

export const sessaoUsuarioSchema = z.object({
  id: z.uuid(),
  nome: z.string(),
  email: z.string(),
  tipo: z.enum(TIPOS_USUARIO),
  perfis: z.array(z.enum(PERFIS)),
  permissoes: z.array(z.enum(PERMISSOES)),
  visoes: z.array(z.enum(VISOES)),
  visaoInicial: z.enum(VISOES).nullable(),
  clientes: z.array(z.object({ id: z.uuid(), nome: z.string() })),
  /** Set only for the session of a COMPUTER (the portal opened by the shortcut): the machine this session speaks for. */
  maquina: z.object({ id: z.uuid(), nome: z.string() }).nullable().default(null),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type CriarConviteInput = z.infer<typeof criarConviteSchema>;
export type SessaoUsuario = z.infer<typeof sessaoUsuarioSchema>;

/** Result of POST /auth/login: either logged in, or a second step is required. */
export type ResultadoLogin =
  | { etapa: 'concluido'; usuario: SessaoUsuario }
  | { etapa: 'mfa' }
  | { etapa: 'mfa_cadastro'; otpauthUrl: string; segredo: string };

/** Error body returned by the API. `mensagem` is always safe to show to the user. */
export interface ErroApi {
  mensagem: string;
  campos?: Record<string, string>;
}
