// The inventory report with the diagnostic (David, 2026-11-06: "se eu pedir pra gerar uma tabela do inventário ele já vem com as
// sugestões de upgrade?" -> "todos"): next to the current configuration of each machine, the score, the band and ALL the suggestions
// (purchases and services marked, settings unmarked). The same numbers as the list, the record and the quote.
import { notaDaMaquina, type Inventario, type RelatorioGerado } from '@glpi/shared';
import { relatorioParaPdf } from '../src/relatorios/pdf.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgenteFalso, gerarCodigo, inventarioExemplo } from './helpers/agente-falso.js';
import {
  ORIGEM,
  criarAppTeste,
  get,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco } from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({
    config: { LIMITE_PUBLICO_POR_MIN: 5000, LIMITE_AGENTE_POR_MIN: 5000 },
  });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

const GB = 1024 ** 3;
let cliente: Awaited<ReturnType<typeof criarCliente>>;
let gestor: Cookies;
let tecnico: Cookies;

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [cliente.id] })).cookies;
});

/** A machine with an agent that sent this inventory. */
async function comInventario(nome: string, dados: Inventario) {
  const m = await criarMaquina(cliente, { nome });
  const a = new AgenteFalso(t.app, `${'c'.repeat(63)}${nome.length % 10}`.slice(0, 64));
  await a.registrarOuFalhar(await gerarCodigo(t.app, tecnico, m.id));
  const r = await a.inventario(dados);
  expect(r.statusCode, r.body).toBeLessThan(300);
  return m;
}

const boa = (): Inventario => {
  const inv = inventarioExemplo();
  inv.sistema = {
    ...inv.sistema,
    nome: 'Microsoft Windows 11 Pro',
    antivirus: { estado: 'protegido', produtos: ['Microsoft Defender'] },
  };
  inv.hardware = {
    ...inv.hardware,
    processador: { modelo: 'Intel Core i5-12400', nucleos: 6 },
    memoriaTotalBytes: 16 * GB,
    discos: [
      { nome: 'C:', tipo: 'ssd', tamanhoBytes: 500 * GB, livreBytes: 300 * GB, numeroSerie: null },
    ],
    bios: { fabricante: 'Dell', versao: '1', data: `06/15/${new Date().getFullYear() - 1}` },
  };
  return inv;
};

const fraca = (): Inventario => {
  const inv = boa();
  inv.sistema = { ...inv.sistema, nome: 'Microsoft Windows 10 Pro', versao: '22H2' };
  inv.hardware = {
    ...inv.hardware,
    processador: { modelo: 'Intel Core i3-4160', nucleos: 2 },
    memoriaTotalBytes: 4 * GB,
    discos: [
      { nome: 'C:', tipo: 'hdd', tamanhoBytes: 500 * GB, livreBytes: 30 * GB, numeroSerie: null },
    ],
  };
  inv.saude = {
    windows: {
      ultimaAtualizacao: new Date().toISOString().slice(0, 10),
      reinicioPendente: false,
      ativado: true,
      firewallLigado: false,
      bitlocker: 'ligado',
    },
  };
  return inv;
};

const relatorio = async () =>
  (
    await get(
      t.app,
      `/api/relatorios/inventario?de=2026-10-01&ate=2026-10-31&clienteId=${cliente.id}`,
      gestor,
    )
  ).json<RelatorioGerado>();
const secao = (r: RelatorioGerado, titulo: string) => r.secoes.find((s) => s.titulo === titulo)!;
const linhaDe = (r: RelatorioGerado, nome: string) =>
  secao(r, 'Máquinas').linhas.find((l) => l.nome === nome)!;
const exportarCsv = async () =>
  (
    await t.app.inject({
      method: 'POST',
      url: '/api/relatorios/inventario/exportar',
      cookies: gestor,
      headers: { origin: ORIGEM },
      payload: { de: '2026-10-01', ate: '2026-10-31', formato: 'csv', clienteId: cliente.id },
    })
  ).body;

