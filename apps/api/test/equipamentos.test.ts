// Stage 6 (docs/etapa-6.md, "Entrada e saída de equipamento"; D8; critério 15): a piece of customer equipment comes into the store with
// an entry and goes out with an exit; with an entry and no exit it is "in the store's hands" on the manager's dashboard; an exit without
// an entry is refused; nothing is ever deleted or rewritten.
import type { EquipamentoDoChamado, PainelDoGestor } from '@glpi/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { chamados, equipamentosEmprestimo } from '../src/db/schema.js';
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
  encerrarConexoes,
  erroDoBanco,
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

let a: Awaited<ReturnType<typeof criarCliente>>;
let tecnico: Awaited<ReturnType<typeof usuarioLogado>>;
let gestor: Cookies;
let chamado: Awaited<ReturnType<typeof criarChamado>>;
beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  tecnico = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  chamado = await criarChamado(a, { titulo: 'Notebook não liga' });
});

function pedir(cookies: Cookies, url: string, payload: object) {
  return t.app.inject({ method: 'POST', url, cookies, headers: { origin: ORIGEM }, payload });
}

const entrada = (extra: object = {}) => ({
  descricao: 'Notebook Dell, sem carregador',
  entreguePor: 'Maria da Recepção',
  ...extra,
});

async function registrar(extra: object = {}, cookies: Cookies = tecnico.cookies) {
  const r = await pedir(cookies, `/api/chamados/${chamado.id}/equipamentos`, entrada(extra));
  expect(r.statusCode, r.body.slice(0, 300)).toBe(201);
  return r.json<EquipamentoDoChamado>();
}

const painel = async () =>
  (await get(t.app, '/api/painel/gestor', gestor)).json<PainelDoGestor>().equipamentosNaLoja;

describe('a entrada', () => {
  it('registra o equipamento no chamado, com quem entregou e quem recebeu, e ele aparece no chamado e no painel como "em posse da loja"', async () => {
    const maq = await criarMaquina(a, { nome: 'NOTE-07' });
    const e = await registrar({ identificacao: 'SN-123', maquinaId: maq.id });
    expect(e).toMatchObject({
      descricao: 'Notebook Dell, sem carregador',
      identificacao: 'SN-123',
      maquina: 'NOTE-07',
      entregouPor: 'Maria da Recepção',
      recebidoPor: 'Usuário Teste',
      saidaEm: null,
      devolvidoA: null,
    });
    const noChamado = (
      await get(t.app, `/api/chamados/${chamado.id}/equipamentos`, tecnico.cookies)
    ).json<EquipamentoDoChamado[]>();
    expect(noChamado.map((x) => x.id)).toEqual([e.id]);
    const p = await painel();
    expect(p.total).toBe(1);
    expect(p.itens[0]).toMatchObject({
      id: e.id,
      cliente: 'Hospital A',
      chamadoId: chamado.id,
      chamadoNumero: `${a.codigoCliente}-${chamado.numero}`,
    });
    expect(p.itens[0]!.minutosNaLoja).toBeGreaterThanOrEqual(0);
  });

  it('no painel os mais antigos vêm primeiro, com o tempo que já ficaram', async () => {
    // The ledger cannot be rewritten (not even to change the day), so the old piece is written with its old entry date.
    const quem = await owner.pool.query(`select id from usuarios limit 1`);
    await owner.pool.query(
      `insert into equipamentos_emprestimo (cliente_id, chamado_id, descricao, entregue_por, recebido_por_id, entrada_em)
       values ($1, $2, 'Monitor antigo', 'Maria', $3, now() - interval '3 days')`,
      [a.id, chamado.id, quem.rows[0].id],
    );
    await registrar({ descricao: 'Impressora nova' });
    const p = await painel();
    expect(p.itens.map((i) => i.descricao)).toEqual(['Monitor antigo', 'Impressora nova']);
    expect(p.itens[0]!.minutosNaLoja).toBeGreaterThanOrEqual(3 * 24 * 60 - 1);
  });

  it('recusa descrição curta, campo a mais e máquina de outro cliente, em português', async () => {
    for (const ruim of [{ descricao: 'ab' }, { entreguePor: 'x' }, { campoQueNaoExiste: 1 }]) {
      const r = await pedir(
        tecnico.cookies,
        `/api/chamados/${chamado.id}/equipamentos`,
        entrada(ruim),
      );
      expect(r.statusCode, JSON.stringify(ruim)).toBe(400);
      expect(r.body).not.toMatch(/Too (small|big)|expected/i);
    }
    const outro = await criarCliente('Advocacia B');
    const deOutro = await criarMaquina(outro);
    const r = await pedir(
      tecnico.cookies,
      `/api/chamados/${chamado.id}/equipamentos`,
      entrada({ maquinaId: deOutro.id }),
    );
    expect(r.statusCode).toBe(400);
    expect(r.body).toContain('não pertence ao cliente');
  });

  it('um chamado fechado não recebe entrada (409); um chamado que a pessoa não vê é 404', async () => {
    for (const status of ['em_atendimento', 'resolvido', 'fechado'] as const) {
      await owner.db.update(chamados).set({ status }).where(eq(chamados.id, chamado.id));
    }
    const r = await pedir(tecnico.cookies, `/api/chamados/${chamado.id}/equipamentos`, entrada());
    expect(r.statusCode).toBe(409);
    expect(r.body).toContain('fechado');
    const outro = await criarCliente('Advocacia B');
    const doOutro = await criarChamado(outro);
    const fora = await pedir(
      tecnico.cookies,
      `/api/chamados/${doOutro.id}/equipamentos`,
      entrada(),
    );
    expect(fora.statusCode).toBe(404);
    expect(await owner.db.select().from(equipamentosEmprestimo)).toHaveLength(0);
  });
});

