import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ARQUIVO_CREDENCIAIS = fileURLToPath(
  new URL('../.e2e-credenciais.json', import.meta.url),
);

const ARQUIVO_SEMEAR_PORTAL = fileURLToPath(new URL('./seed-portal.ts', import.meta.url));

// Resets the test database and creates one user per profile (apps/api/test/e2e/preparar.ts),
// then the customer portal data (seed-portal.ts: tickets, technician, comments).
export default function setup(): void {
  execSync(
    `pnpm --filter @glpi/api exec tsx --conditions=development test/e2e/preparar.ts "${ARQUIVO_CREDENCIAIS}"`,
    { stdio: 'inherit' },
  );
  execSync(
    `pnpm --filter @glpi/api exec tsx --conditions=development "${ARQUIVO_SEMEAR_PORTAL}" "${ARQUIVO_CREDENCIAIS}"`,
    { stdio: 'inherit' },
  );
}
