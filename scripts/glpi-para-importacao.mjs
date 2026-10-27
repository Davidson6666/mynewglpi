#!/usr/bin/env node
// Turns a GLPI "Computers" CSV export into the three spreadsheets of the import screen (clientes, unidades, maquinas).
//
//   node scripts/glpi-para-importacao.mjs <export.csv> <output folder>
//
// Reads the columns "Nome", "Tipo", "Sistema Operativo - Nome" and "Grupo" (any others are ignored: hardware is collected by the
// agent later). The GLPI group is the customer. A machine without a group goes to the default customer and gets the tag
// "Revisar cliente", so the team can find and move it. Nothing is sent anywhere: it only writes files in the output folder, which
// must be OUTSIDE the repository (the export holds customer data).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// GLPI group -> customer of the new system. The legal name is a placeholder to be corrected on the customer screen.
const CLIENTES = {
  'CART. MELLO': { codigo: 'CART-MELLO', nome: 'Cartório Mello' },
  'CART GIDEON': { codigo: 'CART-GIDEON', nome: 'Cartório Gideon' },
  'AMOR SAÚDE CM': { codigo: 'AMOR-SAUDE', nome: 'Amor Saúde' },
  SISNOR: { codigo: 'SISNOR', nome: 'Sisnor' },
  'CLINICA OTO OFTAL': { codigo: 'CLINICA-OTO', nome: 'Clínica Oto Oftal' },
};
const CLIENTE_PADRAO = CLIENTES['AMOR SAÚDE CM'];
const UNIDADE = 'Matriz';
const TAG_REVISAR = 'Revisar cliente';
const TAG_GLPI = 'Importado do GLPI';

/** Minimal CSV reader: ";" or "," separator, quotes, doubled quotes. */
export function lerCsv(texto) {
  const t = texto.startsWith(BOM) ? texto.slice(1) : texto;
  const sep =
    (t.split('\n')[0].match(/;/g) ?? []).length >= (t.split('\n')[0].match(/,/g) ?? []).length
      ? ';'
      : ',';
  const linhas = [];
  let linha = [];
  let celula = '';
  let aspas = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (aspas) {
      if (c === '"' && t[i + 1] === '"') {
        celula += '"';
        i++;
      } else if (c === '"') aspas = false;
      else celula += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) {
      linha.push(celula);
      celula = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      linha.push(celula);
      celula = '';
      if (linha.some((x) => x !== '')) linhas.push(linha);
      linha = [];
    } else celula += c;
  }
  linha.push(celula);
  if (linha.some((x) => x !== '')) linhas.push(linha);
  return linhas;
}

