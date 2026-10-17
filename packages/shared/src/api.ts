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

export const criarConviteSchema = z.object({
  email,
  perfil: z.enum(PERFIS),
  clienteId: z.uuid().nullable(),
});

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
