// Stage 5, step 6: writes a signed release made by the TypeScript tool, for the Go tests of the agent to verify (the two
// languages must agree byte for byte on the signed text and on the signature). Only PUBLIC data is written: the key pair is
// made here and its private half is thrown away. Run it again only if the format of the manifest changes:
//   pnpm --filter @glpi/api exec tsx --conditions=development src/agente/fixture-go.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { assinarArquivo, gerarParDeChaves } from './assinatura.js';

// `--legado` writes the fixture of the legacy agent (apps/agente-legado, platform windows-legado-386) and leaves the regular one alone.
const legado = process.argv.includes('--legado');
const pasta = resolve(
  import.meta.dirname,
  '..',
  '..',
  '..',
  legado ? 'agente-legado' : 'agente',
  'internal',
  'atualizacao',
  'testdata',
);
mkdirSync(pasta, { recursive: true });
const par = gerarParDeChaves();
const arquivo = Buffer.from('conteudo-de-teste-do-agente-versao-0.6.0\n'.repeat(20));
const assinado = assinarArquivo(
  arquivo,
  '0.6.0',
  par.privadaPem,
  new Date('2026-10-24T12:00:00.000Z'),
  legado ? 'windows-legado-386' : 'windows-amd64',
);
writeFileSync(join(pasta, 'chave_publica.b64'), par.publicaBase64);
writeFileSync(join(pasta, 'manifesto.json'), assinado.manifesto);
writeFileSync(join(pasta, 'manifesto.sig'), assinado.assinatura);
writeFileSync(join(pasta, 'arquivo.bin'), arquivo);
console.log(`Fixture gravada em ${pasta}`);
