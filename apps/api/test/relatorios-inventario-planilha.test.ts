// The inventory report with the columns of the Sisnor spreadsheet ("Parque de Máquinas - Sisnor.csv"), plus the refresh rate:
// equipment type, storage, monitors, connection and browsers. The old columns stay, after these. A machine of an agent older than
// 0.15.0 (no monitors, no type, no connection) shows empty cells, never "undefined".
import type { Inventario, RelatorioGerado } from '@glpi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { maquinas } from '../src/db/schema.js';
import {
  armazenamentoTotalGb,
  conexaoEmTexto,
  memoriaEmGb,
  monitorPrincipal,
  navegadoresEmTexto,
  quantidadeDeMonitores,
  tipoDeDiscoEmTexto,
  tipoEquipamentoEmTexto,
} from '../src/relatorios/inventario.js';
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

const COLUNAS_DA_PLANILHA = [
  'ID / Patrimônio',
  'Hostname',
  'Tipo de equipamento',
  'Fabricante / Modelo',
  'Sistema Operacional',
  'Processador',
  'Memória RAM (GB)',
  'Armazenamento total (GB)',
  'Tipo de disco',
  'Monitor (polegadas)',
  'Resolução - Largura (px)',
  'Resolução - Altura (px)',
  'Taxa de atualização (Hz)',
  'Qtd. de monitores',
  'Conexão de rede',
  'Navegador principal',
];

type Hardware = Inventario['hardware'];
type Monitor = NonNullable<Hardware['monitores']>[number];
const monitor = (extra: Partial<Monitor> = {}): Monitor => ({
  fabricante: 'SAM',
  modelo: 'S24F350',
  polegadas: 24,
  larguraPx: 1920,
  alturaPx: 1080,
  hz: 60,
  principal: false,
  ...extra,
});
const hardware = (extra: Partial<Hardware> = {}): Hardware => ({
  processador: { modelo: null, nucleos: null },
  memoriaTotalBytes: null,
  discos: [],
  ...extra,
});
const disco = (tipo: 'ssd' | 'hdd' | 'outro', tamanhoBytes: number) => ({
  nome: 'C:',
  tipo,
  tamanhoBytes,
  livreBytes: null,
  numeroSerie: null,
});

