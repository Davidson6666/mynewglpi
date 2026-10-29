// Stage 5, step 7 (docs/etapa-5.md, "Passo 7"): deployment by customer code. The team generates a secret code for a customer; the
// installer sends it with the name of the computer; the machine is created in that customer and unit, WAITING for the team.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditoria,
  codigosImplantacao,
  eventosMaquina,
  maquinas,
  unidades,
} from '../src/db/schema.js';
import { AgenteFalso, IMPRESSAO_B, gerarCodigoImplantacao } from './helpers/agente-falso.js';
import { criarAppTeste, get, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import { ORIGEM } from './helpers/app.js';
import { criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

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

const maquinasDoCliente = () =>
  owner.db.select().from(maquinas).where(eq(maquinas.clienteId, cliente.id));
const auditorias = async (acao: string) =>
  (await owner.db.select().from(auditoria)).filter((a) => a.acao === acao);

function aprovar(cookies: Cookies, id: string, acao: 'aprovar' | 'recusar' = 'aprovar') {
  return t.app.inject({
    method: 'POST',
    url: `/api/maquinas/${id}/${acao}`,
    payload: {},
    cookies,
    headers: { origin: ORIGEM },
  });
}

describe('o código de implantação', () => {
  it('é gerado na tela do cliente, aparece uma vez no formato IMPL-XXXX-XXXX-XXXX-XXXX e só o hash fica guardado', async () => {
    const r = await t.app.inject({
      method: 'POST',
      url: `/api/clientes/${cliente.id}/implantacao`,
      payload: { dias: 5, limite: 3 },
      cookies: gestor,
      headers: { origin: ORIGEM },
    });
    expect(r.statusCode).toBe(201);
    const { codigo, expiraEm, limite, unidadeNome } = r.json<{
      codigo: string;
      expiraEm: string;
      limite: number;
      unidadeNome: string;
    }>();
    expect(codigo).toMatch(/^IMPL(-[A-HJ-KM-NP-Z2-9]{4}){4}$/);
    expect(limite).toBe(3);
    expect(unidadeNome).toBe('Hospital A - Matriz');
    const dias = (Date.parse(expiraEm) - Date.now()) / 86_400_000;
    expect(dias).toBeGreaterThan(4.9);
    expect(dias).toBeLessThanOrEqual(5);
    const linhas = (await owner.pool.query('select * from codigos_implantacao')).rows;
    expect(linhas).toHaveLength(1);
    expect(JSON.stringify(linhas)).not.toContain(codigo.replaceAll('-', '').slice(4));
    expect(linhas[0].usadas).toBe(0);
    expect(await auditorias('implantacao_codigo_gerado')).toHaveLength(1);
  });

  it('cliente sem unidade ganha a unidade "Principal" sozinho', async () => {
    const vazio = await criarCliente('Sem Unidade');
    await owner.pool.query('delete from unidades where cliente_id = $1', [vazio.id]);
    await gerarCodigoImplantacao(t.app, gestor, vazio.id);
    const us = await owner.db.select().from(unidades).where(eq(unidades.clienteId, vazio.id));
    expect(us.map((u) => u.nome)).toEqual(['Principal']);
  });

  it('unidade de outro cliente é recusada (404) e validade/limite fora da faixa são recusados (400) em português', async () => {
    const outro = await criarCliente('Advocacia B');
    const r1 = await t.app.inject({
      method: 'POST',
      url: `/api/clientes/${cliente.id}/implantacao`,
      payload: { unidadeId: outro.unidadeId },
      cookies: gestor,
      headers: { origin: ORIGEM },
    });
    expect(r1.statusCode).toBe(404);
    for (const ruim of [{ dias: 0 }, { dias: 31 }, { limite: 0 }, { limite: 100001 }, { dias: 2.5 }]) {
      const r = await t.app.inject({
        method: 'POST',
        url: `/api/clientes/${cliente.id}/implantacao`,
        payload: ruim,
        cookies: gestor,
        headers: { origin: ORIGEM },
      });
      expect(r.statusCode).toBe(400);
      expect(r.body).not.toMatch(/Too (small|big)|expected/i);
    }
  });

  it('só quem pode cadastrar máquinas gera, lista e revoga (o técnico não)', async () => {
    const codigo = await gerarCodigoImplantacao(t.app, gestor, cliente.id);
    expect(codigo).toMatch(/^IMPL-/);
    for (const [metodo, url] of [
      ['POST', `/api/clientes/${cliente.id}/implantacao`],
      ['GET', `/api/clientes/${cliente.id}/implantacao`],
    ] as const) {
      const r = await t.app.inject({
        method: metodo,
        url,
        payload: metodo === 'POST' ? {} : undefined,
        cookies: tecnico,
        headers: { origin: ORIGEM },
      });
      expect(r.statusCode).toBe(403);
    }
  });

  it('a lista mostra o uso e o estado, e revogar tira o código de uso', async () => {
    const codigo = await gerarCodigoImplantacao(t.app, gestor, cliente.id, { limite: 1 });
    await new AgenteFalso(t.app).implantarOuFalhar(codigo);
    const lista = (await get(t.app, `/api/clientes/${cliente.id}/implantacao`, gestor)).json<
      { id: string; usadas: number; limite: number; estado: string }[]
    >();
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ usadas: 1, limite: 1, estado: 'esgotado' });
    const outro = await gerarCodigoImplantacao(t.app, gestor, cliente.id);
    const id2 = (
      await owner.db
        .select()
        .from(codigosImplantacao)
        .where(sql`${codigosImplantacao.usadas} = 0`)
    )[0]!.id;
    const rev = await t.app.inject({
      method: 'DELETE',
      url: `/api/implantacao/${id2}`,
      cookies: gestor,
      headers: { origin: ORIGEM },
    });
    expect(rev.json()).toEqual({ revogado: true });
    expect((await new AgenteFalso(t.app, IMPRESSAO_B).implantar(outro)).statusCode).toBe(400);
    expect(await auditorias('implantacao_codigo_revogado')).toHaveLength(1);
    // Revoking twice says "nothing to revoke", not an error.
    expect(
      (
        await t.app.inject({
          method: 'DELETE',
          url: `/api/implantacao/${id2}`,
          cookies: gestor,
          headers: { origin: ORIGEM },
        })
      ).json(),
    ).toEqual({ revogado: false });
  });
});

