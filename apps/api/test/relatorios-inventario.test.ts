// Machine inventory report (stage 6): one row per machine with the technical data the agent collected, for one customer, on the screen,
// in CSV and in PDF. It never carries the AnyDesk ID, the programs, the services or the MAC; it covers only the customers the person may
// see; every file goes to the audit.
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, maquinaTags, maquinas, tags } from '../src/db/schema.js';
import {
  antivirusEmTexto,
  discosEmTexto,
  memoriaEmTexto,
  tamanhoDaMemoria,
  tamanhoDoDisco,
} from '../src/relatorios/inventario.js';
import { relatorioParaPdf } from '../src/relatorios/pdf.js';
import { AgenteFalso, gerarCodigo, inventarioExemplo } from './helpers/agente-falso.js';
import {
  ORIGEM,
  criarAppTeste,
  get,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import {
  criarCliente,
  criarMaquina,
  criarSetor,
  encerrarConexoes,
  limparBanco,
  owner,
} from './helpers/db.js';
import type { RelatorioGerado } from '@glpi/shared';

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

const SEGREDOS = [
  '987654321', // AnyDesk ID collected by the agent
  'SOFTWARE-SECRETO-XYZ',
  'SERVICO-SECRETO-XYZ',
  'AA:BB:CC:DD:EE:01', // MAC
  'DISCO-SN-001', // serial of the disk
];

let a: Awaited<ReturnType<typeof criarCliente>>;
let b: Awaited<ReturnType<typeof criarCliente>>;
let gestor: Cookies;
let tecnico: Cookies;
beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
});

/** A machine of customer A with an agent that sent a full inventory (with things that must never reach the report). */
async function maquinaComAgente(nome: string, extra: Partial<typeof maquinas.$inferInsert> = {}) {
  const m = await criarMaquina(a, { nome, ...extra });
  const agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnico, m.id));
  const inv = inventarioExemplo();
  inv.hardware.threads = 12;
  inv.hardware.memoriaModulos = [
    {
      capacidadeBytes: 8_589_934_592,
      tipo: 'DDR4',
      velocidadeMhz: 3200,
      fabricante: null,
      partNumber: null,
    },
    {
      capacidadeBytes: 8_589_934_592,
      tipo: 'DDR4',
      velocidadeMhz: 3200,
      fabricante: null,
      partNumber: null,
    },
  ];
  inv.hardware.gpus = [
    { modelo: 'NVIDIA GeForce RTX 3050', memoriaBytes: 6_442_450_944, driver: '32.0.16.2101' },
  ];
  inv.sistema.antivirus = { estado: 'protegido', produtos: ['Microsoft Defender'] };
  inv.software = [{ nome: 'SOFTWARE-SECRETO-XYZ', versao: '1.0', editor: null }];
  inv.servicos = [{ nome: 'SERVICO-SECRETO-XYZ', estado: 'rodando' }];
  inv.anydesk = { id: '987654321' };
  expect((await agente.inventario(inv)).statusCode).toBe(200);
  return m;
}

const consulta = (cookies: Cookies, extra = '') =>
  get(t.app, `/api/relatorios/inventario?de=2026-10-01&ate=2026-10-31${extra}`, cookies);
const relatorio = async (cookies: Cookies, extra = '') =>
  (await consulta(cookies, extra)).json<RelatorioGerado>();
const secao = (r: RelatorioGerado, titulo: string) => r.secoes.find((s) => s.titulo === titulo)!;
const exportar = (cookies: Cookies, formato: 'csv' | 'pdf', corpo: object = {}) =>
  t.app.inject({
    method: 'POST',
    url: '/api/relatorios/inventario/exportar',
    cookies,
    headers: { origin: ORIGEM },
    payload: { de: '2026-10-01', ate: '2026-10-31', formato, ...corpo },
  });

