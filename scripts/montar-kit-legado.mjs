// Makes the kit of the legacy agent (Windows 7 SP1 and Server 2008 R2) from the templates in apps/agente-legado/kit-producao and the two
// programs built by `AGENTE_MODULO=agente-legado node scripts/agente.mjs build` (apps/agente-legado/dist). Output: apps/agente-legado/dist/kit-legado.
//   node scripts/montar-kit-legado.mjs [--servidor https://endereco] [--saida <pasta>]
// What it does: copies the two programs, writes INSTALAR.bat with the SHA-256 sum of each program and the address of the server filled in
// (the batch file refuses a program whose sum is different), and writes every text file with CR LF (a batch file with only LF breaks its
// labels on Windows 7). It refuses to finish if a mark @@...@@ is left, or if a text file has a character outside plain ASCII (the console of
// Windows 7 would show it wrong).
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modulo = path.join(raiz, 'apps', 'agente-legado');

function argumento(nome) {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const servidor = argumento('servidor') ?? 'https://chamados.cybertecinformatica.com.br';
if (!/^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(servidor)) {
  console.error('O endereço do servidor tem que ser https://nome, sem caminho (por exemplo https://chamados.cybertecinformatica.com.br).');
  process.exit(2);
}
const saida = path.resolve(argumento('saida') ?? path.join(modulo, 'dist', 'kit-legado'));

const programas = { amd64: 'agente-legado-amd64.exe', 386: 'agente-legado-386.exe' };
const somas = {};
for (const [arq, nome] of Object.entries(programas)) {
  const origem = path.join(modulo, 'dist', nome);
  if (!existsSync(origem)) {
    console.error(`Falta ${origem}. Rode antes: AGENTE_MODULO=agente-legado GO_BIN=<go1.20> node scripts/agente.mjs build`);
    process.exit(1);
  }
  somas[arq] = createHash('sha256').update(readFileSync(origem)).digest('hex');
}

mkdirSync(saida, { recursive: true });
for (const nome of Object.values(programas)) copyFileSync(path.join(modulo, 'dist', nome), path.join(saida, nome));

function texto(nome, trocas = {}) {
  let t = readFileSync(path.join(modulo, 'kit-producao', nome), 'utf8').replace(/\r\n/g, '\n');
  for (const [marca, valor] of Object.entries(trocas)) t = t.split(marca).join(valor);
  if (/@@[A-Z0-9_]+@@/.test(t)) throw new Error(`${nome}: sobrou uma marca @@...@@ sem preencher`);
  // eslint-disable-next-line no-control-regex
  if (/[^\x09\x0a\x20-\x7e]/.test(t)) throw new Error(`${nome}: tem caractere fora do ASCII simples`);
  return t.replace(/\n/g, '\r\n');
}

writeFileSync(
  path.join(saida, 'INSTALAR.bat'),
  texto('INSTALAR.bat', { '@@SERVIDOR@@': servidor, '@@SOMA_AMD64@@': somas.amd64, '@@SOMA_386@@': somas['386'] }),
);
writeFileSync(path.join(saida, 'REMOVER.bat'), texto('REMOVER.bat'));
writeFileSync(path.join(saida, 'LEIA-ME.txt'), texto('LEIA-ME.txt'));

console.log(`Kit do agente legado em ${saida}`);
console.log(`  agente-legado-amd64.exe SHA-256 ${somas.amd64}`);
console.log(`  agente-legado-386.exe   SHA-256 ${somas['386']}`);
console.log(`  servidor ${servidor}`);
console.log('A soma de conferência do INSTALAR.bat é a de cima; mande-a ao técnico POR OUTRO CAMINHO que o do pen drive.');
