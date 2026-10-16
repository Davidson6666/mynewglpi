// Regenerates docs/modelos-importacao/*.csv from MODELOS. A test fails if they drift.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TIPOS_IMPORTACAO } from '@glpi/shared';
import { modeloCsv } from './modelos.js';

export const PASTA_MODELOS = fileURLToPath(
  new URL('../../../../docs/modelos-importacao', import.meta.url),
);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const t of TIPOS_IMPORTACAO) writeFileSync(`${PASTA_MODELOS}/modelo-${t}.csv`, modeloCsv(t));
  console.warn(`Templates written to ${PASTA_MODELOS}`);
}
