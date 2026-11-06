// Where each column of the inventory report goes: the CSV is the spreadsheet (the 16 columns of the Sisnor model, then the older
// ones), while the screen and the PDF are for reading (a text with the monitors instead of five numeric columns, and the memory and
// disk details). A column that does not go to a medium must not show up in it: 25 columns would not be legible on a page or a screen.
import type { Inventario, RelatorioGerado } from '@glpi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { monitoresEmTexto } from '../src/relatorios/inventario.js';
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
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco } from './helpers/db.js';

type Hardware = Inventario['hardware'];
const hardware = (monitores?: NonNullable<Hardware['monitores']>): Hardware => ({
  processador: { modelo: null, nucleos: null },
  memoriaTotalBytes: null,
  discos: [],
  ...(monitores ? { monitores } : {}),
});
const tela = (
  larguraPx: number | null,
  alturaPx: number | null,
  polegadas: number | null,
  hz: number | null,
  principal = false,
) => ({ fabricante: null, modelo: null, polegadas, larguraPx, alturaPx, hz, principal });

describe('o texto dos monitores para ler', () => {
  it('uma tela por vez: polegadas, resolução e Hz, na ordem em que o agente mandou', () => {
    expect(
      monitoresEmTexto(hardware([tela(1920, 1080, 15.5, 144, true), tela(1366, 768, 24, null)])),
    ).toBe('15,5" 1920×1080 144 Hz; 24" 1366×768');
  });

  it('o que falta sai sem buraco: sem polegadas, sem resolução, sem Hz', () => {
    expect(monitoresEmTexto(hardware([tela(1920, 1080, null, 60)]))).toBe('1920×1080 60 Hz');
    expect(monitoresEmTexto(hardware([tela(null, null, 27, 75)]))).toBe('27" 75 Hz');
    expect(monitoresEmTexto(hardware([tela(null, null, null, null)]))).toBeNull();
  });

  it('sem monitor ou sem dado do agente é vazio', () => {
    expect(monitoresEmTexto(hardware([]))).toBeNull();
    expect(monitoresEmTexto(hardware())).toBeNull();
    expect(monitoresEmTexto(undefined)).toBeNull();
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
  const m = await criarMaquina(cliente, { nome: 'PC-NOTE' });
  const agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnico, m.id));
  const inv = inventarioExemplo();
  inv.hardware.monitores = [tela(1920, 1080, 15.5, 144, true)];
  expect((await agente.inventario(inv)).statusCode).toBe(200);
});

const relatorio = async () =>
  (
    await get(
      t.app,
      `/api/relatorios/inventario?de=2026-10-01&ate=2026-10-31&clienteId=${cliente.id}`,
      gestor,
    )
  ).json<RelatorioGerado>();
const maquinas = (r: RelatorioGerado) => r.secoes.find((s) => s.titulo === 'Máquinas')!;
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

const SO_NA_PLANILHA = [
  'Memória RAM (GB)',
  'Armazenamento total (GB)',
  'Tipo de disco',
  'Monitor (polegadas)',
  'Resolução - Largura (px)',
  'Resolução - Altura (px)',
  'Taxa de atualização (Hz)',
  'Qtd. de monitores',
];
const SO_PARA_LER = ['Monitores', 'Memória (detalhe)', 'Discos (detalhe)'];

describe('para onde vai cada coluna', () => {
  it('marca no relatório o destino de cada coluna', async () => {
    const colunas = maquinas(await relatorio()).colunas;
    const destino = (rotulo: string) => colunas.find((c) => c.rotulo === rotulo)?.destino;
    for (const r of SO_NA_PLANILHA) expect(destino(r), r).toBe('csv');
    for (const r of SO_PARA_LER) expect(destino(r), r).toBe('leitura');
    for (const r of [
      'Hostname',
      'Tipo de equipamento',
      'Processador',
      'Conexão de rede',
      'Placa de vídeo',
    ])
      expect(destino(r), r).toBeUndefined();
  });

  it('o CSV é a planilha: as 16 colunas e depois as antigas úteis, sem as de leitura', async () => {
    const csv = await exportarCsv();
    const cabecalho = csv.split('\r\n').find((l) => l.startsWith('ID / Patrimônio;'))!;
    expect(cabecalho).toBe(
      [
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
        'Unidade / setor',
        'Usuário',
        'Série',
        'Placa de vídeo',
        'Antivírus',
        'IP',
        'Agente',
        'Nota (0 a 100)',
        'Faixa',
        'Sugestões de upgrade',
      ].join(';'),
    );
    for (const r of SO_PARA_LER) expect(csv, r).not.toContain(r);
  });

  it('o PDF é para ler: sem as colunas só de planilha, com as de leitura', async () => {
    const pdf = (await relatorioParaPdf(await relatorio(), { comprimir: false })).toString(
      'latin1',
    );
    const textos = [...pdf.matchAll(/^\[(.*)\] TJ$/gm)].map((m) =>
      [...m[1]!.matchAll(/<([0-9a-f]*)>/g)]
        .map((h) => Buffer.from(h[1]!, 'hex').toString('latin1'))
        .join(''),
    );
    // A narrow column breaks its header into lines, so the check is by the words that identify each column.
    const tudo = textos.join(' ');
    expect(textos).toContain('Hostname');
    for (const palavra of ['Monitores', 'detalhe']) expect(tudo, palavra).toContain(palavra);
    for (const palavra of ['Armazenamento', 'Resolução', 'Taxa de', 'Qtd.', 'Monitor (pol'])
      expect(tudo, palavra).not.toContain(palavra);
    // The monitors line also breaks at the spaces, so each piece is checked on its own.
    for (const pedaco of ['15,5"', '1920×1080', '144']) expect(tudo, pedaco).toContain(pedaco);
  });
});