describe('as funções que montam as células', () => {
  it('tipo de equipamento e conexão em português, ou vazio', () => {
    const m = (t?: 'desktop' | 'notebook' | 'outro' | null) => ({
      nome: 'PC',
      fabricante: null,
      modelo: null,
      numeroSerie: null,
      ...(t === undefined ? {} : { tipoEquipamento: t }),
    });
    expect(tipoEquipamentoEmTexto(m('desktop'))).toBe('Desktop');
    expect(tipoEquipamentoEmTexto(m('notebook'))).toBe('Notebook');
    expect(tipoEquipamentoEmTexto(m('outro'))).toBe('Outro');
    expect(tipoEquipamentoEmTexto(m(null))).toBeNull();
    expect(tipoEquipamentoEmTexto(m())).toBeNull();
    expect(tipoEquipamentoEmTexto(undefined)).toBeNull();
    const r = (c?: 'wifi' | 'cabo' | 'outro' | null) => ({
      macPrincipal: null,
      ipv4: [],
      ...(c === undefined ? {} : { conexao: c }),
    });
    expect(conexaoEmTexto(r('wifi'))).toBe('Wi-Fi');
    expect(conexaoEmTexto(r('cabo'))).toBe('Cabo');
    expect(conexaoEmTexto(r('outro'))).toBe('Outro');
    expect(conexaoEmTexto(r())).toBeNull();
    expect(conexaoEmTexto(undefined)).toBeNull();
  });

  it('memória em GB inteiros, armazenamento somado e tipo de disco', () => {
    expect(memoriaEmGb(hardware({ memoriaTotalBytes: 17_179_869_184 }))).toBe(16);
    expect(memoriaEmGb(hardware({ memoriaTotalBytes: 8_589_934_592 }))).toBe(8);
    expect(memoriaEmGb(hardware())).toBeNull();
    expect(memoriaEmGb(undefined)).toBeNull();
    const dois = hardware({
      discos: [disco('ssd', 240_057_409_536), disco('hdd', 1_000_204_886_016)],
    });
    expect(armazenamentoTotalGb(dois)).toBe(1240);
    expect(tipoDeDiscoEmTexto(dois)).toBe('SSD + HD');
    expect(tipoDeDiscoEmTexto(hardware({ discos: [disco('ssd', 1)] }))).toBe('SSD');
    expect(tipoDeDiscoEmTexto(hardware({ discos: [disco('hdd', 1)] }))).toBe('HD');
    expect(tipoDeDiscoEmTexto(hardware({ discos: [disco('outro', 1)] }))).toBeNull();
    expect(armazenamentoTotalGb(hardware())).toBeNull();
    expect(tipoDeDiscoEmTexto(undefined)).toBeNull();
  });

  it('o monitor da linha é o principal, senão o de maior resolução; quantidade vazia só sem dado do agente', () => {
    const principal = monitor({ principal: true, larguraPx: 1366, alturaPx: 768 });
    const maior = monitor({ larguraPx: 2560, alturaPx: 1440 });
    expect(monitorPrincipal(hardware({ monitores: [maior, principal] }))).toBe(principal);
    expect(monitorPrincipal(hardware({ monitores: [monitor(), maior] }))).toBe(maior);
    expect(monitorPrincipal(hardware({ monitores: [] }))).toBeNull();
    expect(monitorPrincipal(hardware())).toBeNull();
    expect(quantidadeDeMonitores(hardware({ monitores: [monitor(), monitor()] }))).toBe(2);
    expect(quantidadeDeMonitores(hardware({ monitores: [] }))).toBe(0);
    expect(quantidadeDeMonitores(hardware())).toBeNull();
    expect(quantidadeDeMonitores(undefined)).toBeNull();
  });

  it('navegadores: um só vira o nome, vários viram "Instalados: ...", nenhum é vazio', () => {
    const sw = (...nomes: string[]) => nomes.map((nome) => ({ nome, versao: null, editor: null }));
    expect(navegadoresEmTexto(sw('Google Chrome', 'Leitor de PDF'))).toBe('Google Chrome');
    expect(navegadoresEmTexto(sw('Mozilla Firefox (x64 pt-BR)', 'Microsoft Edge'))).toBe(
      'Instalados: Microsoft Edge, Mozilla Firefox',
    );
    expect(navegadoresEmTexto(sw('Notepad++'))).toBeNull();
    expect(navegadoresEmTexto([])).toBeNull();
    expect(navegadoresEmTexto(undefined)).toBeNull();
  });
});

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

let cliente: Awaited<ReturnType<typeof criarCliente>>;
let gestor: Cookies;
let tecnico: Cookies;
beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [cliente.id] })).cookies;
});

async function maquinaComInventario(
  nome: string,
  inv: Inventario,
  extra: Partial<typeof maquinas.$inferInsert> = {},
) {
  const m = await criarMaquina(cliente, { nome, ...extra });
  const agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnico, m.id));
  expect((await agente.inventario(inv)).statusCode).toBe(200);
  return m;
}

function inventarioNovo(): Inventario {
  const inv = inventarioExemplo();
  inv.maquina.tipoEquipamento = 'notebook';
  inv.hardware.monitores = [
    monitor({ principal: true, polegadas: 15.5, larguraPx: 1920, alturaPx: 1080, hz: 144 }),
    monitor({ principal: false, larguraPx: 1366, alturaPx: 768, hz: null }),
  ];
  inv.rede.conexao = 'wifi';
  inv.software = [
    { nome: 'Google Chrome', versao: '130.0', editor: 'Google LLC' },
    { nome: 'Leitor de PDF', versao: null, editor: null },
  ];
  return inv;
}

const consulta = (cookies: Cookies) =>
  get(
    t.app,
    `/api/relatorios/inventario?de=2026-10-01&ate=2026-10-31&clienteId=${cliente.id}`,
    cookies,
  );
const relatorio = async () => (await consulta(gestor)).json<RelatorioGerado>();
const secaoMaquinas = (r: RelatorioGerado) => r.secoes.find((s) => s.titulo === 'Máquinas')!;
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

