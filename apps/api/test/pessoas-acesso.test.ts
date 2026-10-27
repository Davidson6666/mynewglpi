// "Criar acesso ao portal" on a name of a machine (installer e-mail + one click of the team): the installer may tell an optional e-mail for
// each name; the team turns a name into an invitation of a customer user of THE machine's customer, already released to THE machine's
// unit. Same rules as any invitation. Nothing is created by the installer itself.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { convites, maquinaPessoas, maquinas } from '../src/db/schema.js';
import { AgenteFalso, gerarCodigoImplantacao } from './helpers/agente-falso.js';
import {
  ORIGEM,
  SENHA,
  criarAppTeste,
  entrar,
  get,
  post,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import { criarCliente, criarMaquina, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
let semLink: AppTeste;
beforeAll(async () => {
  const config = { LIMITE_PUBLICO_POR_MIN: 5000, LIMITE_AGENTE_POR_MIN: 5000 };
  t = await criarAppTeste({ config: { ...config, CONVITE_LINK_NA_TELA: 'true' } });
  semLink = await criarAppTeste({ config });
});
afterAll(async () => {
  await t.app.close();
  await semLink.app.close();
  await encerrarConexoes();
});

let a: Awaited<ReturnType<typeof criarCliente>>;
let b: Awaited<ReturnType<typeof criarCliente>>;
let gestor: Cookies;
beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
});

const pedir = (app: AppTeste, cookies: Cookies, url: string, payload: object = {}) =>
  app.app.inject({ method: 'POST', url, cookies, headers: { origin: ORIGEM }, payload });
const pessoasDoBanco = (maquinaId: string) =>
  owner.db.select().from(maquinaPessoas).where(eq(maquinaPessoas.maquinaId, maquinaId));

/** A machine still waiting for approval, as the installer leaves it. */
async function maquinaPendente() {
  const codigo = await gerarCodigoImplantacao(t.app, gestor, a.id);
  const agente = new AgenteFalso(t.app);
  await agente.implantarOuFalhar(codigo, 'PC-RECEPCAO');
  const [m] = await owner.db.select().from(maquinas).where(eq(maquinas.clienteId, a.id));
  return { agente, maquina: m! };
}

describe('o instalador informa o e-mail de cada pessoa (opcional)', () => {
  it('guarda em minúsculas, aceita a pessoa sem e-mail, e o e-mail aparece só para a equipe', async () => {
    const { agente, maquina } = await maquinaPendente();
    const r = await agente.informarPessoas([
      { nome: 'Maria da Silva', setor: 'Financeiro', email: '  Maria.Silva@Teste.LOCAL ' },
      { nome: 'João Souza' },
      { nome: 'Ana Lima', email: '' },
    ]);
    expect(r.statusCode).toBe(200);
    const linhas = await pessoasDoBanco(maquina.id);
    expect(linhas.map((l) => [l.nome, l.email]).sort()).toEqual([
      ['Ana Lima', null],
      ['João Souza', null],
      ['Maria da Silva', 'maria.silva@teste.local'],
    ]);
    const lista = await get(t.app, `/api/maquinas/${maquina.id}/pessoas`, gestor);
    expect(
      lista.json().pessoas.find((p: { nome: string }) => p.nome === 'Maria da Silva').email,
    ).toBe('maria.silva@teste.local');
  });

  it('um e-mail que não é um e-mail recusa a lista inteira, sem gravar nada', async () => {
    const { agente, maquina } = await maquinaPendente();
    for (const email of ['sem-arroba', 'a@b', 'dois@@teste.local', 'com espaco@teste.local']) {
      const r = await agente.informarPessoas([{ nome: 'Maria da Silva', email }]);
      expect(r.statusCode, email).toBe(400);
    }
    expect(await pessoasDoBanco(maquina.id)).toHaveLength(0);
  });

  it('o banco também recusa um e-mail fora do formato (mesmo se a API deixasse passar)', async () => {
    const m = await criarMaquina(a);
    await expect(
      owner.db.insert(maquinaPessoas).values({
        clienteId: a.id,
        maquinaId: m.id,
        nome: 'Maria',
        email: 'Maiuscula@Teste.local',
        informadoPor: 'equipe',
      }),
    ).rejects.toThrow();
  });
});

