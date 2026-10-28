// The team panel of the portal of a computer (docs/acesso-pelo-pc.md): see whether it is on and when it was last used, switch it off (a lost
// machine, a person who should not open tickets from it) and on again. Switching off ends the session at once and the agent gets no link.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, chamados, linksPc, maquinas } from '../src/db/schema.js';
import { AgenteFalso, gerarCodigo } from './helpers/agente-falso.js';
import {
  ORIGEM,
  criarAppTeste,
  get,
  post,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import {
  comoApp,
  criarCliente,
  criarMaquina,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
} from './helpers/db.js';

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

let a: Awaited<ReturnType<typeof criarCliente>>;
let b: Awaited<ReturnType<typeof criarCliente>>;
let tecnico: Cookies;
let gestor: Cookies;
beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
});

async function maquinaComPortal() {
  const maquina = await criarMaquina(a, { nome: 'PC-RECEPCAO' });
  const agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnico, maquina.id));
  const link = (await agente.linkPc()).json<{ url: string }>().url;
  const e = await post(t.app, '/api/pc/entrar', { token: link.split('#token=')[1] });
  const cookies: Cookies = Object.fromEntries(e.cookies.map((c) => [c.name, c.value]));
  return { maquina, agente, cookies };
}
const painel = (cookies: Cookies, id: string) =>
  get(t.app, `/api/maquinas/${id}/acesso-pc`, cookies);
const acao = (cookies: Cookies, id: string, qual: 'desligar' | 'religar') =>
  t.app.inject({
    method: 'POST',
    url: `/api/maquinas/${id}/acesso-pc/${qual}`,
    cookies,
    headers: { origin: ORIGEM },
    payload: {},
  });

describe('o painel da equipe', () => {
  it('mostra se está ligado, o último uso e quantos chamados o computador abriu', async () => {
    const { maquina, cookies } = await maquinaComPortal();
    await post(
      t.app,
      '/api/portal/chamados',
      {
        urgencia: 'media',
        titulo: 'Impressora parada',
        descricao: 'A impressora da recepção não imprime desde cedo.',
        pessoaInformada: 'Maria',
      },
      cookies,
    );
    const r = await painel(tecnico, maquina.id);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({
      aprovada: true,
      comAgente: true,
      ligado: true,
      desligadoEm: null,
      desligadoPor: null,
      chamadosAbertos: 1,
    });
    expect(Date.now() - Date.parse(r.json().ultimoAcessoEm)).toBeLessThan(60_000);
  });

  it('numa máquina que nunca abriu o portal não há último uso; numa que aguarda aprovação diz que não foi aprovada', async () => {
    const nova = await criarMaquina(a, { nome: 'PC-NOVO' });
    expect((await painel(tecnico, nova.id)).json()).toMatchObject({
      aprovada: true,
      comAgente: false,
      ligado: true,
      ultimoAcessoEm: null,
      chamadosAbertos: 0,
    });
    const pendente = await criarMaquina(a, { nome: 'PC-PENDENTE', pendenteAprovacao: true });
    expect((await painel(tecnico, pendente.id)).json().aprovada).toBe(false);
  });

  it('quem não vê o cliente recebe "não encontrado", igual a uma máquina que não existe; o cliente do portal não entra', async () => {
    const deB = await criarMaquina(b, { nome: 'PC-DE-B' });
    const real = await painel(tecnico, deB.id);
    const inexistente = await painel(tecnico, '00000000-0000-4000-8000-000000000000');
    expect(real.statusCode).toBe(404);
    expect(real.body).toBe(inexistente.body);
    const cliente = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    const m = await criarMaquina(a);
    expect([403, 404]).toContain((await painel(cliente.cookies, m.id)).statusCode);
    expect([403, 404]).toContain((await acao(cliente.cookies, m.id, 'desligar')).statusCode);
    expect((await get(t.app, `/api/maquinas/${m.id}/acesso-pc`)).statusCode).toBe(401);
  });
});