describe('as colunas do diagnóstico', () => {
  it('na planilha, Nota, Faixa e Sugestões de upgrade vêm depois da configuração; na tela e no PDF, numa seção própria', async () => {
    await comInventario('PC-BOA', boa());
    const r = await relatorio();
    const colunas = secao(r, 'Máquinas').colunas;
    expect(colunas.slice(-3).map((c) => c.rotulo)).toEqual([
      'Nota (0 a 100)',
      'Faixa',
      'Sugestões de upgrade',
    ]);
    for (const c of colunas.slice(-3)) expect(c.destino, c.rotulo).toBe('csv');
    const diag = secao(r, 'Diagnóstico por máquina');
    expect(diag.colunas.map((c) => c.rotulo)).toEqual([
      'Hostname',
      'Nota (0 a 100)',
      'Faixa',
      'Sugestões de upgrade',
    ]);
    for (const c of diag.colunas) expect(c.destino, c.rotulo).toBe('leitura');
  });

  it('o diagnóstico por máquina lista só quem tem dados, do pior para o melhor', async () => {
    await comInventario('PC-BOA', boa());
    await comInventario('PC-FRACA', fraca());
    await criarMaquina(cliente, { nome: 'PC-SEM-AGENTE' });
    const diag = secao(await relatorio(), 'Diagnóstico por máquina').linhas;
    expect(diag.map((l) => l.nome)).toEqual(['PC-FRACA', 'PC-BOA']);
    expect(Number(diag[0]?.nota)).toBeLessThan(Number(diag[1]?.nota));
    expect(String(diag[0]?.sugestoes)).toContain('Trocar o HD por um SSD.');
  });

  it('o PDF tem a seção do diagnóstico, com as sugestões', async () => {
    await comInventario('PC-FRACA', fraca());
    const pdf = (await relatorioParaPdf(await relatorio(), { comprimir: false })).toString(
      'latin1',
    );
    const texto = [...pdf.matchAll(/^\[(.*)\] TJ$/gm)]
      .map((m) =>
        [...m[1]!.matchAll(/<([0-9a-f]*)>/g)]
          .map((h) => Buffer.from(h[1]!, 'hex').toString('latin1'))
          .join(''),
      )
      .join(' ');
    for (const palavra of [
      'Diagnóstico por máquina',
      'Sugestões de upgrade',
      'Precisa de',
      'SSD',
    ]) {
      expect(texto, palavra).toContain(palavra);
    }
  });
});