describe('o que o inventário mostra', () => {
  it('traz o hardware do agente ao lado do cadastro, e só o cadastro para a máquina sem agente', async () => {
    await maquinaComAgente('PC-FINANCEIRO');
    await criarMaquina(a, { nome: 'PC-SEM-AGENTE', sistemaOperacional: 'Windows 10 Pro' });
    const r = await relatorio(gestor, `&clienteId=${a.id}`);
    expect(r).toMatchObject({
      tipo: 'inventario',
      titulo: 'Inventário de máquinas',
      cliente: 'Hospital A',
    });
    const resumo = Object.fromEntries(secao(r, 'Resumo').linhas.map((l) => [l.indicador, l.valor]));
    expect(resumo).toMatchObject({
      'Máquinas ativas': 2,
      'Com dados técnicos do agente': 1,
      'Só com o cadastro (sem dados do agente)': 1,
    });
    const [com, sem] = secao(r, 'Máquinas').linhas;
    expect(com).toMatchObject({
      nome: 'PC-FINANCEIRO',
      sistema: 'Windows 11 Pro (23H2)',
      modelo: 'Dell Inc. OptiPlex 7090',
      processador: 'Intel Core i5-11500 (6 núcleos, 12 threads)',
      memoria: '16 GB (2 × 8 GB DDR4)',
      discos: 'C: SSD 512 GB (livre 200 GB)',
      video: 'NVIDIA GeForce RTX 3050 (6 GB)',
      antivirus: 'Microsoft Defender (protegido)',
      ip: '192.168.1.25',
    });
    expect(sem).toMatchObject({
      nome: 'PC-SEM-AGENTE',
      sistema: 'Windows 10 Pro',
      processador: null,
      memoria: null,
      discos: null,
      video: null,
      agente: 'Sem agente',
    });
    expect(String(com!.agente)).toMatch(/^(Online|Offline)/);
  });

  it('nunca leva o ID do AnyDesk, os programas, os serviços, o MAC nem o serial do disco (tela, CSV e PDF)', async () => {
    await maquinaComAgente('PC-FINANCEIRO', { anydeskId: '555000111' });
    const tela = await consulta(gestor, `&clienteId=${a.id}`);
    const csv = await exportar(gestor, 'csv', { clienteId: a.id });
    const pdfBruto = await relatorioParaPdf(tela.json<RelatorioGerado>(), { comprimir: false });
    for (const [onde, corpo] of [
      ['tela', tela.body],
      ['csv', csv.body],
      ['pdf', pdfBruto.toString('latin1')],
    ] as const) {
      for (const segredo of [...SEGREDOS, '555000111'])
        expect(corpo, `${onde}: ${segredo}`).not.toContain(segredo);
    }
  });

  it('só as máquinas ativas e já aprovadas do cliente escolhido', async () => {
    await criarMaquina(a, { nome: 'ATIVA' });
    await criarMaquina(a, { nome: 'DESATIVADA', ativo: false });
    await criarMaquina(a, { nome: 'AGUARDANDO', pendenteAprovacao: true });
    await criarMaquina(b, { nome: 'DE-OUTRO-CLIENTE' });
    const r = await relatorio(gestor, `&clienteId=${a.id}`);
    expect(secao(r, 'Máquinas').linhas.map((l) => l.nome)).toEqual(['ATIVA']);
  });

  it('filtra por unidade e por etiqueta', async () => {
    const setor = await criarSetor(a, 'Recepção');
    const m1 = await criarMaquina(a, { nome: 'RECEP-01', setorId: setor.id });
    await criarMaquina(a, { nome: 'OUTRA' });
    const [tag] = await owner.db
      .insert(tags)
      .values({ clienteId: a.id, nome: 'Servidor' })
      .returning();
    await owner.db
      .insert(maquinaTags)
      .values({ maquinaId: m1.id, tagId: tag!.id, clienteId: a.id });
    const porEtiqueta = await relatorio(gestor, `&clienteId=${a.id}&etiqueta=servidor`);
    expect(secao(porEtiqueta, 'Máquinas').linhas.map((l) => l.nome)).toEqual(['RECEP-01']);
    expect(secao(porEtiqueta, 'Máquinas').linhas[0]!.local).toBe('Hospital A - Matriz / Recepção');
    const porUnidade = await relatorio(gestor, `&clienteId=${a.id}&unidadeId=${a.unidadeId}`);
    expect(secao(porUnidade, 'Máquinas').linhas).toHaveLength(2);
    // A unit of another customer shows nothing of either customer.
    const deOutro = await relatorio(gestor, `&clienteId=${a.id}&unidadeId=${b.unidadeId}`);
    expect(secao(deOutro, 'Máquinas').linhas).toHaveLength(0);
  });

  it('exige o cliente e fala em português', async () => {
    const r = await consulta(gestor);
    expect(r.statusCode).toBe(400);
    expect(r.json().mensagem).toBe('Escolha o cliente do inventário.');
  });
});

describe('quem pode e o que fica registrado', () => {
  it('o técnico (sem relatórios gerais) recebe 403, o cliente do portal não recebe nada e sem login é 401', async () => {
    await criarMaquina(a, { nome: 'PC-A' });
    for (const extra of ['', `&clienteId=${a.id}`]) {
      const r = await consulta(tecnico, extra);
      expect(r.statusCode).toBe(403);
      expect(r.body).not.toContain('PC-A');
    }
    expect((await exportar(tecnico, 'pdf', { clienteId: a.id })).statusCode).toBe(403);
    const cliente = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    const c = await consulta(cliente.cookies, `&clienteId=${a.id}`);
    expect([403, 404]).toContain(c.statusCode);
    expect(c.body).not.toContain('PC-A');
    expect(
      (await get(t.app, '/api/relatorios/inventario?de=2026-10-01&ate=2026-10-31')).statusCode,
    ).toBe(401);
  });

  it('um cliente que não existe dá "não encontrado", sem dado nenhum', async () => {
    const r = await consulta(gestor, '&clienteId=00000000-0000-4000-8000-000000000000');
    expect(r.statusCode).toBe(404);
  });

  it('exportar em CSV e em PDF entrega o arquivo e grava na auditoria o tipo, o período e o formato, sem valores', async () => {
    await maquinaComAgente('PC-FINANCEIRO');
    const csv = await exportar(gestor, 'csv', { clienteId: a.id });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-disposition']).toBe(
      'attachment; filename="relatorio-inventario-2026-10-01-a-2026-10-31.csv"',
    );
    expect(csv.body).toContain('Posição em: ');
    expect(csv.body).toContain('Intel Core i5-11500 (6 núcleos, 12 threads)');
    const pdf = await exportar(gestor, 'pdf', { clienteId: a.id });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    const registros = (await owner.db.select().from(auditoria)).filter(
      (x) => x.acao === 'relatorio_exportado',
    );
    expect(registros.map((x) => x.detalhes)).toEqual([
      { relatorio: { tipo: 'inventario', de: '2026-10-01', ate: '2026-10-31', formato: 'csv' } },
      { relatorio: { tipo: 'inventario', de: '2026-10-01', ate: '2026-10-31', formato: 'pdf' } },
    ]);
    expect(registros.every((x) => x.clienteId === a.id)).toBe(true);
    expect(JSON.stringify(registros)).not.toMatch(/PC-FINANCEIRO|Intel|Hospital/);
    // Looking at it on the screen records nothing, like the other reports.
    await consulta(gestor, `&clienteId=${a.id}`);
    expect(
      (await owner.db.select().from(auditoria)).filter((x) => x.acao === 'relatorio_exportado'),
    ).toHaveLength(2);
    void and;
    void eq;
  });
});

