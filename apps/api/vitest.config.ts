import { defineConfig } from 'vitest/config';

process.loadEnvFile('../../.env');

// Integration and isolation tests share one PostgreSQL test database: the schema is
// recreated once (globalSetup at the root) and every file runs serially, across projects.
export default defineConfig({
  resolve: { conditions: ['development'] },
  ssr: { resolve: { conditions: ['development'] } },
  test: {
    globalSetup: ['./test/global-setup.ts'],
    fileParallelism: false,
    maxWorkers: 1,
    maxConcurrency: 1,
    testTimeout: 20_000,
    hookTimeout: 60_000,
    env: { NODE_ENV: 'test' },
    projects: [
      {
        extends: true,
        test: {
          name: 'integracao',
          include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
          exclude: ['test/**/*.isolamento.test.ts'],
        },
      },
      {
        extends: true,
        test: { name: 'isolamento', include: ['test/**/*.isolamento.test.ts'] },
      },
    ],
  },
});
