// The technical data of the machine (2026-10-26, approved by the David): GPU, antivirus, memory modules, board, BIOS, logical
// processors and clock. The server accepts them (and still accepts the inventory of an older agent without them), keeps the old
// "hardware changed" summary quiet when they only appear, refuses odd values, and serves them to the team WITHOUT the software
// list, the services and the AnyDesk ID.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eventosMaquina } from '../src/db/schema.js';
import { AgenteFalso, gerarCodigo, inventarioExemplo } from './helpers/agente-falso.js';
import { criarAppTeste, get, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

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
let maquina: Awaited<ReturnType<typeof criarMaquina>>;
let tecnico: Cookies;
let agente: AgenteFalso;
beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  maquina = await criarMaquina(cliente, { nome: 'PC-FINANCEIRO' });
  ({ cookies: tecnico } = await usuarioLogado(t.app, {
    perfis: ['tecnico'],
    carteira: [cliente.id],
  }));
  agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnico, maquina.id));
});

/** An inventory like the one of agent 0.9.0: the old fields plus the technical data. */
function inventarioTecnico() {
  const inv = inventarioExemplo();
  inv.sistema.instaladoEm = '2024-03-05';
  inv.sistema.antivirus = { estado: 'protegido', produtos: ['Microsoft Defender'] };
  inv.hardware.threads = 12;
  inv.hardware.frequenciaMhz = 2712;
  inv.hardware.memoriaModulos = [
    {
      capacidadeBytes: 8_589_934_592,
      tipo: 'DDR4',
      velocidadeMhz: 3200,
      fabricante: 'Samsung',
      partNumber: 'M471A1K43',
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
    { modelo: 'Intel(R) UHD Graphics 750', memoriaBytes: null, driver: '30.0.101.1340' },
    { modelo: 'NVIDIA GeForce RTX 3050', memoriaBytes: 6_442_450_944, driver: '32.0.16.2101' },
  ];
  inv.hardware.placaMae = { fabricante: 'Dell Inc.', modelo: '0K3CM7' };
  inv.hardware.bios = { fabricante: 'Dell Inc.', versao: '1.12.0', data: '07/20/2021' };
  return inv;
}

const trocas = () =>
  owner.db
    .select()
    .from(eventosMaquina)
    .where(
      sql`${eventosMaquina.maquinaId} = ${maquina.id} and ${eventosMaquina.tipo} = 'troca_hardware'`,
    );
const especificacoes = (cookies: Cookies = tecnico, id = maquina.id) =>
  get(t.app, `/api/maquinas/${id}/especificacoes`, cookies);

describe('o inventário com os dados técnicos novos', () => {
  it('é aceito, e o de um agente antigo (sem eles) continua sendo aceito', async () => {
    expect((await agente.inventario(inventarioExemplo())).statusCode).toBe(200);
    expect((await agente.inventario(inventarioTecnico())).statusCode).toBe(200);
    expect((await owner.pool.query('select 1 from inventario_snapshot')).rowCount).toBe(2);
  });

  it('os campos novos aparecendo (agente atualizado) NÃO viram "troca de hardware" falsa', async () => {
    await agente.inventario(inventarioExemplo());
    await agente.inventario(inventarioTecnico());
    expect(await trocas()).toHaveLength(0);
    // The real memory change still does.
    const mais = inventarioTecnico();
    mais.hardware.memoriaTotalBytes = 34_359_738_368;
    await agente.inventario(mais);
    expect(await trocas()).toHaveLength(1);
  });

  it('recusa valores fora do contrato nos campos novos', async () => {
    const ruins: Array<(i: ReturnType<typeof inventarioTecnico>) => unknown> = [
      (i) => ({ ...i, sistema: { ...i.sistema, antivirus: { estado: 'otimo', produtos: [] } } }),
      (i) => ({
        ...i,
        sistema: { ...i.sistema, antivirus: { estado: 'protegido', produtos: [], senha: 'x' } },
      }),
      (i) => ({ ...i, sistema: { ...i.sistema, instaladoEm: '05/03/2024' } }),
      (i) => ({
        ...i,
        hardware: {
          ...i.hardware,
          gpus: [{ modelo: 'X', memoriaBytes: null, driver: null, uuid: 'y' }],
        },
      }),
      (i) => ({
        ...i,
        hardware: {
          ...i.hardware,
          gpus: Array.from({ length: 9 }, () => ({
            modelo: 'X',
            memoriaBytes: null,
            driver: null,
          })),
        },
      }),
      (i) => ({ ...i, hardware: { ...i.hardware, threads: 0 } }),
      (i) => ({
        ...i,
        hardware: {
          ...i.hardware,
          memoriaModulos: [
            {
              capacidadeBytes: -1,
              tipo: null,
              velocidadeMhz: null,
              fabricante: null,
              partNumber: null,
            },
          ],
        },
      }),
      (i) => ({
        ...i,
        hardware: {
          ...i.hardware,
          bios: { fabricante: null, versao: null, data: null, serial: 'z' },
        },
      }),
    ];
    for (const [n, ruim] of ruins.entries()) {
      const r = await agente.inventario(ruim(inventarioTecnico()));
      expect(r.statusCode, `caso ${n}`).toBe(400);
    }
    expect((await owner.pool.query('select 1 from inventario_snapshot')).rowCount).toBe(0);
  });
});

/** An inventory like the one of agent 0.15.0: the technical data plus the equipment type, the monitors and the connection. */
const monitorExemplo = {
  fabricante: 'SAM',
  modelo: 'S24F350',
  polegadas: 24,
  larguraPx: 1920,
  alturaPx: 1080,
  hz: 60,
  principal: true,
};

function inventarioAmpliado() {
  const inv = inventarioTecnico();
  inv.maquina.tipoEquipamento = 'notebook';
  inv.hardware.monitores = [
    {
      fabricante: 'SAM',
      modelo: 'S24F350',
      polegadas: 24,
      larguraPx: 1920,
      alturaPx: 1080,
      hz: 60,
      principal: true,
    },
    {
      fabricante: 'BNQ',
      modelo: null,
      polegadas: null,
      larguraPx: 1366,
      alturaPx: 768,
      hz: null,
      principal: false,
    },
  ];
  inv.rede.conexao = 'wifi';
  return inv;
}

describe('o inventário com o equipamento ampliado (agente 0.15.0)', () => {
  it('é aceito, e o de um agente anterior à 0.15.0 continua sendo aceito', async () => {
    expect((await agente.inventario(inventarioTecnico())).statusCode).toBe(200);
    expect((await agente.inventario(inventarioAmpliado())).statusCode).toBe(200);
    expect((await owner.pool.query('select 1 from inventario_snapshot')).rowCount).toBe(2);
  });

  it('os campos novos aparecendo, ou mudando sozinhos, NÃO viram "troca de hardware" falsa', async () => {
    await agente.inventario(inventarioTecnico());
    await agente.inventario(inventarioAmpliado());
    const outro = inventarioAmpliado();
    outro.hardware.monitores = [];
    outro.rede.conexao = 'cabo';
    outro.maquina.tipoEquipamento = 'desktop';
    await agente.inventario(outro);
    expect(await trocas()).toHaveLength(0);
  });

  it('recusa valores fora do contrato nos campos novos e não grava nada', async () => {
    const ruins: Array<(i: ReturnType<typeof inventarioAmpliado>) => unknown> = [
      (i) => ({ ...i, maquina: { ...i.maquina, tipoEquipamento: 'servidor' } }),
      (i) => ({ ...i, rede: { ...i.rede, conexao: 'bluetooth' } }),
      (i) => ({
        ...i,
        hardware: {
          ...i.hardware,
          monitores: Array.from({ length: 9 }, () => monitorExemplo),
        },
      }),
      (i) => ({
        ...i,
        hardware: {
          ...i.hardware,
          monitores: [{ ...monitorExemplo, hz: 0 }],
        },
      }),
      (i) => ({
        ...i,
        hardware: {
          ...i.hardware,
          monitores: [{ ...monitorExemplo, serie: 'ABC123' }],
        },
      }),
    ];
    for (const [n, ruim] of ruins.entries()) {
      const r = await agente.inventario(ruim(inventarioAmpliado()));
      expect(r.statusCode, `caso ${n}`).toBe(400);
    }
    expect((await owner.pool.query('select 1 from inventario_snapshot')).rowCount).toBe(0);
  });
});

describe('GET /api/maquinas/:id/especificacoes', () => {
  it('devolve o hardware, o sistema e o antivírus, e nada de programas, serviços ou AnyDesk', async () => {
    await agente.inventario(inventarioTecnico());
    const r = await especificacoes();
    expect(r.statusCode).toBe(200);
    const { especificacoes: e } = r.json();
    expect(e.hardware.gpus.map((g: { modelo: string }) => g.modelo)).toEqual([
      'Intel(R) UHD Graphics 750',
      'NVIDIA GeForce RTX 3050',
    ]);
    expect(e.hardware.memoriaModulos).toHaveLength(2);
    expect(e.hardware.threads).toBe(12);
    expect(e.sistema.antivirus).toEqual({ estado: 'protegido', produtos: ['Microsoft Defender'] });
    expect(e.maquina).toEqual({
      fabricante: 'Dell Inc.',
      modelo: 'OptiPlex 7090',
      tipoEquipamento: null,
    });
    expect(e.rede).toEqual({ macPrincipal: 'AA:BB:CC:DD:EE:01', conexao: null });
    // The list of programs never leaves: only the recognised browsers come as names (the example has Chrome and AnyDesk installed).
    expect(e.navegadores).toEqual(['Google Chrome']);
    for (const proibido of [
      'software',
      'servicos',
      'anydesk',
      'AnyDesk',
      'philandro',
      '123456789',
      'Spooler',
    ]) {
      expect(r.body, proibido).not.toContain(proibido);
    }
  });

  it('traz o tipo, a conexão, os monitores e os navegadores do agente 0.15.0, e nada de programas', async () => {
    const inv = inventarioAmpliado();
    inv.software = [
      { nome: 'Google Chrome', versao: '130.0', editor: null },
      { nome: 'Microsoft Edge', versao: '130.0', editor: null },
      { nome: 'Microsoft Edge WebView2 Runtime', versao: '130.0', editor: null },
      { nome: 'PROGRAMA-INTERNO-XYZ', versao: '1.0', editor: null },
    ];
    await agente.inventario(inv);
    const r = await especificacoes();
    const { especificacoes: e } = r.json();
    expect(e.maquina.tipoEquipamento).toBe('notebook');
    expect(e.rede.conexao).toBe('wifi');
    expect(e.hardware.monitores).toHaveLength(2);
    expect(e.hardware.monitores[0]).toMatchObject({ polegadas: 24, larguraPx: 1920, hz: 60 });
    expect(e.navegadores).toEqual(['Google Chrome', 'Microsoft Edge']);
    for (const proibido of ['PROGRAMA-INTERNO-XYZ', 'WebView2', 'software', 'servicos'])
      expect(r.body, proibido).not.toContain(proibido);
  });

  it('sem agente ou sem inventário responde 200 com null, e de agente revogado não herda', async () => {
    expect((await especificacoes()).json()).toEqual({ especificacoes: null });
    await agente.inventario(inventarioTecnico());
    await owner.pool.query(
      "update agentes set revogado_em = now(), motivo_revogacao = 'equipe' where maquina_id = $1",
      [maquina.id],
    );
    expect((await especificacoes()).json()).toEqual({ especificacoes: null });
  });

  it('um inventário de agente antigo (sem os campos novos) também sai, com o que existir', async () => {
    await agente.inventario(inventarioExemplo());
    const { especificacoes: e } = (await especificacoes()).json();
    expect(e.hardware.processador.nucleos).toBe(6);
    expect(e.hardware.gpus).toBeUndefined();
    expect(e.sistema.antivirus).toBeUndefined();
  });
});
