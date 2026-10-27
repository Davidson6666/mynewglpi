// Stage 6 (docs/etapa-6.md "Relatórios"): the four reports, their numbers, what they never carry, who may open them, the CSV and the audit
// of every export. Secrets are PLANTED on purpose (an internal comment, an AnyDesk id, a ticket description, a remote session, another
// customer) and must appear in no report and no file.
import { type RelatorioGerado } from '@glpi/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, chamados, usuarios } from '../src/db/schema.js';
import { celulaCsv, relatorioParaCsv } from '../src/relatorios/csv.js';
import { relatorioParaPdf, textoParaPdf } from '../src/relatorios/pdf.js';
import {
  ORIGEM,
  criarAppTeste,
  get,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import {
  criarChamado,
  criarCliente,
  criarMaquina,
  criarUsuario,
  encerrarConexoes,
  limparBanco,
  owner,
} from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

const HORA = 3_600_000;
const agoraMenos = (ms: number) => new Date(Date.now() - ms);
const hoje = () => new Date().toISOString().slice(0, 10);
/** A period wide enough to hold "now" whatever the hour (Brasília is behind UTC). */
const PERIODO = () => {
  const d = new Date(Date.now() - 3 * HORA);
  const dia = d.toISOString().slice(0, 10);
  const ontem = new Date(d.getTime() - 86_400_000).toISOString().slice(0, 10);
  return { de: ontem, ate: dia };
};
const consulta = (p: { de: string; ate: string }, extra = '') => `?de=${p.de}&ate=${p.ate}${extra}`;

const SEGREDOS = [
  'SEGREDO-ANYDESK-987654321',
  'COMENTARIO-INTERNO-SECRETO',
  'DESCRICAO-SECRETA-DO-CHAMADO',
  'SEGREDO-DO-OUTRO-CLIENTE',
];

let gestor: Cookies;
beforeEach(async () => {
  await limparBanco();
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
});

async function tecnico(nome: string, carteira: string[] = []) {
  const u = await criarUsuario({ perfis: ['tecnico'], carteira });
  await owner.db.update(usuarios).set({ nome }).where(eq(usuarios.id, u.id));
  return u;
}

/** Tickets are born "aberto"; this walks the valid steps to the status a case needs. */
async function resolver(id: string, tecnicoId: string, resolvidoEm = new Date()) {
  await owner.db.update(chamados).set({ responsavelId: tecnicoId }).where(eq(chamados.id, id));
  for (const status of ['em_atendimento', 'resolvido'] as const) {
    await owner.db.update(chamados).set({ status }).where(eq(chamados.id, id));
  }
  await owner.db.update(chamados).set({ resolvidoEm }).where(eq(chamados.id, id));
}

/** One customer with tickets, planted secrets, and another customer whose data must never show. */
async function cenario() {
  const a = await criarCliente('Hospital A');
  const b = await criarCliente('Advocacia B');
  const maq = await criarMaquina(a, { nome: 'RECEPCAO-01', anydeskId: SEGREDOS[0] });
  const maq2 = await criarMaquina(a, { nome: 'CAIXA-02' });
  const t1 = await tecnico('Tecnico Um');
  const t2 = await tecnico('Tecnico Dois');
  const c1 = await criarChamado(a, {
    titulo: 'Impressora parada',
    descricao: SEGREDOS[2],
    maquinaId: maq.id,
    urgenciaDeclarada: 'critica',
    abertoEm: agoraMenos(5 * HORA),
    primeiroAtendimentoEm: agoraMenos(4 * HORA),
    prazoPrimeiroAtendimento: agoraMenos(3 * HORA),
    prazoResolucao: agoraMenos(-8 * HORA),
  });
  const c2 = await criarChamado(a, {
    titulo: 'Rede lenta',
    maquinaId: maq2.id,
    urgenciaDeclarada: 'alta',
    abertoEm: agoraMenos(4 * HORA),
    primeiroAtendimentoEm: agoraMenos(1 * HORA),
    prazoPrimeiroAtendimento: agoraMenos(3 * HORA),
    prazoResolucao: agoraMenos(-8 * HORA),
    reaberturas: 1,
  });
  const c3 = await criarChamado(a, {
    titulo: 'Troca de mouse',
    urgenciaDeclarada: 'baixa',
    prazoPrimeiroAtendimento: agoraMenos(-8 * HORA),
  });
  const c4 = await criarChamado(b, { titulo: SEGREDOS[3], urgenciaDeclarada: 'critica' });
  await resolver(c1.id, t1.id);
  await resolver(c2.id, t2.id);
  await owner.pool.query(
    `insert into chamado_comentarios (chamado_id, cliente_id, autor_id, texto, interno) values ($1, $2, $3, $4, true)`,
    [c1.id, a.id, t1.id, SEGREDOS[1]],
  );
  await owner.pool.query(
    `insert into chamado_eventos (chamado_id, cliente_id, tipo, autor_id, dados) values ($1, $2, 'reaberto', $3, '{"motivo": "voltou a falhar"}')`,
    [c2.id, a.id, t2.id],
  );
  return { a, b, t1, t2, c1, c2, c3, c4 };
}

async function relatorio(
  tipo: string,
  cookies: Cookies,
  extra = '',
  periodo = PERIODO(),
): Promise<RelatorioGerado> {
  const r = await get(t.app, `/api/relatorios/${tipo}${consulta(periodo, extra)}`, cookies);
  expect(r.statusCode, r.body.slice(0, 200)).toBe(200);
  return r.json<RelatorioGerado>();
}

const secao = (r: RelatorioGerado, titulo: string) => r.secoes.find((s) => s.titulo === titulo)!;

describe('o relatório mensal de um cliente', () => {
  it('traz o resumo e os chamados do período, com os números conhecidos', async () => {
    const x = await cenario();
    const r = await relatorio('mensal_cliente', gestor, `&clienteId=${x.a.id}`);
    expect(r).toMatchObject({ tipo: 'mensal_cliente', cliente: 'Hospital A' });
    const resumo = Object.fromEntries(
      secao(r, 'Resumo do mês').linhas.map((l) => [l.indicador, l.valor]),
    );
    expect(resumo['Chamados abertos no período']).toBe(3);
    expect(resumo['Chamados resolvidos no período']).toBe(2);
    expect(resumo['Máquinas com atendimento']).toBe(2);
    expect(resumo['Chamados que foram reabertos']).toBe(1);
    expect(resumo['Urgência declarada: Crítico']).toBe(1);
    expect(resumo['Urgência declarada: Alto']).toBe(1);
    expect(resumo['Urgência declarada: Baixo']).toBe(1);
    const lista = secao(r, 'Chamados do período').linhas;
    expect(lista.map((l) => l.titulo)).toEqual([
      'Impressora parada',
      'Rede lenta',
      'Troca de mouse',
    ]);
    expect(lista[0]).toMatchObject({
      urgencia: 'Crítico',
      maquina: 'RECEPCAO-01',
      status: 'Resolvido',
    });
    expect(lista[2]!.resolvidoEm).toBeNull();
  });

  it('nunca leva comentário interno, descrição, ID do AnyDesk, técnico nem dado de outro cliente (relatório e arquivo)', async () => {
    const x = await cenario();
    const p = PERIODO();
    const json = await get(
      t.app,
      `/api/relatorios/mensal_cliente${consulta(p, `&clienteId=${x.a.id}`)}`,
      gestor,
    );
    const csv = await t.app.inject({
      method: 'POST',
      url: '/api/relatorios/mensal_cliente/exportar',
      cookies: gestor,
      headers: { origin: ORIGEM },
      payload: { ...p, clienteId: x.a.id, recomendacoes: 'Trocar o roteador.' },
    });
    expect(csv.statusCode).toBe(200);
    for (const corpo of [json.body, csv.body]) {
      for (const segredo of SEGREDOS) expect(corpo).not.toContain(segredo);
      expect(corpo).not.toMatch(/Tecnico Um|Tecnico Dois|Advocacia B/);
    }
  });

  it('as recomendações escritas pela equipe entram no arquivo (e só nele), uma por linha', async () => {
    const x = await cenario();
    const p = PERIODO();
    const sem = await relatorio('mensal_cliente', gestor, `&clienteId=${x.a.id}`);
    expect(sem.secoes.map((s) => s.titulo)).toEqual(['Resumo do mês', 'Chamados do período']);
    const r = await t.app.inject({
      method: 'POST',
      url: '/api/relatorios/mensal_cliente/exportar',
      cookies: gestor,
      headers: { origin: ORIGEM },
      payload: { ...p, clienteId: x.a.id, recomendacoes: 'Trocar o roteador\nRever o backup' },
    });
    expect(r.body).toContain('Recomendações da equipe');
    expect(r.body).toContain('Trocar o roteador');
    expect(r.body).toContain('Rever o backup');
  });

  it('exige o cliente (400); um cliente que a pessoa não enxerga é "não encontrado" (404)', async () => {
    const x = await cenario();
    const p = PERIODO();
    expect(
      (await get(t.app, `/api/relatorios/mensal_cliente${consulta(p)}`, gestor)).statusCode,
    ).toBe(400);
    const comTela = await usuarioLogado(t.app, {
      perfis: ['tecnico'],
      carteira: [x.a.id],
      individuais: [{ permissao: 'ver_relatorios', concedida: true }],
    });
    const fora = await get(
      t.app,
      `/api/relatorios/mensal_cliente${consulta(p, `&clienteId=${x.b.id}`)}`,
      comTela.cookies,
    );
    expect(fora.statusCode).toBe(404);
    expect(fora.body).not.toMatch(/SEGREDO-DO-OUTRO-CLIENTE|Advocacia B/);
  });
});

describe('a produtividade por técnico', () => {
  it('o gestor vê todos: resolvidos, tempo médio e reabertos à parte (os reabertos não entram no tempo)', async () => {
    await cenario();
    const r = await relatorio('tecnicos', gestor);
    const linhas = secao(r, 'Técnicos').linhas;
    const um = linhas.find((l) => l.tecnico === 'Tecnico Um')!;
    const dois = linhas.find((l) => l.tecnico === 'Tecnico Dois')!;
    expect(um).toMatchObject({ resolvidos: 1, reabertos: 0, percentualReabertos: 0 });
    expect(dois).toMatchObject({ resolvidos: 1, reabertos: 1, percentualReabertos: 100 });
    // The only ticket of Tecnico Dois was reopened, so it is out of the average time.
    expect(dois.tempoMedioMin).toBeNull();
    expect(um.tempoMedioMin).not.toBeNull();
    expect(r.nota).toMatch(/não conta os chamados reabertos/);
  });

  it('um técnico vê SÓ os próprios números; o gestor continua vendo os dois', async () => {
    const x = await cenario();
    const eu = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [x.a.id] });
    await owner.db
      .update(usuarios)
      .set({ nome: 'Tecnico Um' })
      .where(eq(usuarios.id, eu.usuario.id));
    await owner.db
      .update(chamados)
      .set({ responsavelId: eu.usuario.id })
      .where(eq(chamados.id, x.c1.id));
    const r = await relatorio('tecnicos', eu.cookies);
    const linhas = secao(r, 'Os seus números').linhas;
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ tecnico: 'Tecnico Um', resolvidos: 1 });
    expect(JSON.stringify(r)).not.toContain('Tecnico Dois');
    expect(r.nota).toMatch(/Somente os seus números/);
    expect(secao(await relatorio('tecnicos', gestor), 'Técnicos').linhas).toHaveLength(2);
  });
});

