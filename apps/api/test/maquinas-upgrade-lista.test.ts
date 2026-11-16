// The machine list with the upgrade verdict (2026-11-16): each machine of the list carries the verdict of its analysis, whether the memory is
// soldered and how many slots are free, so the team filters "trocar a máquina" or "sem slot livre" without opening each record. Team only.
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
let a: Cliente;
let gestor: Cookies;
let portal: Cookies;
let contador = 0;

interface Linha {
  nome: string;
  veredito?: string | null;
  memoriaSoldada?: boolean | null;
  slotsLivres?: number | null;
}

async function comInventario(
  nome: string,
  hw: {
    cpu: string;
    tipo: 'desktop' | 'notebook';
    gb: number;
    disco: 'ssd' | 'hdd';
    arranjo?: { slots: number; livres: number; soldada: boolean };
  },
) {
  const m = await criarMaquina(a, { nome });
  contador += 1;
  const agente = new AgenteFalso(t.app, contador.toString(16).padStart(64, '0'));
  await agente.registrarOuFalhar(await gerarCodigo(t.app, gestor, m.id));
  const base = inventarioExemplo();
  const r = await agente.inventario({
    ...base,
    sistema: { ...base.sistema, nome: 'Microsoft Windows 11 Pro' },
    maquina: { ...base.maquina, nome, numeroSerie: `SN-${contador}`, tipoEquipamento: hw.tipo },
    hardware: {
      ...base.hardware,
      processador: { modelo: hw.cpu, nucleos: 4 },
      memoriaTotalBytes: hw.gb * GB,
      memoriaModulos: [
        {
          capacidadeBytes: hw.gb * GB,
          tipo: 'DDR4',
          velocidadeMhz: null,
          fabricante: null,
          partNumber: null,
        },
      ],
      discos: [
        {
          nome: 'C:',
          tipo: hw.disco,
          tamanhoBytes: 500 * GB,
          livreBytes: 200 * GB,
          numeroSerie: null,
        },
      ],
      ...(hw.arranjo ? { memoriaArranjo: { ...hw.arranjo, maximoBytes: null } } : {}),
    },
  });
  expect(r.statusCode, r.body).toBe(200);
}

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  portal = (await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [a.id] })).cookies;
});

describe('a lista de máquinas com o veredito de upgrade', () => {
  it('cada máquina com inventário traz o veredito, a memória soldada e os slots livres', async () => {
    await comInventario('NOTE-VELHO', {
      cpu: 'Intel(R) Core(TM) i5-4200U CPU @ 1.60GHz',
      tipo: 'notebook',
      gb: 4,
      disco: 'hdd',
      arranjo: { slots: 1, livres: 0, soldada: true },
    });
    await comInventario('PC-BOM', {
      cpu: '12th Gen Intel(R) Core(TM) i7-12700',
      tipo: 'desktop',
      gb: 16,
      disco: 'ssd',
      arranjo: { slots: 4, livres: 2, soldada: false },
    });
    await comInventario('PC-HD', {
      cpu: 'Intel(R) Core(TM) i5-10400 CPU @ 2.90GHz',
      tipo: 'desktop',
      gb: 8,
      disco: 'hdd',
    });
    await criarMaquina(a, { nome: 'SEM-AGENTE' });
    const l = (await get(t.app, `/api/maquinas?clienteId=${a.id}`, gestor)).json<Linha[]>();
    const por = Object.fromEntries(l.map((m) => [m.nome, m]));
    expect(por['NOTE-VELHO']).toMatchObject({
      veredito: 'trocar_maquina',
      memoriaSoldada: true,
      slotsLivres: 0,
    });
    expect(por['PC-BOM']).toMatchObject({
      veredito: 'vale_a_pena_manter',
      memoriaSoldada: false,
      slotsLivres: 2,
    });
    expect(por['PC-HD']).toMatchObject({
      veredito: 'upgrade_simples',
      memoriaSoldada: null,
      slotsLivres: null,
    });
    expect(por['SEM-AGENTE']).toMatchObject({ veredito: null });
  });

  it('o portal do cliente não recebe o veredito', async () => {
    await comInventario('PC-HD', {
      cpu: 'Intel(R) Core(TM) i5-10400 CPU @ 2.90GHz',
      tipo: 'desktop',
      gb: 8,
      disco: 'hdd',
    });
    const r = await get(t.app, `/api/maquinas?clienteId=${a.id}`, portal);
    if (r.statusCode === 200) {
      for (const m of r.json<Linha[]>()) {
        expect(m.veredito).toBeUndefined();
        expect(m.memoriaSoldada).toBeUndefined();
      }
    }
  });
});