describe('desligar e religar', () => {
  it('desligar encerra a sessão na hora, o agente não recebe mais link (409) e o link ainda não usado morre', async () => {
    const { maquina, agente, cookies } = await maquinaComPortal();
    const guardado = (await agente.linkPc()).json<{ url: string }>().url;
    expect((await get(t.app, '/api/auth/sessao', cookies)).statusCode).toBe(200);

    expect((await acao(tecnico, maquina.id, 'desligar')).statusCode).toBe(204);
    expect((await get(t.app, '/api/auth/sessao', cookies)).statusCode).toBe(401);
    const sem = await agente.linkPc();
    expect(sem.statusCode).toBe(409);
    expect(sem.json().mensagem).toContain('desligado pela equipe');
    const usar = await post(t.app, '/api/pc/entrar', { token: guardado.split('#token=')[1] });
    expect(usar.statusCode).toBe(400);
    expect(await owner.db.select().from(linksPc)).toHaveLength(0);
    const r = await painel(gestor, maquina.id);
    expect(r.json()).toMatchObject({ ligado: false });
    expect(r.json().desligadoPor).toBeTruthy();
    expect(r.json().desligadoEm).toBeTruthy();
  });

  it('religar volta tudo: o próximo link do agente funciona e abre o portal de novo', async () => {
    const { maquina, agente } = await maquinaComPortal();
    await acao(gestor, maquina.id, 'desligar');
    expect((await acao(gestor, maquina.id, 'religar')).statusCode).toBe(204);
    expect((await painel(gestor, maquina.id)).json().ligado).toBe(true);
    const link = await agente.linkPc();
    expect(link.statusCode).toBe(200);
    const e = await post(t.app, '/api/pc/entrar', {
      token: link.json<{ url: string }>().url.split('#token=')[1],
    });
    expect(e.statusCode).toBe(204);
  });

  it('as duas ações ficam na auditoria como mudança da máquina, sem nada do portal', async () => {
    const { maquina } = await maquinaComPortal();
    await acao(tecnico, maquina.id, 'desligar');
    await acao(tecnico, maquina.id, 'religar');
    const registros = (await owner.db.select().from(auditoria)).filter(
      (x) => x.acao === 'maquina_alterada' && x.entidadeId === maquina.id,
    );
    expect(registros).toHaveLength(2);
    for (const x of registros) {
      expect(x.clienteId).toBe(a.id);
      expect(x.detalhes).toEqual({ alteracoes: [{ campo: 'acesso_pc', alterado: true }] });
    }
  });

  it('só quem pode editar máquinas daquele cliente; o resto recebe "não encontrado" e nada muda', async () => {
    const { maquina, cookies } = await maquinaComPortal();
    const defora = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [b.id] })).cookies;
    const r = await acao(defora, maquina.id, 'desligar');
    const inexistente = await acao(defora, '00000000-0000-4000-8000-000000000000', 'desligar');
    expect(r.statusCode).toBe(404);
    expect(r.body).toBe(inexistente.body);
    // The computer itself cannot switch itself (or anything) off.
    expect([403, 404]).toContain((await acao(cookies, maquina.id, 'desligar')).statusCode);
    expect(
      (await owner.db.select().from(maquinas).where(eq(maquinas.id, maquina.id)))[0]!
        .acessoPcRevogadoEm,
    ).toBeNull();
    expect((await get(t.app, '/api/auth/sessao', cookies)).statusCode).toBe(200);
  });

  it('a aplicação não escreve as colunas do portal do computador, nem a equipe por consulta direta', async () => {
    const { maquina } = await maquinaComPortal();
    const gestorUsuario = await usuarioLogado(t.app, { perfis: ['gestor'] });
    for (const coluna of [
      'acesso_pc_revogado_em = now()',
      'ultimo_acesso_pc_em = now()',
      `acesso_pc_revogado_por_id = '${gestorUsuario.usuario.id}'`,
    ]) {
      const erro = await erroDoBanco(
        comoApp(gestorUsuario.usuario.id, (tx) =>
          tx.execute(sql.raw(`update maquinas set ${coluna} where id = '${maquina.id}'`)),
        ),
      );
      expect(erro, coluna).toMatch(/somente_leitura|permission denied|syntax/i);
    }
    expect(
      (await owner.db.select().from(maquinas).where(eq(maquinas.id, maquina.id)))[0]!
        .acessoPcRevogadoEm,
    ).toBeNull();
  });
});

describe('na ficha do chamado', () => {
  it('a equipe vê que o nome foi informado no computador; um chamado de pessoa com conta não tem a marca', async () => {
    const { cookies } = await maquinaComPortal();
    await post(
      t.app,
      '/api/portal/chamados',
      {
        urgencia: 'media',
        titulo: 'Teclado sem resposta',
        descricao: 'Algumas teclas não respondem desde ontem à tarde.',
        pessoaInformada: 'Maria da Silva',
      },
      cookies,
    );
    const pessoa = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    await post(
      t.app,
      '/api/portal/chamados',
      {
        urgencia: 'media',
        titulo: 'Mouse falhando',
        descricao: 'O mouse trava de vez em quando no escritório.',
      },
      pessoa.cookies,
    );
    const todos = await owner.db.select().from(chamados);
    const doPc = todos.find((c) => c.titulo === 'Teclado sem resposta')!;
    const dePessoa = todos.find((c) => c.titulo === 'Mouse falhando')!;
    expect((await get(t.app, `/api/chamados/${doPc.id}`, tecnico)).json().viaComputador).toBe(true);
    expect((await get(t.app, `/api/chamados/${dePessoa.id}`, tecnico)).json().viaComputador).toBe(
      false,
    );
  });
});