describe('o instalador', () => {
  it('cria a máquina no cliente e na unidade do código, PENDENTE, e o agente já funciona com o token', async () => {
    const codigo = await gerarCodigoImplantacao(t.app, gestor, cliente.id);
    const agente = new AgenteFalso(t.app);
    const r = await agente.implantar(codigo, '  PC-FINANCEIRO  ');
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ pendente: true, intervaloBatimentoSegundos: 300 });
    agente.token = r.json<{ token: string }>().token;

    const ms = await maquinasDoCliente();
    expect(ms).toHaveLength(1);
    expect(ms[0]).toMatchObject({
      nome: 'PC-FINANCEIRO',
      unidadeId: cliente.unidadeId,
      pendenteAprovacao: true,
      ativo: true,
      statusAgente: 'com_agente',
    });
    expect((await agente.batimento()).statusCode).toBe(200);
    expect((await agente.inventario()).statusCode).toBe(200);

    const tipos = (
      await owner.db.select().from(eventosMaquina).where(eq(eventosMaquina.maquinaId, ms[0]!.id))
    ).map((e) => e.tipo);
    expect(tipos).toEqual(expect.arrayContaining(['maquina_criada', 'instalacao_agente']));
    expect(await auditorias('implantacao_maquina_registrada')).toHaveLength(1);
    expect((await owner.db.select().from(codigosImplantacao))[0]?.usadas).toBe(1);
  });

  it('aceita o código com ou sem o prefixo, com traços ou espaços e em minúsculas', async () => {
    const codigo = await gerarCodigoImplantacao(t.app, gestor, cliente.id, { limite: 5 });
    const solto = codigo.replace('IMPL-', '').replaceAll('-', ' ').toLowerCase();
    for (const [i, forma] of [
      codigo,
      codigo.toLowerCase(),
      solto,
      codigo.replaceAll('-', ''),
    ].entries()) {
      const a = new AgenteFalso(t.app, `${i}`.padStart(64, 'c'));
      expect((await a.implantar(forma, `PC-${i}`)).statusCode).toBe(201);
    }
  });

  it('o nome é limpo: espaços e caracteres de controle saem, o tamanho é limitado e vazio vira "Computador sem nome"', async () => {
    const codigo = await gerarCodigoImplantacao(t.app, gestor, cliente.id, { limite: 5 });
    const casos: [string, string][] = [
      ['PC\u0000-COM\u0007-CONTROLE', 'PC-COM-CONTROLE'],
      ['   ', 'Computador sem nome'],
      ['', 'Computador sem nome'],
      ['N'.repeat(300), 'N'.repeat(120)],
    ];
    for (const [i, [entrada, esperado]] of casos.entries()) {
      const a = new AgenteFalso(t.app, `${i}`.padStart(64, 'd'));
      expect((await a.implantar(codigo, entrada)).statusCode).toBe(201);
      const m = (await maquinasDoCliente()).find((x) => x.nome === esperado);
      expect(m, `nome esperado ${esperado.slice(0, 20)}`).toBeTruthy();
    }
  });

  it('código errado, vencido ou revogado recebem a mesma resposta (400), e 5 erros bloqueiam o endereço (429)', async () => {
    const codigo = await gerarCodigoImplantacao(t.app, gestor, cliente.id);
    const a = new AgenteFalso(t.app);
    const ip = '10.9.9.9';
    for (let i = 0; i < 5; i++) {
      const r = await a.implantar('IMPL-AAAA-BBBB-CCCC-DDDD', 'PC', ip);
      expect(r.statusCode).toBe(400);
      expect(r.json().mensagem).toMatch(/Código inválido ou vencido/);
    }
    // Blocked: even the right code is refused from that address.
    expect((await a.implantar(codigo, 'PC', ip)).statusCode).toBe(429);
    // From another address it still works.
    expect((await a.implantar(codigo, 'PC', '10.9.9.10')).statusCode).toBe(201);
    // Expired.
    await owner.pool.query(
      `update codigos_implantacao set expira_em = now() + interval '1 second', criado_em = now() - interval '1 hour'`,
    );
    await new Promise((r) => setTimeout(r, 1200));
    expect(
      (await new AgenteFalso(t.app, IMPRESSAO_B).implantar(codigo, 'PC', '10.9.9.11')).statusCode,
    ).toBe(400);
  });

  it('o limite de máquinas do código vale (409) e o contador não passa dele', async () => {
    const codigo = await gerarCodigoImplantacao(t.app, gestor, cliente.id, { limite: 2 });
    for (let i = 0; i < 2; i++)
      expect(
        (await new AgenteFalso(t.app, `${i}`.padStart(64, 'e')).implantar(codigo, `PC-${i}`))
          .statusCode,
      ).toBe(201);
    const r = await new AgenteFalso(t.app, 'f'.repeat(64)).implantar(codigo, 'PC-3');
    expect(r.statusCode).toBe(409);
    expect(r.json().mensagem).toMatch(/máquinas que podia/);
    expect(await maquinasDoCliente()).toHaveLength(2);
    expect((await owner.db.select().from(codigosImplantacao))[0]?.usadas).toBe(2);
  });

  it('o mesmo computador instalado de novo reaproveita a máquina (sem duplicar nem gastar o limite) e troca o agente', async () => {
    const codigo = await gerarCodigoImplantacao(t.app, gestor, cliente.id, { limite: 1 });
    const primeiro = new AgenteFalso(t.app);
    await primeiro.implantarOuFalhar(codigo, 'PC-REINSTALADO');
    const segundo = new AgenteFalso(t.app); // same fingerprint
    const r = await segundo.implantar(codigo, 'PC-REINSTALADO');
    expect(r.statusCode).toBe(201);
    segundo.token = r.json<{ token: string }>().token;
    expect(await maquinasDoCliente()).toHaveLength(1);
    expect((await owner.db.select().from(codigosImplantacao))[0]?.usadas).toBe(1);
    // The old agent was replaced: its token stops working, the new one works.
    expect((await primeiro.batimento()).statusCode).toBe(401);
    expect((await segundo.batimento()).statusCode).toBe(200);
    const revogados = (
      await owner.pool.query(`select motivo_revogacao from agentes where revogado_em is not null`)
    ).rows;
    expect(revogados).toEqual([{ motivo_revogacao: 'substituido' }]);
  });

  it('o corpo é estrito: o instalador não pode dizer a que cliente, unidade ou máquina pertence', async () => {
    const codigo = await gerarCodigoImplantacao(t.app, gestor, cliente.id);
    for (const extra of [
      { clienteId: cliente.id },
      { unidadeId: cliente.unidadeId },
      { maquinaId: cliente.id },
      { pendente: false },
    ]) {
      const r = await t.app.inject({
        method: 'POST',
        url: '/api/agente/implantar',
        payload: { codigo, nome: 'PC', impressao: 'a'.repeat(64), versao: '0.5.0', ...extra },
      });
      expect(r.statusCode).toBe(400);
    }
    expect(await maquinasDoCliente()).toHaveLength(0);
  });
});

