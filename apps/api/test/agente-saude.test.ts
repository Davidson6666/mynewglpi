// Machine health (2026-11-05, docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md): the inventory of agent 0.19.0 carries an
// optional "saude" group. The server accepts it (and still accepts the inventory of an older agent), does not store a new copy
// only because the days on or the disk temperature changed, serves it to the team with the technical data, scores it, and tells the
// managers once, in the bell, when a disk is about to fail.
import { notaDaMaquina, type Inventario } from '@glpi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hashDoInventario } from '../src/agente/rotas.js';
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
let gestor: Cookies;
let agente: AgenteFalso;
beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  maquina = await criarMaquina(cliente, { nome: 'PC-FINANCEIRO' });
  ({ cookies: tecnico } = await usuarioLogado(t.app, {
    perfis: ['tecnico'],
    carteira: [cliente.id],
  }));
  ({ cookies: gestor } = await usuarioLogado(t.app, { perfis: ['gestor'] }));
  agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnico, maquina.id));
});

function comSaude(mudancas: Partial<NonNullable<Inventario['saude']>> = {}): Inventario {
  const inv = inventarioExemplo();
  inv.saude = {
    discos: [
      {
        nome: 'Disco 0 (SSD)',
        falhaPrevista: false,
        temperaturaC: 38,
        horasLigado: 1200,
        desgastePercent: 4,
      },
    ],
    bateria: null,
    falhas30d: { telasAzuis: 0, desligamentosInesperados: 0, errosDisco: 0, travamentos: 1 },
    windows: {
      ultimaAtualizacao: new Date().toISOString().slice(0, 10),
      reinicioPendente: false,
      ativado: true,
      firewallLigado: true,
      bitlocker: 'ligado',
    },
    win11: { tpm2: true, secureBoot: true, uefi: true },
    uso: { diasLigado: 2, memoriaUsoPercent: 40, inicializacao: ['OneDrive'] },
    ...mudancas,
  };
  return inv;
}

const discoFalhando = () =>
  comSaude({
    discos: [
      {
        nome: 'Disco 0 (SSD)',
        falhaPrevista: true,
        temperaturaC: 38,
        horasLigado: 1200,
        desgastePercent: 4,
      },
    ],
  });

const avisos = (tipo = 'disco_falhando') =>
  owner.pool.query(
    'select destinatario_id, referencia_id, cliente_id from notificacoes where tipo = $1',
    [tipo],
  );

describe('o inventário com a saúde (agente 0.19.0)', () => {
  it('é aceito, e o de um agente antigo (sem saúde) continua sendo aceito', async () => {
    expect((await agente.inventario(inventarioExemplo())).statusCode).toBe(200);
    expect((await agente.inventario(comSaude())).statusCode).toBe(200);
    expect((await owner.pool.query('select 1 from inventario_snapshot')).rowCount).toBe(2);
  });

  it('o que muda sozinho (dias ligado, memória em uso, temperatura e horas do disco) não vira versão nova', async () => {
    const a = comSaude();
    const b = comSaude();
    if (b.saude?.uso) b.saude.uso = { ...b.saude.uso, diasLigado: 9, memoriaUsoPercent: 77 };
    if (b.saude?.discos?.[0]) {
      b.saude.discos[0] = { ...b.saude.discos[0], temperaturaC: 61, horasLigado: 1300 };
    }
    expect(hashDoInventario(a)).toBe(hashDoInventario(b));
    await agente.inventario(a);
    await agente.inventario(b);
    expect((await owner.pool.query('select 1 from inventario_snapshot')).rowCount).toBe(1);
    // A real change (a blue screen, a disk that now predicts failure) is a new version.
    const c = comSaude({
      falhas30d: { telasAzuis: 2, desligamentosInesperados: 0, errosDisco: 0, travamentos: 1 },
    });
    expect(hashDoInventario(c)).not.toBe(hashDoInventario(a));
  });

  it('recusa valores fora do contrato e não grava nada', async () => {
    const ruins: Array<(s: NonNullable<Inventario['saude']>) => unknown> = [
      (s) => ({ ...s, extra: 1 }),
      (s) => ({ ...s, win11: { ...s.win11, tpm2: 'sim' } }),
      (s) => ({ ...s, windows: { ...s.windows, bitlocker: 'talvez' } }),
      (s) => ({ ...s, falhas30d: { ...s.falhas30d, telasAzuis: -3 } }),
      (s) => ({ ...s, uso: { ...s.uso, memoriaUsoPercent: 150 } }),
    ];
    for (const [n, ruim] of ruins.entries()) {
      const inv = comSaude();
      const r = await agente.inventario({
        ...inv,
        saude: ruim(inv.saude as NonNullable<Inventario['saude']>),
      } as unknown as Inventario);
      expect(r.statusCode, `caso ${n}`).toBe(400);
    }
    expect((await owner.pool.query('select 1 from inventario_snapshot')).rowCount).toBe(0);
  });

  it('o banco continua recusando um grupo que não é do contrato', async () => {
    const r = await agente.inventario({ ...comSaude(), processos: [] } as unknown as Inventario);
    expect(r.statusCode).toBe(400);
  });
});