describe('Criar acesso ao portal', () => {
  /** A normal machine of customer A with a name the team typed (with e-mail). */
  async function maquinaComPessoa(email = 'maria@teste.local') {
    const m = await criarMaquina(a, { nome: 'PC-FINANCEIRO' });
    const r = await pedir(t, gestor, `/api/maquinas/${m.id}/pessoas`, {
      nome: 'Maria da Silva',
      email,
    });
    expect(r.statusCode).toBe(201);
    const [p] = await pessoasDoBanco(m.id);
    return { m, p: p! };
  }

  it('cria o convite do cliente certo, já com a unidade da máquina liberada; quem aceita vê a máquina no portal', async () => {
    const { m, p } = await maquinaComPessoa();
    const r = await pedir(t, gestor, `/api/maquinas/${m.id}/pessoas/${p.id}/acesso`, {
      email: 'maria@teste.local',
    });
    expect(r.statusCode).toBe(201);
    const { link, email } = r.json<{ link: string; email: string }>();
    expect(email).toBe('maria@teste.local');
    expect(t.mailer.enviadas).toHaveLength(0); // link on the screen, nothing e-mailed
    const [c] = await owner.db
      .select()
      .from(convites)
      .where(eq(convites.email, 'maria@teste.local'));
    expect(c).toMatchObject({ clienteId: a.id, unidadeIds: [m.unidadeId] });
    // The name is not linked yet: the team links it once the account exists.
    expect((await pessoasDoBanco(m.id))[0]!.usuarioId).toBeNull();

    const aceitou = await post(t.app, '/api/convites/aceitar', {
      token: link.split('#token=')[1],
      nome: 'Maria da Silva',
      senha: SENHA,
    });
    expect(aceitou.statusCode).toBe(201);
    const cookies = await entrar(t.app, { email: 'maria@teste.local', segredo: null });
    const portal = await get(t.app, '/api/portal/maquinas', cookies);
    expect(portal.json().map((x: { nome: string }) => x.nome)).toContain('PC-FINANCEIRO');
    // And now the account is there to be linked to the name.
    const lista = await get(t.app, `/api/maquinas/${m.id}/pessoas`, gestor);
    expect(lista.json().contas.map((x: { email: string }) => x.email)).toContain(
      'maria@teste.local',
    );
  });

  it('o e-mail do convite é o que a equipe confirmou, não o guardado na lista', async () => {
    const { m, p } = await maquinaComPessoa('errado@teste.local');
    const r = await pedir(t, gestor, `/api/maquinas/${m.id}/pessoas/${p.id}/acesso`, {
      email: 'certo@teste.local',
    });
    expect(r.json().email).toBe('certo@teste.local');
    expect(
      await owner.db.select().from(convites).where(eq(convites.email, 'errado@teste.local')),
    ).toHaveLength(0);
  });

  it('sem a permissão de convidar (técnico) é 403, e nada é criado', async () => {
    const { m, p } = await maquinaComPessoa();
    const tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
    const r = await pedir(t, tecnico, `/api/maquinas/${m.id}/pessoas/${p.id}/acesso`, {
      email: 'maria@teste.local',
    });
    expect(r.statusCode).toBe(403);
    expect(r.body).not.toContain('#token=');
    expect(await owner.db.select().from(convites)).toHaveLength(0);
  });

  it('quem pode convidar mas não vê aquele cliente recebe "não encontrado", igual a uma máquina que não existe', async () => {
    const { m, p } = await maquinaComPessoa();
    const defora = (
      await usuarioLogado(t.app, {
        perfis: ['tecnico'],
        carteira: [b.id],
        individuais: [{ permissao: 'convidar_usuarios', concedida: true }],
      })
    ).cookies;
    const real = await pedir(t, defora, `/api/maquinas/${m.id}/pessoas/${p.id}/acesso`, {
      email: 'x@teste.local',
    });
    const inexistente = await pedir(
      t,
      defora,
      `/api/maquinas/00000000-0000-4000-8000-000000000000/pessoas/${p.id}/acesso`,
      { email: 'x@teste.local' },
    );
    expect(real.statusCode).toBe(404);
    expect(real.body).toBe(inexistente.body);
    expect(await owner.db.select().from(convites)).toHaveLength(0);
  });

  it('o cliente do portal não consegue, e sem login é 401', async () => {
    const { m, p } = await maquinaComPessoa();
    const cliente = (
      await usuarioLogado(t.app, {
        perfis: ['cliente'],
        clientes: [a.id],
        unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
      })
    ).cookies;
    const url = `/api/maquinas/${m.id}/pessoas/${p.id}/acesso`;
    const c = await pedir(t, cliente, url, { email: 'x@teste.local' });
    expect([403, 404]).toContain(c.statusCode);
    expect(c.body).not.toContain('#token=');
    expect((await post(t.app, url, { email: 'x@teste.local' })).statusCode).toBe(401);
  });

  it('a pessoa já ligada a uma conta (409) e o e-mail que já tem conta (409) não geram convite', async () => {
    const { m, p } = await maquinaComPessoa();
    const conta = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    const url = `/api/maquinas/${m.id}/pessoas/${p.id}/acesso`;
    // The e-mail already belongs to an account.
    const jaTem = await pedir(t, gestor, url, { email: conta.usuario.email });
    expect(jaTem.statusCode).toBe(409);
    // The name is already linked.
    const ligar = await t.app.inject({
      method: 'PATCH',
      url: `/api/maquinas/${m.id}/pessoas/${p.id}`,
      cookies: gestor,
      headers: { origin: ORIGEM },
      payload: { usuarioId: conta.usuario.id },
    });
    expect(ligar.statusCode).toBe(200);
    const ligada = await pedir(t, gestor, url, { email: 'nova@teste.local' });
    expect(ligada.statusCode).toBe(409);
    expect(await owner.db.select().from(convites)).toHaveLength(0);
  });

  it('um e-mail inválido é recusado em português', async () => {
    const { m, p } = await maquinaComPessoa();
    const r = await pedir(t, gestor, `/api/maquinas/${m.id}/pessoas/${p.id}/acesso`, {
      email: 'nada',
    });
    expect(r.statusCode).toBe(400);
    expect(r.body).not.toMatch(/Invalid|expected/i);
  });

  it('com o e-mail funcionando (chave desligada), o convite sai por e-mail e a resposta não traz link', async () => {
    const gestorSemLink = (await usuarioLogado(semLink.app, { perfis: ['gestor'] })).cookies;
    const m = await criarMaquina(a, { nome: 'PC-FINANCEIRO' });
    await pedir(semLink, gestorSemLink, `/api/maquinas/${m.id}/pessoas`, {
      nome: 'Maria da Silva',
    });
    const [p] = await pessoasDoBanco(m.id);
    const r = await pedir(semLink, gestorSemLink, `/api/maquinas/${m.id}/pessoas/${p!.id}/acesso`, {
      email: 'maria@teste.local',
    });
    expect(r.statusCode).toBe(201);
    expect(r.json()).not.toHaveProperty('link');
    expect(semLink.mailer.para('maria@teste.local')).toHaveLength(1);
  });
});