describe('o cumprimento do SLA e as reaberturas', () => {
  it('conta cumpridos e estourados do primeiro atendimento e da resolução, por urgência e por cliente', async () => {
    await cenario();
    const r = await relatorio('sla', gestor);
    const urg = secao(r, 'Por urgência').linhas;
    // C1 critical: first attendance after 1 h but the deadline was 2 h after... it was attended (4 h ago) before its deadline (3 h ago)? No:
    // attended 4 h ago, deadline 3 h ago -> on time. C2 high: attended 1 h ago, deadline 3 h ago -> late.
    const critico = urg.find((l) => l.grupo === 'Crítico')!;
    const alto = urg.find((l) => l.grupo === 'Alto')!;
    expect(critico).toMatchObject({ paCumpridos: 1, paEstourados: 0, paPercentual: 100 });
    expect(alto).toMatchObject({ paCumpridos: 0, paEstourados: 1, paPercentual: 0 });
    const clientes = secao(r, 'Por cliente').linhas;
    expect(clientes.map((l) => l.grupo)).toEqual(['Advocacia B', 'Hospital A']);
    expect(clientes.find((l) => l.grupo === 'Hospital A')).toMatchObject({
      paCumpridos: 1,
      paEstourados: 1,
      paPercentual: 50,
      resCumpridos: 2,
      resEstourados: 0,
      resPercentual: 100,
    });
    // A ticket still inside its deadline is not counted at all (no percentage of nothing).
    expect(clientes.find((l) => l.grupo === 'Advocacia B')).toMatchObject({
      paCumpridos: 0,
      paEstourados: 0,
      paPercentual: null,
    });
  });

  it('lista os chamados reabertos no período, com o motivo, por cliente e por técnico', async () => {
    const x = await cenario();
    const r = await relatorio('reaberturas', gestor);
    expect(secao(r, 'Por cliente').linhas).toEqual([{ nome: 'Hospital A', total: 1 }]);
    expect(secao(r, 'Por técnico responsável').linhas).toEqual([
      { nome: 'Tecnico Dois', total: 1 },
    ]);
    const l = secao(r, 'Chamados reabertos').linhas[0]!;
    expect(l).toMatchObject({
      cliente: 'Hospital A',
      titulo: 'Rede lenta',
      forma: 'No mesmo chamado',
      motivo: 'voltou a falhar',
    });
    expect(l.numero).toBe(`${x.a.codigoCliente}-${x.c2.numero}`);
  });
});