describe('o relatório de inventário com as colunas da planilha', () => {
  it('começa pelas colunas da planilha da Sisnor, na ordem dela, e as antigas vêm depois', async () => {
    await maquinaComInventario('PC-NOTE', inventarioNovo());
    const colunas = secaoMaquinas(await relatorio()).colunas.map((c) => c.rotulo);
    expect(colunas.slice(0, 16)).toEqual(COLUNAS_DA_PLANILHA);
    for (const antiga of [
      'Unidade / setor',
      'Usuário',
      'Série',
      'Placa de vídeo',
      'Antivírus',
      'IP',
      'Agente',
    ])
      expect(colunas, antiga).toContain(antiga);
    expect(colunas.slice(16)).not.toContain('Hostname');
    // The CSV header row of the machines section starts with the same labels.
    const csv = await exportarCsv();
    expect(csv).toContain(COLUNAS_DA_PLANILHA.join(';'));
  });

  it('preenche a linha com os valores do agente novo', async () => {
    await maquinaComInventario('PC-NOTE', inventarioNovo(), { patrimonio: 'PAT-0042' });
    const [linha] = secaoMaquinas(await relatorio()).linhas;
    expect(linha).toMatchObject({
      patrimonio: 'PAT-0042',
      nome: 'PC-NOTE',
      tipo: 'Notebook',
      modelo: 'Dell Inc. OptiPlex 7090',
      sistema: 'Windows 11 Pro (23H2)',
      ramGb: 16,
      armazenamentoGb: 512,
      tipoDisco: 'SSD',
      monitorPol: '15,5',
      larguraPx: 1920,
      alturaPx: 1080,
      hz: 144,
      qtdMonitores: 2,
      conexao: 'Wi-Fi',
      navegador: 'Google Chrome',
    });
    // A Brazilian spreadsheet reads 15,5 as a number and 15.5 as the 15th of May: inches go out with a comma.
    const csv = await exportarCsv();
    expect(csv).toContain(';15,5;');
    expect(csv).not.toContain('15.5');
  });

  it('máquina de agente anterior à 0.15.0: células novas vazias, nada de "undefined", nada quebra', async () => {
    await maquinaComInventario('PC-ANTIGO', inventarioExemplo());
    await criarMaquina(cliente, { nome: 'PC-SEM-AGENTE' });
    const r = await relatorio();
    const [antigo, sem] = secaoMaquinas(r).linhas;
    expect(antigo).toMatchObject({
      tipo: null,
      monitorPol: null,
      larguraPx: null,
      alturaPx: null,
      hz: null,
      qtdMonitores: null,
      conexao: null,
      ramGb: 16,
    });
    expect(sem).toMatchObject({
      tipo: null,
      ramGb: null,
      armazenamentoGb: null,
      qtdMonitores: null,
    });
    const csv = await exportarCsv();
    expect(csv).not.toContain('undefined');
    expect(csv).not.toContain('NaN');
  });

  it('máquina sem monitor (lista vazia) mostra quantidade 0 e as demais células de monitor vazias', async () => {
    const inv = inventarioNovo();
    inv.hardware.monitores = [];
    await maquinaComInventario('PC-SERVIDOR', inv);
    const [linha] = secaoMaquinas(await relatorio()).linhas;
    expect(linha).toMatchObject({ qtdMonitores: 0, monitorPol: null, larguraPx: null, hz: null });
  });

  it('monitor sem tamanho físico deixa as polegadas vazias, nunca zero', async () => {
    const inv = inventarioNovo();
    inv.hardware.monitores = [monitor({ principal: true, polegadas: null })];
    await maquinaComInventario('PC-PROJETOR', inv);
    const [linha] = secaoMaquinas(await relatorio()).linhas;
    expect(linha).toMatchObject({ monitorPol: null, larguraPx: 1920 });
  });

  it('um patrimônio que parece fórmula sai protegido no CSV, e o nome do monitor não vai ao relatório', async () => {
    const inv = inventarioNovo();
    inv.hardware.monitores = [
      monitor({ principal: true, fabricante: '=HYPERLINK("x")', modelo: '@cmd' }),
    ];
    await maquinaComInventario('PC-FORMULA', inv, { patrimonio: '=1+1' });
    const csv = await exportarCsv();
    expect(csv).toContain("'=1+1");
    expect(csv).not.toContain('HYPERLINK');
    expect(csv).not.toContain('@cmd');
  });
});
