// Copies the command log written by vm.ps1 (apps/agente/dist/registro-comandos.md, git-ignored) into
// docs/etapa-5.md, between two markers, so that every command run on the host and in the VM is in the
// document with its date and time (the David's rule). Long results are cut; passwords never enter the log.
//   node apps/agente/teste-vm/registro-para-doc.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const BOM = String.fromCharCode(0xfeff);
let bruto = readFileSync(path.join(raiz, 'apps/agente/dist/registro-comandos.md'), 'utf8');
if (bruto.startsWith(BOM)) bruto = bruto.slice(1);
const doc = path.join(raiz, 'docs/etapa-5.md');
const INICIO = '<!-- REGISTRO-COMANDOS:INICIO -->';
const FIM = '<!-- REGISTRO-COMANDOS:FIM -->';

// A row of the log may continue on the next lines (multi-line output): join them.
const linhas = [];
for (const l of bruto.split(/\r?\n/)) {
  if (/^\| 20\d\d-/.test(l)) linhas.push(l);
  else if (linhas.length && l.trim() && !/^\|---/.test(l) && !/^\| Data e hora/.test(l))
    linhas[linhas.length - 1] += ' ' + l.trim();
}
const celulas = linhas.map((l) => {
  const m = l.match(/^\| (\S+) \| (\S+) \| (`.*?`) \| ([\s\S]*) \|$/);
  if (!m) return null;
  let resultado = m[4].replace(/\s+/g, ' ');
  if (resultado.length > 220) resultado = resultado.slice(0, 217) + '...';
  return `| ${m[1].replace('T', ' ')} | ${m[2]} | ${m[3]} | ${resultado.replace(/\|/g, '\\|')} |`;
});
const tabela = [
  '| Data e hora | Onde | Comando | Resultado |',
  '| --- | --- | --- | --- |',
  ...celulas.filter(Boolean),
].join('\n');

let t = readFileSync(doc, 'utf8');
const bloco = `${INICIO}\n${tabela}\n${FIM}`;
if (t.includes(INICIO)) t = t.replace(new RegExp(`${INICIO}[\\s\\S]*?${FIM}`), () => bloco);
else throw new Error('marcadores não encontrados em docs/etapa-5.md');
writeFileSync(doc, t);
process.stdout.write(
  `${celulas.filter(Boolean).length} comandos copiados para docs/etapa-5.md` +
    String.fromCharCode(10),
);
