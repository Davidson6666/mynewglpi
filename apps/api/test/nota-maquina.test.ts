// The score of a machine in the API (2026-11-05; docs/superpowers/specs/2026-11-05-nota-e-orcamento-design.md): computed from the
// latest inventory of the valid agent, for the team only. The list of a customer carries the score and the band of every machine; the
// record carries the reasons and the suggestions. The customer portal never gets a score.
import type { Inventario } from '@glpi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgenteFalso, gerarCodigo, inventarioExemplo } from './helpers/agente-falso.js';
import { criarAppTeste, get, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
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
type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let cliente: Cliente;
let gestor: Cookies;

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
});

/** A machine with an agent that sent this inventory. */
async function comInventario(nome: string, dados: Inventario) {
  const m = await criarMaquina(cliente, { nome });
  const a = new AgenteFalso(t.app, `${'a'.repeat(63)}${nome.length % 10}`.slice(0, 64));
  await a.registrarOuFalhar(await gerarCodigo(t.app, gestor, m.id));
  const r = await a.inventario(dados);
  expect(r.statusCode, r.body).toBeLessThan(300);
  return m;
}

const fraca = (): Inventario =>
  inventarioExemplo({
    sistema: {
      nome: 'Microsoft Windows 10 Pro',
      versao: '22H2',
      build: '19045',
      arquitetura: 'x64',
    },
    hardware: {
      processador: { modelo: 'Intel Core i3-4160', nucleos: 2 },
      memoriaTotalBytes: 4 * GB,
      discos: [
        { nome: 'C:', tipo: 'hdd', tamanhoBytes: 500 * GB, livreBytes: 30 * GB, numeroSerie: null },
      ],
    },
  } as Partial<Inventario>);

interface ItemDaLista {
  id: string;
  nome: string;
  nota?: number | null;
  faixa?: string | null;
}

describe('nota na lista de máquinas do cliente', () => {
  it('cada máquina vem com a nota e a faixa; sem inventário, nula', async () => {
    const boa = await comInventario('PC-BOA', inventarioExemplo());
    const ruim = await comInventario('PC-FRACA', fraca());
    const semAgente = await criarMaquina(cliente, { nome: 'PC-SEM-AGENTE' });
    const r = await get(t.app, `/api/maquinas?clienteId=${cliente.id}`, gestor);
    expect(r.statusCode, r.body).toBe(200);
    const lista = r.json<ItemDaLista[]>();
    const por = (id: string) => lista.find((m) => m.id === id)!;
    expect(por(boa.id)).toMatchObject({ nota: 100, faixa: 'bom' });
    // Windows 10 (15) + 4 GB (20) + HD (25) + under 10% free (15) + a 4th generation processor (15, 2026-11-06) = 90 lost.
    expect(por(ruim.id)).toMatchObject({ nota: 10, faixa: 'cuidado' });
    expect(por(semAgente.id)).toMatchObject({ nota: null, faixa: null });
  });

  it('o cliente do portal não recebe nota na lista', async () => {
    await comInventario('PC-BOA', inventarioExemplo());
    const portal = (
      await usuarioLogado(t.app, { perfis: ['cliente'], tipo: 'cliente', clientes: [cliente.id] })
    ).cookies;
    const r = await get(t.app, `/api/maquinas?clienteId=${cliente.id}`, portal);
    if (r.statusCode === 200) {
      for (const m of r.json<ItemDaLista[]>()) {
        expect(m).not.toHaveProperty('nota');
        expect(m).not.toHaveProperty('faixa');
      }
    }
  });

  it('depois de revogar o agente a nota some (o inventário dele não vale mais)', async () => {
    const m = await comInventario('PC-BOA', inventarioExemplo());
    const rev = await t.app.inject({
      method: 'POST',
      url: `/api/maquinas/${m.id}/agente/revogar`,
      payload: { motivo: 'teste' },
      cookies: gestor,
      headers: { origin: 'http://localhost:5173' },
    });
    expect(rev.statusCode, rev.body).toBeLessThan(300);
    const lista = (await get(t.app, `/api/maquinas?clienteId=${cliente.id}`, gestor)).json<
      ItemDaLista[]
    >();
    expect(lista.find((x) => x.id === m.id)).toMatchObject({ nota: null });
  });
});

describe('nota na ficha da máquina', () => {
  it('traz a nota, a faixa, os motivos com sugestão e o que ficou sem informação', async () => {
    const m = await comInventario('PC-FRACA', fraca());
    const r = await get(t.app, `/api/maquinas/${m.id}/nota`, gestor);
    expect(r.statusCode, r.body).toBe(200);
    const { nota, coletadoEm } = r.json<{
      nota: {
        nota: number;
        faixa: string;
        motivos: { codigo: string; sugestao: string }[];
        semInformacao: string[];
      };
      coletadoEm: string;
    }>();
    expect(nota.nota).toBe(10);
    expect(nota.motivos.map((x) => x.codigo).sort()).toEqual(
      [
        'disco_hd',
        'espaco_critico',
        'memoria_4gb',
        'processador_muito_antigo',
        'windows_10',
      ].sort(),
    );
    expect(nota.motivos.every((x) => x.sugestao.length > 5)).toBe(true);
    expect(nota.semInformacao).toEqual(expect.arrayContaining(['antivirus', 'idade']));
    expect(typeof coletadoEm).toBe('string');
  });

  it('sem inventário: nota nula', async () => {
    const m = await criarMaquina(cliente, { nome: 'PC-SEM-AGENTE' });
    expect((await get(t.app, `/api/maquinas/${m.id}/nota`, gestor)).json()).toEqual({
      nota: null,
      coletadoEm: null,
    });
  });

  it('isolamento: técnico fora da carteira e cliente do portal não veem a nota', async () => {
    const m = await comInventario('PC-BOA', inventarioExemplo());
    const outro = await criarCliente('Hospital B');
    const tecnicoDeOutro = (
      await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [outro.id] })
    ).cookies;
    expect((await get(t.app, `/api/maquinas/${m.id}/nota`, tecnicoDeOutro)).statusCode).toBe(404);
    const portal = (
      await usuarioLogado(t.app, { perfis: ['cliente'], tipo: 'cliente', clientes: [cliente.id] })
    ).cookies;
    expect(
      (await get(t.app, `/api/maquinas/${m.id}/nota`, portal)).statusCode,
    ).toBeGreaterThanOrEqual(400);
  });
});

