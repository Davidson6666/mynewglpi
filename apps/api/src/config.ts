import {
  NFO_RETENCAO_DIAS_PADRAO,
  PAUSA_ALERTA_HORAS_PADRAO,
  RETENCAO_INVENTARIO_MINIMO_DIAS,
  RETENCAO_INVENTARIO_PADRAO_DIAS,
} from '@glpi/shared';
import { z } from 'zod';

const minutos = z.coerce.number().int().positive();
const segredo32 = z
  .string()
  .refine((v) => Buffer.from(v, 'base64url').length === 32, 'must be 32 bytes in base64url');

/** An empty variable in `.env` means "not set". */
const vazioVira = (v: unknown) => (v === '' ? undefined : v);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.url(),
  // Scheduled jobs (glpi_sistema). Optional: without it the jobs do not run.
  DATABASE_SISTEMA_URL: z.url().optional(),
  API_PORT: z.coerce.number().int().default(3000),
  APP_URL: z.url(),
  MFA_ENCRYPTION_KEY: segredo32,
  CHALLENGE_SECRET: segredo32,
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int(),
  SMTP_FROM: z.string().min(3),
  // Amazon SES (or any provider) asks for a login and an encrypted connection. Both user and password are given or neither; with a
  // login the connection MUST be encrypted (the password never travels in the clear), see problemasSmtp.
  SMTP_USUARIO: z.preprocess(vazioVira, z.string().min(1).optional()),
  SMTP_SENHA: z.preprocess(vazioVira, z.string().min(1).optional()),
  SMTP_EXIGE_TLS: z.enum(['true', 'false']).default('false'),
  SESSAO_EQUIPE_INATIVIDADE_MIN: minutos.default(120),
  SESSAO_EQUIPE_ABSOLUTA_MIN: minutos.default(720),
  SESSAO_CLIENTE_INATIVIDADE_MIN: minutos.default(120),
  SESSAO_CLIENTE_ABSOLUTA_MIN: minutos.default(10080),
  // The session of a COMPUTER (the portal opened by the shortcut): short, because the shortcut makes a new one in one click.
  SESSAO_PC_INATIVIDADE_MIN: minutos.default(60),
  SESSAO_PC_ABSOLUTA_MIN: minutos.default(480),
  // The link that opens the portal of a computer: the agent renews the one inside the shortcut every few minutes (docs/acesso-pelo-pc.md),
  // so each lives a bit longer than that. The first browser to use it keeps it for the minutes that remain; any other is refused.
  LINK_PC_MIN: minutos.default(12),
  LOGIN_FALHAS_POR_EMAIL: minutos.default(5),
  LOGIN_FALHAS_POR_IP: minutos.default(20),
  LOGIN_JANELA_MIN: minutos.default(15),
  LOGIN_BLOQUEIO_MIN: minutos.default(15),
  RECUPERACAO_SENHA_MIN: minutos.default(30),
  CONVITE_HORAS: minutos.default(72),
  // 'true': an invitation made by the TEAM (admin or manager) is NOT sent by e-mail; the link is shown once, on the screen of who
  // invited, to be handed over by hand (a stopgap while there is no mail provider). Turn it off when e-mail works.
  CONVITE_LINK_NA_TELA: z.enum(['true', 'false']).default('false'),
  TENTATIVAS_LOGIN_RETENCAO_DIAS: minutos.default(30),
  // Stage 5, step 3: how long the inventory snapshots are kept (docs/retencao.md). PROVISIONAL: 1 year until the
  // accountant or the lawyer confirms. Outside NODE_ENV=test the smallest value is 30 days (see problemasRetencao).
  // 2026-11-15: how long the events of the agent (diagnosis) are kept, in days (7 to 365). Default 30 (David).
  EVENTOS_RETENCAO_DIAS: z.coerce.number().int().min(7).max(365).default(30),
  INVENTARIO_RETENCAO_DIAS: z.coerce
    .number()
    .int()
    .min(1)
    .max(36500)
    .default(RETENCAO_INVENTARIO_PADRAO_DIAS),
  // 2026-10-30: how long the msinfo32 files (.nfo) of the machines are kept (docs/retencao.md). PROVISIONAL: 90 days until the
  // accountant or the lawyer confirms.
  NFO_RETENCAO_DIAS: z.coerce.number().int().min(1).max(3650).default(NFO_RETENCAO_DIAS_PADRAO),
  // Requests per minute per IP (in memory, per instance): an extra layer on top of the
  // database lockout, mainly against CPU abuse of public endpoints that hash passwords.
  LIMITE_PUBLICO_POR_MIN: minutos.default(30),
  LIMITE_AUTENTICADO_POR_MIN: minutos.default(600),
  // Collection agents (stage 5): per address, since many machines of one customer share it.
  LIMITE_AGENTE_POR_MIN: minutos.default(120),
  // Stage 6: a ticket paused for this many hours is shown with an alert on the manager dashboard.
  PAUSA_ALERTA_HORAS: minutos.default(PAUSA_ALERTA_HORAS_PADRAO),
  // 2026-11-05: the PUBLIC Ed25519 keys of the agent releases (base64, comma separated; the same ones inside the agent). Without them
  // the screen cannot publish a release (503). Public: nothing secret here.
  AGENTE_CHAVES_PUBLICAS: z.string().optional(),
  // Stage 3: Telegram. The token is a secret: never logged, printed or stored.
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),
  // 'false' (default): notifications are recorded as simulated, nothing leaves the server.
  TELEGRAM_ENVIO_ATIVO: z.enum(['true', 'false']).default('false'),
  TELEGRAM_API_URL: z.url().default('https://api.telegram.org'),
  NOTIFICACAO_MAX_TENTATIVAS: minutos.default(5),
  // Stage 4, step 11: e-mail notices to customers (status change, team reply). 'false' (default):
  // the job records them as simulated and sends nothing. Invitation, password recovery and
  // new-device e-mails are not affected by this switch. No real provider without David's approval.
  AVISOS_EMAIL_ATIVO: z.enum(['true', 'false']).default('false'),
  // Fleet mass-drop watcher (docs/superpowers/plans/2026-12-03-alertas-da-frota.md). On: samples and records alerts; the Telegram sends
  // them only when TELEGRAM_ENVIO_ATIVO=true, otherwise they are recorded as simulated.
  FROTA_VIGIA_ATIVO: z.enum(['true', 'false']).default('true'),
  // Step 12: how to reach the store, shown on the public emergency page. Empty = not set yet.
  CONTATO_TELEFONE: z.preprocess(
    vazioVira,
    z
      .string()
      .regex(/^[0-9 ()+.-]{8,20}$/)
      .optional(),
  ),
  // Country + area code + number, digits only (the page builds the chat link from the number).
  CONTATO_WHATSAPP: z.preprocess(
    vazioVira,
    z
      .string()
      .regex(/^[0-9]{10,15}$/)
      .optional(),
  ),
  // Stage 4: attachments. Upload stays OFF until a real malware scanner exists, in every
  // environment (David, 2026-10-16). The fake scanner is a test double, never in production.
  ANEXOS_ENVIO_ATIVO: z.enum(['true', 'false']).default('false'),
  ANEXOS_SCANNER: z.enum(['nenhum', 'falso']).default('nenhum'),
  // The ONE exception to that rule (David, 2026-11-07): the picture of the wallpaper may be sent without a scanner, because it is never
  // kept as it came (it is decoded and rebuilt from its pixels, without metadata), is only JPG or PNG, and lives in the database, not in
  // the attachment storage. Its own switch: ANEXOS_ENVIO_ATIVO neither turns it on nor off.
  PAPEL_DE_PAREDE_ENVIO_ATIVO: z.enum(['true', 'false']).default('false'),
  ANEXOS_LINK_SECRET: segredo32.optional(),
  // 2026-11-07: encrypts the passwords of the customer sheet (and the Bling tokens) at rest. Without it the sheet works but keeps no password.
  SEGREDOS_CHAVE: z.preprocess(vazioVira, segredo32.optional()),
  // 2026-11-07: the Bling connection (read only: a customer's record is looked up by CNPJ, nothing is ever written to Bling). Off by
  // default; on, it needs the three values of the Bling app and the key above.
  // 2026-11-15: the weekly routine of reference prices (Mercado Livre API and stores). Built LATER, once the app and the rate limit are confirmed
  // (docs/ligar-os-precos.md): until then these only hold the place, and the prices of the machine report are filled by hand.
  PRECOS_AUTOMATICOS_ATIVO: z.enum(['true', 'false']).default('false'),
  MERCADOLIVRE_CLIENT_ID: z.preprocess(vazioVira, z.string().min(1).optional()),
  MERCADOLIVRE_CLIENT_SECRET: z.preprocess(vazioVira, z.string().min(1).optional()),
  BLING_ATIVO: z.enum(['true', 'false']).default('false'),
  BLING_CLIENT_ID: z.preprocess(vazioVira, z.string().min(1).optional()),
  BLING_CLIENT_SECRET: z.preprocess(vazioVira, z.string().min(1).optional()),
  BLING_REDIRECT_URI: z.preprocess(vazioVira, z.url().optional()),
  S3_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_BUCKET: z.string().min(3).optional(),
  S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).default('false'),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
});

