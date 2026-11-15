// The machine report through the API (2026-11-15; docs/superpowers/specs/2026-11-14-relatorio-da-maquina-design.md): the analysis of a machine
// from its latest inventory, the reference prices the team fills, and the memory kind a technician types. Team only, inside the portfolio.
import type { AnaliseDeUpgrade, LinhaDePreco } from '@glpi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgenteFalso, gerarCodigo, inventarioExemplo } from './helpers/agente-falso.js';
import {
  criarAppTeste,
  get,
  ORIGEM,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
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

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let gestor: Cookies;
let tecnicoA: Cookies;
let tecnicoB: Cookies;
let semOrcamento: Cookies;
let portal: Cookies;
let contador = 0;

const GB = 1024 ** 3;
const enviar = (cookies: Cookies, method: 'PUT' | 'DELETE', url: string, payload?: object) =>
  t.app.inject({ method, url, payload, cookies, headers: { origin: ORIGEM } });
const upgrade = (id: string, cookies: Cookies = gestor) =>
  get(t.app, `/api/maquinas/${id}/upgrade`, cookies);

/** A machine whose agent reported a notebook with an old soldered processor, 4 GB and an HD. */
async function maquinaComInventario(c: Cliente, nome: string) {
  const m = await criarMaquina(c, { nome });
  contador += 1;
  const agente = new AgenteFalso(t.app, contador.toString(16).padStart(64, '0'));
  await agente.registrarOuFalhar(await gerarCodigo(t.app, gestor, m.id));
  const base = inventarioExemplo();
  const r = await agente.inventario({
    ...base,
    maquina: { ...base.maquina, nome, numeroSerie: `SN-${contador}`, tipoEquipamento: 'notebook' },
    hardware: {
      ...base.hardware,
      processador: { modelo: 'Intel(R) Core(TM) i5-4200U CPU @ 1.60GHz', nucleos: 2 },
      memoriaTotalBytes: 4 * GB,
      memoriaModulos: [
        {
          capacidadeBytes: 4 * GB,
          tipo: null,
          velocidadeMhz: null,
          fabricante: null,
          partNumber: null,
        },
      ],
      discos: [
        {
          nome: 'C:',
          tipo: 'hdd',
          tamanhoBytes: 500 * GB,
          livreBytes: 200 * GB,
          numeroSerie: null,
        },
      ],
    },
  });
  expect(r.statusCode, r.body).toBe(200);
  return m;
}

beforeEach(async () => {
  await limparBanco();
  await owner.pool.query('delete from precos_de_referencia');
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnicoA = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
  tecnicoB = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [b.id] })).cookies;
  semOrcamento = (
    await usuarioLogado(t.app, {
      perfis: ['tecnico'],
      carteira: [a.id],
      individuais: [{ permissao: 'fazer_orcamentos', concedida: false }],
    })
  ).cookies;
  portal = (await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [a.id] })).cookies;
});

