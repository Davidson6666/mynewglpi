import { defineConfig } from 'vitest/config';

process.loadEnvFile('../../.env');

// Integration and isolation tests share one PostgreSQL test database, so files run serially.
const comum = {
  globalSetup: ['./test/global-setup.ts'],
  fileParallelism: false,
  testTimeout: 20_000,
  hookTimeout: 60_000,
  env: { NODE_ENV: 'test' },
};

export default defineConfig({
  resolve: { conditions: ['development'] },
  ssr: { resolve: { conditions: ['development'] } },
  test: {
    projects: [
      {
        extends: true,
        test: {
          ...comum,
          name: 'integracao',
          include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
          exclude: ['test/**/*.isolamento.test.ts'],
        },
      },
      {
        extends: true,
        test: { ...comum, name: 'isolamento', include: ['test/**/*.isolamento.test.ts'] },
      },
    ],
  },
});
