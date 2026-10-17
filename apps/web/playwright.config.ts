import { defineConfig, devices } from '@playwright/test';

// Browser tests run against the real API (port 3100) on the *test* database and a Vite
// dev server (port 5174), so they never touch development data. Mailpit must be running
// (`pnpm db:up`) for e-mail steps.
process.loadEnvFile('../../.env');

const API_PORTA = 3100;
const WEB_PORTA = 5174;
export const URL_APP = `http://localhost:${WEB_PORTA}`;

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: URL_APP, trace: 'retain-on-failure', locale: 'pt-BR' },
  projects: [
    { name: 'celular', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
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
        // Uploads on, with the fake scanner (the real one is not available in the test run).
        ANEXOS_ENVIO_ATIVO: 'true',
        ANEXOS_SCANNER: 'falso',
        S3_BUCKET: process.env.TEST_S3_BUCKET ?? '',
      },
    },
    {
      command: `pnpm exec vite --port ${WEB_PORTA}`,
      url: URL_APP,
      reuseExistingServer: false,
      env: { API_PROXY: `http://127.0.0.1:${API_PORTA}` },
    },
  ],
});