describe('a análise de uma máquina', () => {
  it('notebook com processador antigo e soldado: trocar a máquina, com a memória deduzida e o que falta', async () => {
    const m = await maquinaComInventario(a, 'NOTE-1');
    const r = await upgrade(m.id, tecnicoA);
    expect(r.statusCode, r.body).toBe(200);
    const { analise, coletadoEm } = r.json<{ analise: AnaliseDeUpgrade; coletadoEm: string }>();
    expect(coletadoEm).toBeTruthy();
    expect(analise.veredito).toBe('trocar_maquina');
    expect(analise.processador).toMatchObject({ geracao: 4, soldado: 'provavelmente' });
    expect(analise.memoria).toEqual({ valor: 'DDR3', fonte: 'deducao' });
    expect(analise.dadosQueFaltam).toContain('slots_de_memoria');
    expect(analise.recomendacoes[0]!.codigo).toBe('trocar_maquina');
    expect(analise.recomendacoes[0]!.custo).toBeNull();
  });

  it('máquina sem inventário: sem análise', async () => {
    const m = await criarMaquina(a, { nome: 'SEM-AGENTE' });
    const r = await upgrade(m.id);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ analise: null, coletadoEm: null });
  });

  it('o preço cadastrado entra na recomendação; o tipo de memória do técnico vale mais que a dedução', async () => {
    const m = await maquinaComInventario(a, 'NOTE-1');
    expect(
      (
        await enviar(gestor, 'PUT', '/api/precos/maquina_nova_notebook_entrada', {
          minimoCentavos: 250000,
          medianoCentavos: 300000,
          maximoCentavos: 350000,
          lojas: 4,
        })
      ).statusCode,
    ).toBe(204);
    expect(
      (await enviar(tecnicoA, 'PUT', `/api/maquinas/${m.id}/memoria`, { tipo: 'DDR4' })).statusCode,
    ).toBe(204);
    const { analise } = (await upgrade(m.id)).json<{ analise: AnaliseDeUpgrade }>();
    expect(analise.memoria).toEqual({ valor: 'DDR4', fonte: 'tecnico' });
    expect(analise.recomendacoes[0]!.custo).toMatchObject({
      medianoCentavos: 300000,
      lojas: 4,
      fonte: 'manual',
    });
    expect(
      (await enviar(tecnicoA, 'PUT', `/api/maquinas/${m.id}/memoria`, { tipo: null })).statusCode,
    ).toBe(204);
    expect((await upgrade(m.id)).json<{ analise: AnaliseDeUpgrade }>().analise.memoria.fonte).toBe(
      'deducao',
    );
  });

  it('quem não vê o cliente e o portal ficam de fora', async () => {
    const m = await maquinaComInventario(a, 'NOTE-1');
    expect((await upgrade(m.id, tecnicoB)).statusCode).toBe(404);
    expect((await upgrade(m.id, portal)).statusCode).toBe(404);
    expect((await get(t.app, `/api/maquinas/${m.id}/upgrade`)).statusCode).toBe(401);
  });
});

describe('os dados do agente 0.24.0', () => {
  it('o inventário com slots, socket, monitor e data do driver é aceito e usado na análise', async () => {
    const m = await criarMaquina(a, { nome: 'PC-NOVO' });
    const agente = new AgenteFalso(t.app, 'e'.repeat(64));
    await agente.registrarOuFalhar(await gerarCodigo(t.app, gestor, m.id));
    const base = inventarioExemplo();
    const r = await agente.inventario({
      ...base,
      maquina: { ...base.maquina, tipoEquipamento: 'notebook' },
      hardware: {
        ...base.hardware,
        processador: { modelo: 'Intel(R) Core(TM) i5-1135G7 @ 2.40GHz', nucleos: 4 },
        memoriaTotalBytes: 8 * GB,
        memoriaModulos: [
          {
            capacidadeBytes: 8 * GB,
            tipo: 'DDR4',
            velocidadeMhz: 3200,
            fabricante: null,
            partNumber: null,
          },
        ],
        memoriaArranjo: { slots: 1, livres: 0, soldada: true, maximoBytes: null },
        processadorSocket: 'FCBGA1449',
        gpus: [
          {
            modelo: 'Intel(R) Iris(R) Xe Graphics',
            memoriaBytes: null,
            driver: '31.0',
            dataDoDriver: '2021-05-01',
          },
        ],
        monitores: [
          {
            fabricante: 'LGD',
            modelo: null,
            polegadas: 15.6,
            larguraPx: 1920,
            alturaPx: 1080,
            hz: 60,
            principal: true,
            codigoProduto: '04AE',
            entrada: 'digital',
          },
        ],
      },
    });
    expect(r.statusCode, r.body).toBe(200);
    const { analise } = (await upgrade(m.id)).json<{ analise: AnaliseDeUpgrade }>();
    expect(analise.arranjo).toEqual({ slots: 1, livres: 0, soldada: true, maximoBytes: null });
    expect(analise.processador).toMatchObject({ soldado: 'sim', socketLido: true });
    expect(analise.dadosQueFaltam).not.toContain('slots_de_memoria');
    expect(analise.dadosQueFaltam).not.toContain('socket_do_processador');
    const codigos = analise.recomendacoes.map((x) => x.codigo);
    expect(codigos).toContain('memoria_soldada');
    expect(codigos).toContain('driver_de_video_antigo');
    expect(
      analise.recomendacoes.find((x) => x.codigo === 'monitor_nao_identificado')!.porque,
    ).toMatch(/04AE/);
  });
});

