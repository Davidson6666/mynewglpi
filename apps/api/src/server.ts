import { apagarTentativasAntigas } from './auth/limite.js';
import { construirApp, REDACAO_LOG } from './app.js';
import { carregarConfig } from './config.js';
import { criarDb } from './db/cliente.js';
import { criarMailerSmtp } from './email/email.js';

const config = carregarConfig();
const { db } = criarDb(config.DATABASE_URL);
const mailer = criarMailerSmtp({
  host: config.SMTP_HOST,
  port: config.SMTP_PORT,
  from: config.SMTP_FROM,
});

const app = await construirApp(
  { config, db, mailer },
  {
    logger: { level: config.NODE_ENV === 'production' ? 'info' : 'debug', redact: REDACAO_LOG },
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

// Render and other hosts need 0.0.0.0; local development stays on loopback.
await app.listen({ port: config.API_PORT, host: process.env.API_HOST ?? '127.0.0.1' });