describe('quem pode abrir', () => {
  it('o técnico não abre os relatórios gerais (403), o cliente não recebe nada (404) e sem login é 401', async () => {
    const x = await cenario();
    const p = PERIODO();
    const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [x.a.id] });
    for (const tipo of ['sla', 'reaberturas', 'mensal_cliente']) {
      const r = await get(
        t.app,
        `/api/relatorios/${tipo}${consulta(p, `&clienteId=${x.a.id}`)}`,
        tec.cookies,
      );
      expect(r.statusCode, tipo).toBe(403);
      expect(r.body).not.toMatch(/Impressora parada|Hospital A/);
      const e = await t.app.inject({
        method: 'POST',
        url: `/api/relatorios/${tipo}/exportar`,
        cookies: tec.cookies,
        headers: { origin: ORIGEM },
        payload: { ...p, clienteId: x.a.id },
      });
      expect(e.statusCode, `exportar ${tipo}`).toBe(403);
    }
    const cliente = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [x.a.id],
      unidades: [{ clienteId: x.a.id, unidadeId: x.a.unidadeId }],
    });
    expect(
      (await get(t.app, `/api/relatorios/sla${consulta(p)}`, cliente.cookies)).statusCode,
    ).toBe(404);
    expect((await get(t.app, `/api/relatorios/sla${consulta(p)}`)).statusCode).toBe(401);
  });

  it('recusa período inválido, invertido ou longo demais, e tipo desconhecido, em português', async () => {
    await cenario();
    for (const q of [
      '?de=2026-10-31&ate=2026-10-01',
      '?de=2026-02-30&ate=2026-03-01',
      '?de=2024-01-01&ate=2026-01-01',
      '?de=2026-10-01',
    ]) {
      const r = await get(t.app, `/api/relatorios/sla${q}`, gestor);
      expect(r.statusCode, q).toBe(400);
      expect(r.body, q).not.toMatch(/Too (small|big)|expected|Invalid/i);
    }
    expect(
      (await get(t.app, `/api/relatorios/inventado${consulta(PERIODO())}`, gestor)).statusCode,
    ).toBe(400);
  });
});