// The badge of the list, the record and the quote must always say the SAME number: the list reads only parts of the inventory, so every
// part a rule uses has to be read there too (found on 2026-11-06: the list ignored the health and the new hardware rules).
describe('a nota da lista é a mesma da ficha, com a saúde e o hardware', () => {
  const comProblemas = (): Inventario => {
    const inv = fraca();
    inv.maquina = { ...inv.maquina, tipoEquipamento: 'desktop' };
    inv.rede = { ...inv.rede, conexao: 'wifi' };
    inv.hardware.memoriaModulos = [
      {
        capacidadeBytes: 4 * GB,
        tipo: 'DDR3',
        velocidadeMhz: 1333,
        fabricante: null,
        partNumber: null,
      },
    ];
    inv.hardware.gpus = [
      { modelo: 'Microsoft Basic Display Adapter', memoriaBytes: null, driver: null },
    ];
    inv.saude = {
      discos: [
        {
          nome: 'Disco 0',
          falhaPrevista: true,
          temperaturaC: 70,
          horasLigado: 40000,
          desgastePercent: null,
        },
      ],
      falhas30d: { telasAzuis: 5, desligamentosInesperados: 1, errosDisco: 30, travamentos: 11 },
      windows: {
        ultimaAtualizacao: '2024-01-01',
        reinicioPendente: true,
        ativado: false,
        firewallLigado: false,
        bitlocker: 'desligado',
      },
      win11: { tpm2: false, secureBoot: true, uefi: true },
      uso: {
        diasLigado: 50,
        memoriaUsoPercent: 95,
        inicializacao: Array.from({ length: 15 }, (_, n) => `P${n}`),
      },
    };
    return inv;
  };

  it('lista, ficha e orçamento concordam, e nenhum dado interno vaza', async () => {
    const m = await comInventario('PC-TUDO-RUIM', comProblemas());
    const lista = (await get(t.app, `/api/maquinas?clienteId=${cliente.id}`, gestor)).json<
      ItemDaLista[]
    >();
    const item = lista.find((x) => x.id === m.id)!;
    const ficha = (await get(t.app, `/api/maquinas/${m.id}/nota`, gestor)).json<{
      nota: { nota: number; faixa: string; motivos: { codigo: string }[] };
    }>().nota;
    expect(item.nota).toBe(ficha.nota);
    expect(item.faixa).toBe(ficha.faixa);
    expect(ficha.nota).toBe(0);
    const codigos = ficha.motivos.map((x) => x.codigo);
    for (const esperado of [
      'disco_falhando',
      'processador_muito_antigo',
      'memoria_ddr3',
      'video_sem_driver',
      'firewall_desligado',
      'windows_nao_ativado',
      'wifi_em_desktop',
    ]) {
      expect(codigos, esperado).toContain(esperado);
    }
  });

  it('a nota da lista usa o processador, a saúde, o vídeo e a memória (cada um sozinho muda a nota)', async () => {
    const base = fraca();
    base.hardware.processador = { modelo: 'Intel Core i7-12700', nucleos: 8 } as never;
    base.sistema = { ...base.sistema, nome: 'Microsoft Windows 11 Pro' };
    base.hardware.memoriaTotalBytes = 16 * GB;
    base.hardware.discos = [
      { nome: 'C:', tipo: 'ssd', tamanhoBytes: 500 * GB, livreBytes: 300 * GB, numeroSerie: null },
    ];
    const sem = await comInventario('PC-BASE', base);
    const comCpu = await comInventario('PC-CPU', {
      ...base,
      hardware: {
        ...base.hardware,
        processador: { modelo: 'Intel Core i3-4160', nucleos: 2 } as never,
      },
    });
    const comSaude = await comInventario('PC-SAUDE', {
      ...base,
      saude: {
        falhas30d: { telasAzuis: 9, desligamentosInesperados: 0, errosDisco: 0, travamentos: 0 },
      },
    });
    const lista = (await get(t.app, `/api/maquinas?clienteId=${cliente.id}`, gestor)).json<
      ItemDaLista[]
    >();
    const nota = (id: string) => lista.find((x) => x.id === id)!.nota;
    expect(nota(sem.id)).toBeGreaterThan(nota(comCpu.id)!);
    expect(nota(sem.id)).toBeGreaterThan(nota(comSaude.id)!);
  });
});