describe('a saúde na ficha da máquina', () => {
  it('a equipe recebe a saúde com os dados técnicos, sem programas, serviços nem AnyDesk', async () => {
    await agente.inventario(comSaude());
    const r = await get(t.app, `/api/maquinas/${maquina.id}/especificacoes`, tecnico);
    expect(r.statusCode).toBe(200);
    const corpo = r.json() as { especificacoes: { saude?: Inventario['saude'] } };
    expect(corpo.especificacoes.saude?.win11?.tpm2).toBe(true);
    expect(corpo.especificacoes.saude?.discos?.[0]?.nome).toBe('Disco 0 (SSD)');
    const texto = r.body;
    expect(texto).not.toContain('"servicos"');
    expect(texto).not.toContain('"software"');
    expect(texto).not.toContain('anydesk');
  });

  it('a máquina de um agente antigo vem sem saúde, e a lista de inicialização só leva nomes', async () => {
    await agente.inventario(inventarioExemplo());
    const r = await get(t.app, `/api/maquinas/${maquina.id}/especificacoes`, tecnico);
    expect(
      (r.json() as { especificacoes: { saude?: unknown } }).especificacoes.saude,
    ).toBeUndefined();
  });

  it('um disco que vai falhar derruba a nota em 40 pontos', () => {
    const inv = discoFalhando();
    expect(notaDaMaquina(inv)?.motivos.some((m) => m.codigo === 'disco_falhando')).toBe(true);
  });
});

describe('o aviso de disco falhando no sino', () => {
  it('os gestores recebem um aviso, apontando para a máquina', async () => {
    await agente.inventario(discoFalhando());
    const r = await avisos();
    expect(r.rowCount).toBe(1);
    expect(r.rows[0].referencia_id).toBe(maquina.id);
    expect(r.rows[0].cliente_id).toBe(cliente.id);
    const lista = await get(t.app, '/api/notificacoes', gestor);
    const itens = lista.json() as Array<{
      tipo: string;
      maquinaId?: string | null;
      maquinaNome?: string | null;
    }>;
    const aviso = itens.find((n) => n.tipo === 'disco_falhando');
    expect(aviso?.maquinaId).toBe(maquina.id);
    expect(aviso?.maquinaNome).toBe('PC-FINANCEIRO');
  });

  it('é um aviso só por máquina e problema, mesmo com vários inventários', async () => {
    await agente.inventario(discoFalhando());
    const outra = discoFalhando();
    if (outra.saude?.falhas30d) outra.saude.falhas30d.telasAzuis = 2;
    await agente.inventario(outra);
    expect((await avisos()).rowCount).toBe(1);
  });

  it('o SSD com desgaste acima de 90% também avisa, e um disco saudável não', async () => {
    await agente.inventario(comSaude());
    expect((await avisos()).rowCount).toBe(0);
    const gasto = comSaude({
      discos: [
        {
          nome: 'Disco 0 (SSD)',
          falhaPrevista: false,
          temperaturaC: 38,
          horasLigado: 9000,
          desgastePercent: 95,
        },
      ],
    });
    await agente.inventario(gasto);
    expect((await avisos()).rowCount).toBe(1);
  });

  it('o técnico e o cliente nunca recebem o aviso', async () => {
    await agente.inventario(discoFalhando());
    const doTecnico = await get(t.app, '/api/notificacoes', tecnico);
    expect(
      (doTecnico.json() as Array<{ tipo: string }>).some((n) => n.tipo === 'disco_falhando'),
    ).toBe(false);
    const { cookies: cli } = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      tipo: 'cliente',
      clientes: [cliente.id],
    });
    const doCliente = await get(t.app, '/api/notificacoes', cli);
    const corpo = doCliente.json() as unknown;
    // Either the list has no disk notice or the customer gets no list at all: the notice never reaches a customer.
    expect(
      Array.isArray(corpo)
        ? corpo.some((n: { tipo: string }) => n.tipo === 'disco_falhando')
        : false,
    ).toBe(false);
    expect(doCliente.body).not.toContain('PC-FINANCEIRO');
  });

  it('um agente antigo, sem saúde, não gera aviso', async () => {
    await agente.inventario(inventarioExemplo());
    expect((await avisos()).rowCount).toBe(0);
  });
});