describe('a exportação em CSV e a auditoria', () => {
  it('entrega um arquivo CSV com os cabeçalhos certos e grava na auditoria o tipo, o período e o formato, sem valores', async () => {
    const x = await cenario();
    const p = PERIODO();
    const r = await t.app.inject({
      method: 'POST',
      url: '/api/relatorios/mensal_cliente/exportar',
      cookies: gestor,
      headers: { origin: ORIGEM },
      payload: { ...p, clienteId: x.a.id, recomendacoes: 'RECOMENDACAO-SECRETA-DA-EQUIPE' },
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(r.headers['content-disposition']).toBe(
      `attachment; filename="relatorio-mensal_cliente-${p.de}-a-${p.ate}.csv"`,
    );
    expect(r.body.startsWith('﻿Relatório de atendimento')).toBe(true);
    expect(r.body).toContain('Cliente: Hospital A');
    expect(r.body).toContain('Impressora parada');
    const registros = (await owner.db.select().from(auditoria)).filter(
      (a) => a.acao === 'relatorio_exportado',
    );
    expect(registros).toHaveLength(1);
    expect(registros[0]).toMatchObject({
      clienteId: x.a.id,
      detalhes: { relatorio: { tipo: 'mensal_cliente', de: p.de, ate: p.ate, formato: 'csv' } },
    });
    // The audit never holds a value of the report: no title, no name, no recommendation, no number.
    expect(JSON.stringify(registros[0])).not.toMatch(
      /Impressora|Hospital|RECOMENDACAO|Tecnico|Rede lenta/,
    );
  });

  it('o técnico exporta os próprios números (e fica na auditoria); ver o relatório na tela não grava nada', async () => {
    const x = await cenario();
    const p = PERIODO();
    const eu = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [x.a.id] });
    await relatorio('tecnicos', gestor);
    expect(
      (await owner.db.select().from(auditoria)).filter((a) => a.acao === 'relatorio_exportado'),
    ).toHaveLength(0);
    const r = await t.app.inject({
      method: 'POST',
      url: '/api/relatorios/tecnicos/exportar',
      cookies: eu.cookies,
      headers: { origin: ORIGEM },
      payload: p,
    });
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toMatch(/Tecnico Um|Tecnico Dois/);
    expect(
      (await owner.db.select().from(auditoria)).filter((a) => a.acao === 'relatorio_exportado'),
    ).toHaveLength(1);
  });
});