describe('o PDF do inventário', () => {
  it('traz o hardware de cada máquina e repete o cabeçalho quando a tabela passa de página', async () => {
    const linhas = Array.from({ length: 60 }, (_, i) => ({
      nome: `PC-${String(i + 1).padStart(2, '0')}`,
      processador: 'Intel Core i5-10400T (6 núcleos, 12 threads)',
      discos: 'C: SSD 512 GB (livre 200 GB)',
    }));
    const r: RelatorioGerado = {
      tipo: 'inventario',
      titulo: 'Inventário de máquinas',
      periodo: { de: '2026-10-27', ate: '2026-10-27' },
      cliente: 'Hospital A',
      geradoEm: '2026-10-27T12:00:00.000Z',
      nota: null,
      secoes: [
        {
          titulo: 'Máquinas',
          colunas: [
            { chave: 'nome', rotulo: 'Máquina', peso: 1.7 },
            { chave: 'processador', rotulo: 'Processador', peso: 1.8 },
            { chave: 'discos', rotulo: 'Discos', peso: 1.9 },
            ...['a', 'b', 'c', 'd', 'e', 'f'].map((k) => ({ chave: k, rotulo: `Col ${k}` })),
          ],
          linhas,
        },
      ],
    };
    const pdf = (await relatorioParaPdf(r, { comprimir: false })).toString('latin1');
    const textos = [...pdf.matchAll(/^\[(.*)\] TJ$/gm)].map((m) =>
      [...m[1]!.matchAll(/<([0-9a-f]*)>/g)]
        .map((h) => Buffer.from(h[1]!, 'hex').toString('latin1'))
        .join(''),
    );
    expect(textos).toContain('PC-01');
    expect(textos).toContain('PC-60');
    expect(textos).toContain('Posição em: 2026-10-27');
    const paginas = pdf.match(/\/Type \/Page\b/g)!.length;
    expect(paginas).toBeGreaterThan(1);
    // The header of the table is written once per page.
    expect(textos.filter((x) => x === 'Máquina')).toHaveLength(paginas);
  });
});

describe('os tamanhos', () => {
  it('memória em unidades binárias, disco como é vendido', () => {
    expect(tamanhoDaMemoria(17_179_869_184)).toBe('16 GB');
    expect(tamanhoDaMemoria(8_589_934_592)).toBe('8 GB');
    expect(tamanhoDoDisco(512_110_190_592)).toBe('512 GB');
    expect(tamanhoDoDisco(240_057_409_536)).toBe('240 GB');
    expect(tamanhoDoDisco(2_000_398_934_016)).toBe('2 TB');
    expect(tamanhoDoDisco(1_000_204_886_016)).toBe('1 TB');
  });

  it('textos de memória, discos e antivírus lidam com o que falta', () => {
    expect(memoriaEmTexto(undefined)).toBeNull();
    expect(
      memoriaEmTexto({
        processador: { modelo: null, nucleos: null },
        memoriaTotalBytes: 17_179_869_184,
        discos: [],
      }),
    ).toBe('16 GB');
    expect(
      discosEmTexto({
        processador: { modelo: null, nucleos: null },
        memoriaTotalBytes: null,
        discos: [
          {
            nome: 'Disco 1',
            tipo: 'outro',
            tamanhoBytes: 1_000_204_886_016,
            livreBytes: null,
            numeroSerie: null,
          },
        ],
      }),
    ).toBe('Disco 1 1 TB');
    expect(antivirusEmTexto(undefined)).toBeNull();
    expect(
      antivirusEmTexto({
        nome: 'Windows 11',
        versao: null,
        build: null,
        arquitetura: null,
        antivirus: { estado: 'atencao', produtos: [] },
      }),
    ).toBe('(ATENÇÃO)');
  });
});