/**
 * The retention period of the inventory may be shorter than the minimum ONLY in a test environment, named by the
 * explicit variable NODE_ENV=test. The minimum exists because of the agent's late-delivery window
 * (JANELA_ENTREGA_ATRASADA_DIAS): the database enforces the same rule on its own. Development counts as "not test".
 */
function problemasRetencao(c: z.infer<typeof schema>): string[] {
  return c.NODE_ENV !== 'test' && c.INVENTARIO_RETENCAO_DIAS < RETENCAO_INVENTARIO_MINIMO_DIAS
    ? ['INVENTARIO_RETENCAO_DIAS']
    : [];
}

const SMTP_LOCAL = new Set(['localhost', '127.0.0.1', '::1']);

/** Cross-field rules for the e-mail connection. Returns the offending variable names (never values). */
export function problemasSmtp(c: z.infer<typeof schema>): string[] {
  const p: string[] = [];
  if (Boolean(c.SMTP_USUARIO) !== Boolean(c.SMTP_SENHA)) p.push('SMTP_USUARIO', 'SMTP_SENHA');
  if (c.SMTP_USUARIO && c.SMTP_EXIGE_TLS !== 'true') p.push('SMTP_EXIGE_TLS');
  // In production a real mail server (not this machine) must be reached over an encrypted connection.
  if (
    c.NODE_ENV === 'production' &&
    !SMTP_LOCAL.has(c.SMTP_HOST) &&
    c.SMTP_EXIGE_TLS !== 'true' &&
    !p.includes('SMTP_EXIGE_TLS')
  ) {
    p.push('SMTP_EXIGE_TLS');
  }
  return p;
}