describe('aprovar e recusar', () => {
  async function pendente(nome = 'PC-NOVO') {
    const codigo = await gerarCodigoImplantacao(t.app, gestor, cliente.id, { limite: 10 });
    const a = new AgenteFalso(
      t.app,
      `${Math.random().toString(16).slice(2)}`.padEnd(64, '0').slice(0, 64),
    );
    await a.implantarOuFalhar(codigo, nome);
    const m = (await maquinasDoCliente()).find((x) => x.nome === nome)!;
    return { a, m };
  }

  it('a lista de pendentes mostra a máquina com cliente e unidade, e o painel de máquinas ativas não a conta', async () => {
    await pendente('PC-A');
    const r = await get(t.app, '/api/maquinas-pendentes', gestor);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual([
      expect.objectContaining({
        nome: 'PC-A',
        clienteNome: 'Hospital A',
        unidadeNome: 'Hospital A - Matriz',
      }),
    ]);
    const lista = (await get(t.app, '/api/clientes', gestor)).json<
      { nome: string; maquinasAtivas: number }[]
    >();
    expect(lista.find((c) => c.nome === 'Hospital A')?.maquinasAtivas).toBe(0);
  });

  it('aprovar tira a pendência, escreve o evento e a auditoria, e a máquina passa a contar', async () => {
    const { m } = await pendente();
    const r = await aprovar(gestor, m.id);
    expect(r.json()).toEqual({ feito: true });
    expect((await maquinasDoCliente())[0]?.pendenteAprovacao).toBe(false);
    const tipos = (
      await owner.db.select().from(eventosMaquina).where(eq(eventosMaquina.maquinaId, m.id))
    ).map((e) => e.tipo);
    expect(tipos).toContain('maquina_aprovada');
    expect(await auditorias('maquina_aprovada')).toHaveLength(1);
    expect((await get(t.app, '/api/maquinas-pendentes', gestor)).json()).toEqual([]);
    const lista = (await get(t.app, '/api/clientes', gestor)).json<
      { nome: string; maquinasAtivas: number }[]
    >();
    expect(lista.find((c) => c.nome === 'Hospital A')?.maquinasAtivas).toBe(1);
    // Approving again does nothing.
    expect((await aprovar(gestor, m.id)).json()).toEqual({ feito: false });
  });

  it('o técnico (sem cadastrar máquinas) não aprova nem recusa', async () => {
    const { m } = await pendente();
    expect((await aprovar(tecnico, m.id)).statusCode).toBe(403);
    expect((await aprovar(tecnico, m.id, 'recusar')).statusCode).toBe(403);
    expect((await maquinasDoCliente())[0]?.pendenteAprovacao).toBe(true);
  });

  it('recusar desativa a máquina, revoga o agente (o token para de valer) e nada é apagado', async () => {
    const { a, m } = await pendente();
    expect((await aprovar(gestor, m.id, 'recusar')).json()).toEqual({ feito: true });
    const depois = (await maquinasDoCliente())[0]!;
    expect(depois).toMatchObject({
      ativo: false,
      pendenteAprovacao: true,
      statusAgente: 'sem_agente',
    });
    expect((await a.batimento()).statusCode).toBe(401);
    const tipos = (
      await owner.db.select().from(eventosMaquina).where(eq(eventosMaquina.maquinaId, m.id))
    ).map((e) => e.tipo);
    expect(tipos).toEqual(expect.arrayContaining(['maquina_recusada', 'maquina_desativada']));
    expect(await auditorias('maquina_recusada')).toHaveLength(1);
    expect((await get(t.app, '/api/maquinas-pendentes', gestor)).json()).toEqual([]);
  });

  it('a ficha e a lista de máquinas dizem que está pendente', async () => {
    const { m } = await pendente();
    const ficha = (await get(t.app, `/api/maquinas/${m.id}`, gestor)).json<{
      pendenteAprovacao: boolean;
    }>();
    expect(ficha.pendenteAprovacao).toBe(true);
    const lista = (await get(t.app, `/api/maquinas?clienteId=${cliente.id}`, gestor)).json<
      { nome: string; pendenteAprovacao: boolean }[]
    >();
    expect(lista.find((x) => x.nome === 'PC-NOVO')?.pendenteAprovacao).toBe(true);
  });
});
