import { z } from 'zod';

const minutos = z.coerce.number().int().positive();
const segredo32 = z
  .string()
  .refine((v) => Buffer.from(v, 'base64url').length === 32, 'must be 32 bytes in base64url');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.url(),
  API_PORT: z.coerce.number().int().default(3000),
  APP_URL: z.url(),
  MFA_ENCRYPTION_KEY: segredo32,
  CHALLENGE_SECRET: segredo32,
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int(),
  SMTP_FROM: z.string().min(3),
  SESSAO_EQUIPE_INATIVIDADE_MIN: minutos.default(120),
  SESSAO_EQUIPE_ABSOLUTA_MIN: minutos.default(720),
  SESSAO_CLIENTE_INATIVIDADE_MIN: minutos.default(120),
  SESSAO_CLIENTE_ABSOLUTA_MIN: minutos.default(10080),
  LOGIN_FALHAS_POR_EMAIL: minutos.default(5),
  LOGIN_FALHAS_POR_IP: minutos.default(20),
  LOGIN_JANELA_MIN: minutos.default(15),
  LOGIN_BLOQUEIO_MIN: minutos.default(15),
  RECUPERACAO_SENHA_MIN: minutos.default(30),
  CONVITE_HORAS: minutos.default(72),
  TENTATIVAS_LOGIN_RETENCAO_DIAS: minutos.default(30),
  // Requests per minute per IP (in memory, per instance): an extra layer on top of the
  // database lockout, mainly against CPU abuse of public endpoints that hash passwords.
  LIMITE_PUBLICO_POR_MIN: minutos.default(30),
  LIMITE_AUTENTICADO_POR_MIN: minutos.default(600),
});

export type Config = z.infer<typeof schema>;

export function carregarConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = schema.safeParse(env);
  if (!r.success) {
    // Only variable names are printed, never values.
    const campos = r.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid environment configuration: ${campos}`);
  }
  return r.data;
}
