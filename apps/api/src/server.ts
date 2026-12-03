import { apagarTentativasAntigas } from './auth/limite.js';
import { montarAnexos, scannerDaConfig } from './anexos/montar.js';
import { construirApp, REDACAO_LOG, SERIALIZADORES_LOG } from './app.js';
import { carregarConfig } from './config.js';
import { criarDb } from './db/cliente.js';
import { criarMailerSmtp } from './email/email.js';
import { erroPg } from './erros.js';
import { agendarTarefas } from './chamados/tarefas.js';
import { criarTelegram } from './chamados/telegram.js';

const config = carregarConfig();
const { db } = criarDb(config.DATABASE_URL);
const mailer = criarMailerSmtp({
  host: config.SMTP_HOST,
  port: config.SMTP_PORT,
  from: config.SMTP_FROM,
  usuario: config.SMTP_USUARIO,
  senha: config.SMTP_SENHA,
  exigeTls: config.SMTP_EXIGE_TLS === 'true',
});

const anexos = montarAnexos(config);
const scanner = scannerDaConfig(config);

const app = await construirApp(
  { config, db, mailer, anexos },
  {
    logger: {
      level: config.NODE_ENV === 'production' ? 'info' : 'debug',
      redact: REDACAO_LOG,
      serializers: SERIALIZADORES_LOG,
    },
    trustProxy: process.env.TRUST_PROXY === 'true',
  },
);

// Retention of failed login attempts (personal data). Runs hourly.
const limpar = async () => {
  try {
    const n = await apagarTentativasAntigas(db, config);
    if (n > 0) app.log.info({ n }, 'old login attempts deleted');
  } catch (err) {
    app.log.error({ err }, 'login attempts cleanup failed');
  }
};
void limpar();
setInterval(limpar, 3600_000).unref();

// Scheduled jobs: SLA alerts, escalations, auto-close and notification delivery.
if (config.DATABASE_SISTEMA_URL) {
  const sistema = criarDb(config.DATABASE_SISTEMA_URL);
  agendarTarefas(
    {
      db: sistema.db,
      telegram: criarTelegram(config),
      appUrl: config.APP_URL,
      maxTentativas: config.NOTIFICACAO_MAX_TENTATIVAS,
      mailer,
      retencaoInventarioDias: config.INVENTARIO_RETENCAO_DIAS,
      retencaoEventosDias: config.EVENTOS_RETENCAO_DIAS,
      armazenamentoNfo: anexos?.armazenamento,
      avisosEmailAtivo: config.AVISOS_EMAIL_ATIVO === 'true',
      frotaVigiaAtivo: config.FROTA_VIGIA_ATIVO === 'true',
      // Verification runs only with storage and a scanner; without them files stay pending.
      anexos: anexos && scanner ? { armazenamento: anexos.armazenamento, scanner } : undefined,
    },
    sistema.pool,
    (err) => {
      // Same rule as the API: database errors by code only (messages carry query params).
      const pg = erroPg(err);
      app.log.error(
        pg
          ? { codigo: pg.code, tabela: pg.table, restricao: pg.constraint }
          : { err: { tipo: (err as Error).name, mensagem: (err as Error).message } },
        'scheduled jobs failed',
      );
    },
  );
} else {
  app.log.warn('DATABASE_SISTEMA_URL not set: scheduled jobs disabled');
}
if (!anexos?.envioAtivo) app.log.info('attachment upload is off (ANEXOS_ENVIO_ATIVO)');
if (config.PAPEL_DE_PAREDE_ENVIO_ATIVO !== 'true')
  app.log.info('wallpaper upload is off (PAPEL_DE_PAREDE_ENVIO_ATIVO)');

// Render and other hosts need 0.0.0.0; local development stays on loopback.
await app.listen({ port: config.API_PORT, host: process.env.API_HOST ?? '127.0.0.1' });
