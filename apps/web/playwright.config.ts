import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';
import { publicaDeTesteE2E } from './e2e/chave-teste-e2e';

// Browser tests run against the real API (port 3100) on the *test* database and a Vite
// dev server (port 5174), so they never touch development data. Mailpit must be running
// (`pnpm db:up`) for e-mail steps.
process.loadEnvFile('../../.env');

const API_PORTA = 3100;
const WEB_PORTA = 5174;
export const URL_APP = `http://localhost:${WEB_PORTA}`;
// The installable-app tests (service worker) need the PRODUCTION build, served by `vite preview`
// on its own port with its own API instance, because the API only accepts requests whose Origin
// is its APP_URL.
const API_PORTA_PWA = 3101;
const WEB_PORTA_PWA = 4174;
export const URL_APP_PWA = `http://localhost:${WEB_PORTA_PWA}`;
// Specs that need the production build and the API instance with attachment upload OFF (the real default).
const PWA = /(pwa|anexos-desligados|cabecalhos)\.spec\.ts/;
// The production build and its API only start when the `pwa` project can run (all projects, or
// `--project=pwa`): a run of the other projects does not need to build the app first.
const projetosPedidos = process.argv.flatMap((a, i, v) =>
  a.startsWith('--project=')
    ? [a.slice('--project='.length)]
    : a === '--project'
      ? [v[i + 1] ?? '']
      : [],
);
const comPwa = projetosPedidos.length === 0 || projetosPedidos.includes('pwa');

const PWA_SERVIDORES: Extract<PlaywrightTestConfig['webServer'], unknown[]> = [
  {
    command: 'pnpm --filter @glpi/api exec tsx --conditions=development src/server.ts',
    url: `http://127.0.0.1:${API_PORTA_PWA}/api/saude`,
    reuseExistingServer: false,
    env: {
      ...(process.env as Record<string, string>),
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
      API_PORT: String(API_PORTA_PWA),
      APP_URL: URL_APP_PWA,
      LIMITE_PUBLICO_POR_MIN: '1000',
      // Attachment upload OFF, like production: the "envio indisponível" notice is tested on this
      // instance (e2e/anexos-desligados.spec.ts). The other instance has it on.
      ANEXOS_ENVIO_ATIVO: 'false',
      ANEXOS_SCANNER: 'nenhum',
      S3_BUCKET: process.env.TEST_S3_BUCKET ?? '',
      CONTATO_TELEFONE: '(11) 4000-1234',
      CONTATO_WHATSAPP: '5511999998888',
    },
  },
  {
    command: `pnpm exec vite build && pnpm exec vite preview --port ${WEB_PORTA_PWA} --strictPort`,
    url: URL_APP_PWA,
    reuseExistingServer: false,
    timeout: 180_000,
    env: { API_PROXY: `http://127.0.0.1:${API_PORTA_PWA}` },
  },
];

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: URL_APP, trace: 'retain-on-failure', locale: 'pt-BR' },
  projects: [
    { name: 'celular', testIgnore: PWA, use: { ...devices['Pixel 7'] } },
    { name: 'desktop', testIgnore: PWA, use: { ...devices['Desktop Chrome'] } },
    {
      name: 'pwa',
      testMatch: PWA,
      use: { ...devices['Desktop Chrome'], baseURL: URL_APP_PWA, serviceWorkers: 'allow' },
    },
  ],
  webServer: [
    {
      command: 'pnpm --filter @glpi/api exec tsx --conditions=development src/server.ts',
      url: `http://127.0.0.1:${API_PORTA}/api/saude`,
      reuseExistingServer: false,
      env: {
        ...(process.env as Record<string, string>),
        NODE_ENV: 'test',
        DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
        API_PORT: String(API_PORTA),
        APP_URL: URL_APP,
        LIMITE_PUBLICO_POR_MIN: '1000',
        // The public half of the browser-test signing key (e2e/chave-teste-e2e.ts), for publishing an agent release.
        AGENTE_CHAVES_PUBLICAS: publicaDeTesteE2E(),
        // The key that encrypts the passwords of the customer sheet: a fixed one made ONLY for the browser tests.
        SEGREDOS_CHAVE: Buffer.alloc(32, 5).toString('base64url'),
        // The wallpaper picture has its own upload switch (2026-11-07).
        PAPEL_DE_PAREDE_ENVIO_ATIVO: 'true',
        // Uploads on, with the fake scanner (the real one is not available in the test run).
        ANEXOS_ENVIO_ATIVO: 'true',
        ANEXOS_SCANNER: 'falso',
        S3_BUCKET: process.env.TEST_S3_BUCKET ?? '',
        CONTATO_TELEFONE: '(11) 4000-1234',
        CONTATO_WHATSAPP: '5511999998888',
      },
    },
    {
      command: `pnpm exec vite --port ${WEB_PORTA}`,
      url: URL_APP,
      reuseExistingServer: false,
      env: { API_PROXY: `http://127.0.0.1:${API_PORTA}` },
    },
    ...(comPwa ? PWA_SERVIDORES : []),
  ],
});