describe('o texto do CSV', () => {
  it('protege contra fórmula de planilha: o que começa com = + - @ ganha um apóstrofo; número é número', () => {
    expect(celulaCsv('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(celulaCsv('+55 11 9999')).toBe("'+55 11 9999");
    expect(celulaCsv('-2+3')).toBe("'-2+3");
    expect(celulaCsv('@SOMA(A1)')).toBe("'@SOMA(A1)");
    expect(celulaCsv(-5)).toBe('-5');
    expect(celulaCsv(12.5)).toBe('12.5');
    expect(celulaCsv(null)).toBe('');
    expect(celulaCsv('Maria')).toBe('Maria');
  });
  it('usa ponto e vírgula, aspas e quebras de linha como as planilhas do Brasil esperam', () => {
    expect(celulaCsv('a;b')).toBe('"a;b"');
    expect(celulaCsv('uma "citação"')).toBe('"uma ""citação"""');
    expect(celulaCsv('linha 1\nlinha 2')).toBe('"linha 1\nlinha 2"');
    const csv = relatorioParaCsv({
      tipo: 'sla',
      titulo: 'Teste',
      periodo: { de: '2026-10-01', ate: '2026-10-31' },
      cliente: null,
      geradoEm: new Date().toISOString(),
      nota: null,
      secoes: [
        {
          titulo: 'S1',
          colunas: [
            { chave: 'a', rotulo: 'A' },
            { chave: 'b', rotulo: 'B' },
          ],
          linhas: [{ a: 'x;y', b: 3 }],
        },
      ],
    });
    expect(csv).toBe('﻿Teste\r\nPeríodo: 2026-10-01 a 2026-10-31\r\n\r\nS1\r\nA;B\r\n"x;y";3\r\n');
  });
  it('um título de chamado escrito como fórmula sai neutralizado no arquivo', async () => {
    const a = await criarCliente('Hospital A');
    await criarChamado(a, { titulo: '=CMD|calc!A1' });
    const p = PERIODO();
    const r = await t.app.inject({
      method: 'POST',
      url: '/api/relatorios/mensal_cliente/exportar',
      cookies: gestor,
      headers: { origin: ORIGEM },
      payload: { ...p, clienteId: a.id },
    });
    expect(r.body).toContain("'=CMD|calc!A1");
    expect(r.body).not.toMatch(/(^|;|\n)=CMD/);
  });
  void hoje;
});

/** The text of an uncompressed PDF: each `[<hex> n <hex>] TJ` of the built-in font, joined and read as Latin-1 (WinAnsi). */
function textosDoPdf(pdf: Buffer): string[] {
  return [...pdf.toString('latin1').matchAll(/^\[(.*)\] TJ$/gm)].map((m) =>
    [...m[1]!.matchAll(/<([0-9a-f]*)>/g)]
      .map((h) => Buffer.from(h[1]!, 'hex').toString('latin1'))
      .join(''),
  );
}

const RELATORIO_PDF = {
  tipo: 'sla' as const,
  titulo: 'Relatório de atendimento',
  periodo: { de: '2026-10-01', ate: '2026-10-31' },
  cliente: 'Hospital A',
  geradoEm: '2026-10-31T12:00:00.000Z',
  nota: null,
  secoes: [
    {
      titulo: 'Resumo',
      colunas: [
        { chave: 'a', rotulo: 'Indicador' },
        { chave: 'b', rotulo: 'Valor' },
      ],
      linhas: [
        { a: 'Chamados atendidos', b: 3 },
        { a: 'Ação concluída 😀', b: null },
      ],
    },
  ],
};

describe('o PDF do relatório', () => {
  it('é um PDF de verdade, com título, período, cliente, cabeçalhos e linhas (acentos intactos; o que a fonte não desenha vira "?")', async () => {
    const pdf = await relatorioParaPdf(RELATORIO_PDF, { comprimir: false });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.subarray(-8).toString()).toContain('%%EOF');
    const textos = textosDoPdf(pdf);
    for (const esperado of [
      'Relatório de atendimento',
      'Período: 2026-10-01 a 2026-10-31',
      'Cliente: Hospital A',
      'Resumo',
      'Indicador',
      'Valor',
      'Chamados atendidos',
      '3',
      'Ação concluída ?',
    ]) {
      expect(textos, esperado).toContain(esperado);
    }
  });

  it('não leva link, script, anexo nem ação automática', async () => {
    const pdf = (await relatorioParaPdf(RELATORIO_PDF, { comprimir: false })).toString('latin1');
    expect(pdf).not.toMatch(/\/(JavaScript|JS|URI|Launch|OpenAction|AA|EmbeddedFile|Annots)\b/);
  });

  it('um título que parece fórmula, marcação ou controle sai como texto comum', async () => {
    const pdf = await relatorioParaPdf(
      { ...RELATORIO_PDF, titulo: '=CMD|calc!A1 <script>x</script>\u0000\u0007' },
      { comprimir: false },
    );
    expect(textosDoPdf(pdf)).toContain('=CMD|calc!A1 <script>x</script>');
    expect(textoParaPdf('a\u0000b\u0085c\r\nd')).toBe('abc\nd');
    expect(textoParaPdf('— “ok” € ф')).toBe('— “ok” € ?');
    expect(textoParaPdf(null)).toBe('');
    expect(textoParaPdf(12.5)).toBe('12.5');
  });

  it('uma tabela longa passa para as páginas seguintes sem perder linhas', async () => {
    const linhas = Array.from({ length: 120 }, (_, i) => ({ a: `Linha ${i + 1}`, b: i }));
    const pdf = await relatorioParaPdf(
      { ...RELATORIO_PDF, secoes: [{ ...RELATORIO_PDF.secoes[0]!, linhas }] },
      { comprimir: false },
    );
    const textos = textosDoPdf(pdf);
    expect(textos).toContain('Linha 1');
    expect(textos).toContain('Linha 120');
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)!.length).toBeGreaterThan(1);
  });

  it('a rota entrega application/pdf com o nome certo e grava na auditoria o formato pdf, sem valores', async () => {
    const x = await cenario();
    const p = PERIODO();
    const r = await t.app.inject({
      method: 'POST',
      url: '/api/relatorios/mensal_cliente/exportar',
      cookies: gestor,
      headers: { origin: ORIGEM },
      payload: { ...p, clienteId: x.a.id, formato: 'pdf', recomendacoes: 'RECOMENDACAO-SECRETA' },
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.headers['content-disposition']).toBe(
      `attachment; filename="relatorio-mensal_cliente-${p.de}-a-${p.ate}.pdf"`,
    );
    expect(r.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    const registros = (await owner.db.select().from(auditoria)).filter(
      (a) => a.acao === 'relatorio_exportado',
    );
    expect(registros).toHaveLength(1);
    expect(registros[0]).toMatchObject({
      clienteId: x.a.id,
      detalhes: { relatorio: { tipo: 'mensal_cliente', de: p.de, ate: p.ate, formato: 'pdf' } },
    });
    expect(JSON.stringify(registros[0])).not.toMatch(/Impressora|Hospital|RECOMENDACAO|Tecnico/);
  });

  it('a mesma regra de acesso do CSV vale para o PDF: o técnico não exporta os relatórios gerais e nada é auditado como entregue', async () => {
    const x = await cenario();
    const tec = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [x.a.id] });
    const r = await t.app.inject({
      method: 'POST',
      url: '/api/relatorios/mensal_cliente/exportar',
      cookies: tec.cookies,
      headers: { origin: ORIGEM },
      payload: { ...PERIODO(), clienteId: x.a.id, formato: 'pdf' },
    });
    expect(r.statusCode).toBe(403);
    expect(r.rawPayload.subarray(0, 5).toString()).not.toBe('%PDF-');
    expect(
      (await owner.db.select().from(auditoria)).filter((a) => a.acao === 'relatorio_exportado'),
    ).toHaveLength(0);
  });

  it('um formato desconhecido é recusado em português', async () => {
    const x = await cenario();
    const r = await t.app.inject({
      method: 'POST',
      url: '/api/relatorios/mensal_cliente/exportar',
      cookies: gestor,
      headers: { origin: ORIGEM },
      payload: { ...PERIODO(), clienteId: x.a.id, formato: 'docx' },
    });
    expect(r.statusCode).toBe(400);
    expect(r.body).not.toMatch(/Invalid|expected/i);
  });
});
