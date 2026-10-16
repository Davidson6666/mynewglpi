import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ARQUIVO_CREDENCIAIS = fileURLToPath(
  new URL('../.e2e-credenciais.json', import.meta.url),
);

// Resets the test database and creates one user per profile (apps/api/test/e2e/preparar.ts).
export default function setup(): void {
  execSync(
    `pnpm --filter @glpi/api exec tsx --conditions=development test/e2e/preparar.ts "${ARQUIVO_CREDENCIAIS}"`,
    { stdio: 'inherit' },
  );
}