describe('a saída', () => {
  it('fecha o mesmo registro com quem recebeu de volta, quem devolveu e o motivo, e o equipamento sai do painel', async () => {
    const e = await registrar();
    const r = await pedir(gestor, `/api/equipamentos/${e.id}/saida`, {
      devolvidoA: 'Maria da Recepção',
      motivo: 'Consertado: trocamos a fonte',
    });
    expect(r.statusCode).toBe(200);
    expect(r.json<EquipamentoDoChamado>()).toMatchObject({
      id: e.id,
      devolvidoA: 'Maria da Recepção',
      motivoDaSaida: 'Consertado: trocamos a fonte',
    });
    expect(r.json<EquipamentoDoChamado>().saidaEm).toBeTruthy();
    expect(r.json<EquipamentoDoChamado>().devolvidoPor).toBe('Usuário Teste');
    expect(await owner.db.select().from(equipamentosEmprestimo)).toHaveLength(1);
    expect((await painel()).total).toBe(0);
  });

  it('a hora da saída é a do banco, e uma segunda saída é recusada (409), sem mudar nada', async () => {
    const e = await registrar();
    const corpo = { devolvidoA: 'Maria', motivo: 'Devolvido ao cliente' };
    const primeira = await pedir(tecnico.cookies, `/api/equipamentos/${e.id}/saida`, corpo);
    expect(
      Math.abs(Date.parse(primeira.json<EquipamentoDoChamado>().saidaEm!) - Date.now()),
    ).toBeLessThan(10_000);
    const segunda = await pedir(tecnico.cookies, `/api/equipamentos/${e.id}/saida`, {
      devolvidoA: 'Outra pessoa',
      motivo: 'Tentando de novo',
    });
    expect(segunda.statusCode).toBe(409);
    const [linha] = await owner.db.select().from(equipamentosEmprestimo);
    expect(linha!.devolvidoA).toBe('Maria');
  });

  it('saída sem entrada não existe: id desconhecido é 404, não há rota de saída solta, e o banco recusa uma linha que já nasce com saída', async () => {
    const r = await pedir(
      tecnico.cookies,
      `/api/equipamentos/00000000-0000-4000-8000-000000000000/saida`,
      {
        devolvidoA: 'Maria',
        motivo: 'Devolvido',
      },
    );
    expect(r.statusCode).toBe(404);
    expect(
      (await pedir(tecnico.cookies, '/api/equipamentos', { devolvidoA: 'Maria' })).statusCode,
    ).toBe(404);
    const { rows } = await owner.pool.query(`select id from usuarios limit 1`);
    const erro = await erroDoBanco(
      owner.pool.query(
        `insert into equipamentos_emprestimo (cliente_id, chamado_id, descricao, entregue_por, recebido_por_id, saida_em, devolvido_a, devolvido_por_id, motivo_da_saida)
         values ($1, $2, 'Notebook', 'Maria', $3, now(), 'Maria', $3, 'x ok')`,
        [a.id, chamado.id, rows[0].id],
      ),
    );
    expect(erro).toContain('equipamento_saida_sem_entrada');
  });

  it('exige o motivo e quem recebeu (400, em português)', async () => {
    const e = await registrar();
    for (const ruim of [
      { devolvidoA: 'Maria' },
      { motivo: 'Devolvido' },
      { devolvidoA: 'M', motivo: 'Devolvido' },
    ]) {
      const r = await pedir(tecnico.cookies, `/api/equipamentos/${e.id}/saida`, ruim);
      expect(r.statusCode, JSON.stringify(ruim)).toBe(400);
    }
    expect(
      (await get(t.app, `/api/chamados/${chamado.id}/equipamentos`, tecnico.cookies)).json<
        EquipamentoDoChamado[]
      >()[0]!.saidaEm,
    ).toBeNull();
  });
});