describe('os preços de referência', () => {
  it('a lista traz todas as peças, com o preço quando existe, o rótulo e a data', async () => {
    await enviar(gestor, 'PUT', '/api/precos/ssd_480gb', {
      minimoCentavos: 18000,
      medianoCentavos: 22000,
      maximoCentavos: 28000,
      lojas: 5,
    });
    const l = (await get(t.app, '/api/precos', tecnicoA)).json<LinhaDePreco[]>();
    expect(l.length).toBeGreaterThan(10);
    const ssd = l.find((p) => p.chave === 'ssd_480gb')!;
    expect(ssd).toMatchObject({
      rotulo: 'SSD SATA de 480 GB',
      preco: { medianoCentavos: 22000, lojas: 5, fonte: 'manual' },
    });
    expect(ssd.preco!.atualizadoEm).toBeTruthy();
    expect(l.find((p) => p.chave === 'ram_8gb_ddr4')!.preco).toBeNull();
  });

  it('só as chaves da lista de peças; valores fora de ordem ou negativos são recusados com frase clara', async () => {
    const ok = { minimoCentavos: 1, medianoCentavos: 2, maximoCentavos: 3, lojas: 1 };
    expect((await enviar(gestor, 'PUT', '/api/precos/qualquer_coisa', ok)).statusCode).toBe(404);
    const desordem = await enviar(gestor, 'PUT', '/api/precos/ssd_480gb', {
      ...ok,
      minimoCentavos: 5,
    });
    expect(desordem.statusCode).toBe(400);
    expect(JSON.stringify(desordem.json().campos)).toMatch(/mínimo/i);
    expect(
      (await enviar(gestor, 'PUT', '/api/precos/ssd_480gb', { ...ok, minimoCentavos: -1 }))
        .statusCode,
    ).toBe(400);
    expect((await enviar(gestor, 'PUT', '/api/precos/ssd_480gb', { ...ok, x: 1 })).statusCode).toBe(
      400,
    );
  });

  it('quem não faz orçamentos lê mas não grava; apagar tira o preço; o portal fica de fora', async () => {
    const ok = { minimoCentavos: 1, medianoCentavos: 2, maximoCentavos: 3, lojas: 1 };
    expect((await enviar(semOrcamento, 'PUT', '/api/precos/ssd_480gb', ok)).statusCode).toBe(403);
    expect((await get(t.app, '/api/precos', semOrcamento)).statusCode).toBe(200);
    await enviar(tecnicoA, 'PUT', '/api/precos/ssd_480gb', ok);
    expect((await enviar(tecnicoA, 'DELETE', '/api/precos/ssd_480gb')).statusCode).toBe(204);
    const l = (await get(t.app, '/api/precos', tecnicoA)).json<LinhaDePreco[]>();
    expect(l.find((p) => p.chave === 'ssd_480gb')!.preco).toBeNull();
    expect((await get(t.app, '/api/precos', portal)).statusCode).toBe(404);
    expect((await enviar(portal, 'PUT', '/api/precos/ssd_480gb', ok)).statusCode).toBe(404);
  });
});

describe('o tipo de memória informado', () => {
  it('só DDR3, DDR4, DDR5 ou null; máquina de outro cliente: 404', async () => {
    const m = await maquinaComInventario(a, 'NOTE-1');
    expect(
      (await enviar(tecnicoA, 'PUT', `/api/maquinas/${m.id}/memoria`, { tipo: 'DDR2' })).statusCode,
    ).toBe(400);
    expect(
      (await enviar(tecnicoA, 'PUT', `/api/maquinas/${m.id}/memoria`, { tipo: 'DDR4', x: 1 }))
        .statusCode,
    ).toBe(400);
    expect(
      (await enviar(tecnicoB, 'PUT', `/api/maquinas/${m.id}/memoria`, { tipo: 'DDR4' })).statusCode,
    ).toBe(404);
    expect(
      (await enviar(portal, 'PUT', `/api/maquinas/${m.id}/memoria`, { tipo: 'DDR4' })).statusCode,
    ).toBe(404);
  });
});
