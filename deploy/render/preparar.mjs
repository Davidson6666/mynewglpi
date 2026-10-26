// Render only (docs/hospedagem-render.md). The pre-deploy of the API, as ONE command: Render may not run a command line through a shell, in
// which case "a && b && c" would run only "a" (that is what happened on the first deploy: the roles were made and the migrations never ran).
//   1. papeis.mjs     the three roles and the database ownership
//   2. migrar.js      the migrations and the reference data, as glpi_owner
//   3. verificar.mjs  proof that the runtime roles can read the tables
// Stops at the first step that fails, so the new version never goes live on a half-made database.
import { spawnSync } from 'node:child_process';

const passos = [
  ['papeis', ['render/papeis.mjs']],
  ['migrations', ['render/iniciar.mjs', 'node', 'dist/db/migrar.js']],
  ['verification', ['render/iniciar.mjs', 'node', 'render/verificar.mjs']],
];
for (const [nome, args] of passos) {
  console.warn(`prepare: ${nome}...`);
  const r = spawnSync(process.execPath, args, { stdio: 'inherit', env: process.env });
  if (r.status !== 0) {
    console.warn(
      `prepare: step "${nome}" failed (exit ${r.status ?? r.signal}): stopping this deploy`,
    );
    process.exit(1);
  }
}
console.warn('prepare: all steps done');