/** Cross-field rules for attachments. Returns the offending variable names. */
function problemasAnexos(c: z.infer<typeof schema>): string[] {
  const p: string[] = [];
  if (c.NODE_ENV === 'production' && c.ANEXOS_SCANNER === 'falso') p.push('ANEXOS_SCANNER');
  if (c.ANEXOS_ENVIO_ATIVO === 'true') {
    if (c.ANEXOS_SCANNER === 'nenhum') p.push('ANEXOS_SCANNER');
    for (const k of [
      'ANEXOS_LINK_SECRET',
      'S3_BUCKET',
      'S3_ACCESS_KEY_ID',
      'S3_SECRET_ACCESS_KEY',
    ] as const) {
      if (!c[k]) p.push(k);
    }
  }
  return p;
}

/** Cross-field rules for Bling. Returns the offending variable names (never values). */
function problemasBling(c: z.infer<typeof schema>): string[] {
  if (c.BLING_ATIVO !== 'true') return [];
  return (
    ['BLING_CLIENT_ID', 'BLING_CLIENT_SECRET', 'BLING_REDIRECT_URI', 'SEGREDOS_CHAVE'] as const
  ).filter((k) => !c[k]);
}

/** Cross-field rules for the price routine: turning it on needs the Mercado Livre data. Returns the offending variable names (never values). */
function problemasPrecos(c: z.infer<typeof schema>): string[] {
  if (c.PRECOS_AUTOMATICOS_ATIVO !== 'true') return [];
  return (['MERCADOLIVRE_CLIENT_ID', 'MERCADOLIVRE_CLIENT_SECRET'] as const).filter((k) => !c[k]);
}

export type Config = z.infer<typeof schema>;

export function carregarConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = schema.safeParse(env);
  if (!r.success) {
    // Only variable names are printed, never values.
    const campos = r.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid environment configuration: ${campos}`);
  }
  const problemas = [
    ...problemasAnexos(r.data),
    ...problemasBling(r.data),
    ...problemasPrecos(r.data),
    ...problemasRetencao(r.data),
    ...problemasSmtp(r.data),
  ];
  if (problemas.length) {
    throw new Error(`Invalid environment configuration: ${problemas.join(', ')}`);
  }
  return r.data;
}