const BOM = String.fromCharCode(0xfeff);
const out = (t) =>
  process.stdout.write(`${t}
`);
const err = (t) =>
  process.stderr.write(`${t}
`);
const celulaCsv = (v) => (/[";\n\r]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
const escrever = (colunas, linhas) =>
  `${BOM}${[colunas, ...linhas].map((l) => l.map(celulaCsv).join(';')).join('\r\n')}\r\n`;

/** The tags of a machine: its kind, "Servidor" when it is one, and why it needs a look. */
export function tagsDaMaquina({ tipo, so, nome, semGrupo }) {
  const tags = [TAG_GLPI];
  if (/^notebook$/i.test(tipo)) tags.push('Notebook');
  else if (tipo && !/^unknown$/i.test(tipo)) tags.push('Desktop');
  if (/server/i.test(so) || /^serv/i.test(nome)) tags.push('Servidor');
  if (semGrupo) tags.push(TAG_REVISAR);
  return tags;
}

/** Converts the rows of an export into the three spreadsheets and a report. Pure: no file access. */
export function converter(texto) {
  const [cab, ...linhas] = lerCsv(texto);
  const col = (nome) => cab.findIndex((c) => c.trim().toLowerCase() === nome.toLowerCase());
  const iNome = col('Nome');
  const iTipo = col('Tipo');
  const iSo = col('Sistema Operativo - Nome');
  const iGrupo = col('Grupo');
  if (iNome < 0) throw new Error('A coluna "Nome" não existe na exportação.');

  const maquinas = [];
  const avisos = [];
  const usados = new Set();
  const porNome = new Map();
  for (const l of linhas) {
    const nome = (l[iNome] ?? '').trim();
    if (!nome) continue;
    const grupo = iGrupo >= 0 ? (l[iGrupo] ?? '').trim() : '';
    const cliente = grupo ? CLIENTES[grupo.toUpperCase()] : CLIENTE_PADRAO;
    if (!cliente) {
      avisos.push(`"${nome}": o grupo "${grupo}" não tem cliente definido; ficou de fora.`);
      continue;
    }
    usados.add(cliente);
    porNome.set(
      `${cliente.codigo}|${nome.toLowerCase()}`,
      (porNome.get(`${cliente.codigo}|${nome.toLowerCase()}`) ?? 0) + 1,
    );
    const tags = tagsDaMaquina({
      tipo: iTipo >= 0 ? (l[iTipo] ?? '').trim() : '',
      so: iSo >= 0 ? (l[iSo] ?? '') : '',
      nome,
      semGrupo: !grupo,
    });
    maquinas.push({ cliente, nome, so: iSo >= 0 ? (l[iSo] ?? '').trim() : '', tags });
  }
  for (const [k, n] of porNome) {
    if (n > 1) {
      const [codigo, nome] = k.split('|');
      avisos.push(
        `Nome repetido em ${codigo}: "${nome}" aparece ${n} vezes (entram as ${n}; confira se é a mesma máquina).`,
      );
    }
  }
  const clientes = [...usados].sort((a, b) => a.codigo.localeCompare(b.codigo));
  return {
    clientes: escrever(
      ['codigo_cliente', 'razao_social', 'nome_fantasia', 'cnpj', 'endereco'],
      clientes.map((c) => [c.codigo, c.nome, c.nome, '', '']),
    ),
    unidades: escrever(
      ['codigo_cliente', 'nome', 'endereco', 'responsavel_local'],
      clientes.map((c) => [c.codigo, UNIDADE, '', '']),
    ),
    maquinas: escrever(
      [
        'codigo_cliente',
        'unidade',
        'setor',
        'nome',
        'patrimonio',
        'serial',
        'usuario_atual',
        'sistema_operacional',
        'ip_interno',
        'anydesk_id',
        'garantia_ate',
        'nota_fiscal',
        'tags',
      ],
      maquinas.map((m) => [
        m.cliente.codigo,
        UNIDADE,
        '',
        m.nome,
        '',
        '',
        '',
        m.so,
        '',
        '',
        '',
        '',
        m.tags.join(', '),
      ]),
    ),
    resumo: clientes.map((c) => ({
      ...c,
      maquinas: maquinas.filter((m) => m.cliente === c).length,
    })),
    total: maquinas.length,
    avisos,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [entrada, saida] = process.argv.slice(2);
  if (!entrada || !saida) {
    err('Uso: node scripts/glpi-para-importacao.mjs <exportacao.csv> <pasta de saida>');
    process.exit(2);
  }
  const raiz = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const rel = relative(raiz, resolve(saida));
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    err(
      'A pasta de saída está dentro do projeto. Use uma pasta fora dele (os dados são de clientes).',
    );
    process.exit(2);
  }
  const r = converter(readFileSync(entrada, 'utf8'));
  mkdirSync(saida, { recursive: true });
  writeFileSync(join(saida, '1-clientes.csv'), r.clientes);
  writeFileSync(join(saida, '2-unidades.csv'), r.unidades);
  writeFileSync(join(saida, '3-maquinas.csv'), r.maquinas);
  out(`${r.total} máquinas em ${r.resumo.length} clientes:`);
  for (const c of r.resumo)
    out(`  ${c.codigo.padEnd(12)} ${String(c.maquinas).padStart(3)}  (${c.nome})`);
  for (const a of r.avisos) out(`AVISO: ${a}`);
  out(`Arquivos gravados em ${saida}: 1-clientes.csv, 2-unidades.csv, 3-maquinas.csv`);
}