describe('o que cada máquina traz', () => {
  it('a máquina fraca traz a nota, a faixa e TODAS as sugestões, com as de compra marcadas', async () => {
    await comInventario('PC-FRACA', fraca());
    const l = linhaDe(await relatorio(), 'PC-FRACA');
    const esperada = notaDaMaquina(fraca())!;
    expect(l.nota).toBe(esperada.nota);
    expect(l.faixa).toBe('Precisa de cuidado');
    const texto = String(l.sugestoes);
    // Every reason of the score is in the cell, from the heaviest to the lightest.
    for (const m of esperada.motivos) {
      expect(texto, m.codigo).toContain(m.sugestao);
      expect(texto, m.codigo).toContain(m.texto);
    }
    expect(texto.startsWith('1) ')).toBe(true);
    // A purchase or a paid service is marked; a setting to change is not.
    expect(texto).toMatch(/Trocar o HD por um SSD\. \[compra\/serviço\]/);
    expect(texto).toMatch(/Ligar o firewall do Windows\. Motivo:/);
    expect(texto).not.toMatch(/Ligar o firewall do Windows\. \[compra/);
  });

  it('a máquina boa tem nota 100, faixa Bom e diz que não há o que melhorar', async () => {
    await comInventario('PC-BOA', boa());
    const l = linhaDe(await relatorio(), 'PC-BOA');
    expect(l).toMatchObject({ nota: 100, faixa: 'Bom', sugestoes: 'Nada a melhorar.' });
  });

  it('a máquina sem agente fica sem nota e sem sugestão (não inventa)', async () => {
    await criarMaquina(cliente, { nome: 'PC-SEM-AGENTE' });
    const l = linhaDe(await relatorio(), 'PC-SEM-AGENTE');
    expect(l.nota).toBeNull();
    expect(l.faixa).toBeNull();
    expect(l.sugestoes).toBeNull();
  });

  it('a nota do relatório é a mesma da ficha e da lista de máquinas', async () => {
    const m = await comInventario('PC-FRACA', fraca());
    const rel = linhaDe(await relatorio(), 'PC-FRACA');
    const ficha = (await get(t.app, `/api/maquinas/${m.id}/nota`, gestor)).json<{
      nota: { nota: number; faixa: string };
    }>();
    const lista = (await get(t.app, `/api/maquinas?clienteId=${cliente.id}`, gestor)).json<
      Array<{ id: string; nota?: number }>
    >();
    expect(rel.nota).toBe(ficha.nota.nota);
    expect(lista.find((x) => x.id === m.id)?.nota).toBe(ficha.nota.nota);
  });

  it('o resumo conta as máquinas por faixa e dá a nota média das que têm dados', async () => {
    await comInventario('PC-BOA', boa());
    await comInventario('PC-FRACA', fraca());
    await criarMaquina(cliente, { nome: 'PC-SEM-AGENTE' });
    const resumo = secao(await relatorio(), 'Resumo').linhas;
    const valor = (indicador: string) => resumo.find((l) => l.indicador === indicador)?.valor;
    const notaFraca = notaDaMaquina(fraca())!.nota;
    expect(valor('Nota média (máquinas com dados do agente)')).toBe(
      Math.round((100 + notaFraca) / 2),
    );
    expect(valor('Máquinas que precisam de cuidado (nota abaixo de 50)')).toBe(1);
    expect(valor('Máquinas em atenção (nota de 50 a 79)')).toBe(0);
  });
});

describe('a planilha e a segurança', () => {
  it('o CSV termina com as três colunas, a nota é um número e a célula das sugestões vem logo depois', async () => {
    await comInventario('PC-FRACA', fraca());
    const csv = await exportarCsv();
    const cabecalho = csv.split('\r\n').find((l) => l.startsWith('ID / Patrimônio;'))!;
    expect(cabecalho.endsWith(';Nota (0 a 100);Faixa;Sugestões de upgrade')).toBe(true);
    // The reading section is not in the spreadsheet: no second table, no repeated title.
    expect(csv).not.toContain('Diagnóstico por máquina');
    expect(csv.split('\r\n').filter((l) => l.startsWith('ID / Patrimônio;'))).toHaveLength(1);
    const linha = csv.split('\r\n').find((l) => l.includes('PC-FRACA'))!;
    // The cell has no ";" in it (the separator), so it needs no quotes; with one it would be quoted by the writer.
    expect(linha).toMatch(/;Precisa de cuidado;"?1\) /);
    expect(linha).toContain(`;${notaDaMaquina(fraca())!.nota};Precisa de cuidado;`);
  });

  it('o relatório continua só para quem tem ver_relatorios: o técnico leva 403 e o cliente do portal também', async () => {
    await comInventario('PC-FRACA', fraca());
    const r = await get(
      t.app,
      `/api/relatorios/inventario?de=2026-10-01&ate=2026-10-31&clienteId=${cliente.id}`,
      tecnico,
    );
    expect(r.statusCode).toBe(403);
    const portal = (
      await usuarioLogado(t.app, { perfis: ['cliente'], tipo: 'cliente', clientes: [cliente.id] })
    ).cookies;
    const p = await get(
      t.app,
      `/api/relatorios/inventario?de=2026-10-01&ate=2026-10-31&clienteId=${cliente.id}`,
      portal,
    );
    expect(p.statusCode).toBeGreaterThanOrEqual(400);
    expect(p.body).not.toContain('Trocar o HD');
  });

  it('o relatório nunca leva IP novo nem ID do AnyDesk por causa das sugestões (só o texto delas)', async () => {
    await comInventario('PC-FRACA', fraca());
    const l = linhaDe(await relatorio(), 'PC-FRACA');
    const sugestoes = String(l.sugestoes);
    for (const interno of ['123456789', 'AA:BB:CC', 'SN-EXEMPLO'])
      expect(sugestoes).not.toContain(interno);
  });
});
