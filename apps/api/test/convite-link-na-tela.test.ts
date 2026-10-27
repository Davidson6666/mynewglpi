// Stopgap while there is no mail provider (CONVITE_LINK_NA_TELA): an invitation made by the TEAM is not e-mailed; its link comes back once, to
// who invited. The link is single use, never logged, cancelled by a newer invitation, and the customers' own manager never gets one.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, convites, usuarios } from '../src/db/schema.js';
import { criarAppTeste, post, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import { criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

let t: AppTeste;
let semLink: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({ config: { CONVITE_LINK_NA_TELA: 'true' } });
  semLink = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await semLink.app.close();
  await encerrarConexoes();
});

let a: Awaited<ReturnType<typeof criarCliente>>;
let admin: Cookies;
beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  admin = (await usuarioLogado(t.app, { perfis: ['admin'] })).cookies;
});

const tokenDe = (link: string) => link.split('#token=')[1]!;
const convidar = (cookies: Cookies, email: string, perfil = 'cliente', rota = '/api/usuarios') =>
  post(t.app, rota, { email, perfil, clienteId: perfil === 'cliente' ? a.id : null }, cookies);
const aceitar = (link: string, nome = 'Pessoa Convidada') =>
  post(t.app, '/api/convites/aceitar', {
    token: tokenDe(link),
    nome,
    senha: 'uma frase longa e boa para a senha 2026',
  });

describe('o link na tela', () => {
  it('o admin recebe o link uma vez, nenhum e-mail sai, e o link cria a conta uma única vez', async () => {
    const r = await convidar(admin, 'maria@exemplo.test');
    expect(r.statusCode).toBe(201);
    const { link, email, expiraEm } = r.json<{ link: string; email: string; expiraEm: string }>();
    expect(email).toBe('maria@exemplo.test');
    expect(Date.parse(expiraEm)).toBeGreaterThan(Date.now());
    expect(link).toMatch(/^http:\/\/localhost:5173\/convite#token=[A-Za-z0-9_-]{30,}$/);
    expect(t.mailer.enviadas).toHaveLength(0);

    expect((await aceitar(link)).statusCode).toBe(201);
    const u = (await owner.db.select().from(usuarios)).find(
      (x) => x.email === 'maria@exemplo.test',
    );
    expect(u).toMatchObject({ nome: 'Pessoa Convidada' });
    // Used: the same link does nothing a second time.
    const de_novo = await aceitar(link, 'Outra Pessoa');
    expect(de_novo.statusCode).toBe(400);
    expect(await owner.db.select().from(usuarios)).toHaveLength(2); // the admin and Maria
  });

  it('só o hash do código fica no banco, e o código não aparece em log nem na auditoria', async () => {
    const { link } = (await convidar(admin, 'maria@exemplo.test')).json<{ link: string }>();
    const token = tokenDe(link);
    const [c] = await owner.db.select().from(convites);
    expect(JSON.stringify(c)).not.toContain(token);
    expect(JSON.stringify(await owner.db.select().from(auditoria))).not.toContain(token);
    expect(t.logs.join('\n')).not.toContain(token);
  });

  it('um convite novo para o mesmo e-mail cancela o link anterior', async () => {
    const primeiro = (await convidar(admin, 'maria@exemplo.test')).json<{ link: string }>();
    const segundo = (await convidar(admin, 'maria@exemplo.test')).json<{ link: string }>();
    expect(tokenDe(primeiro.link)).not.toBe(tokenDe(segundo.link));
    expect((await aceitar(primeiro.link)).statusCode).toBe(400);
    expect((await aceitar(segundo.link)).statusCode).toBe(201);
  });

  it('o gestor também recebe o link ao convidar (e não consegue convidar quem tem mais poder que ele)', async () => {
    const gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
    const r = await convidar(gestor, 'cliente@exemplo.test', 'cliente', '/api/convites');
    expect(r.statusCode).toBe(201);
    expect(r.json()).toHaveProperty('link');
    const acima = await convidar(gestor, 'outro-admin@exemplo.test', 'admin', '/api/convites');
    expect(acima.statusCode).toBe(403);
    expect(acima.body).not.toContain('link');
  });

  it('quem não pode convidar não recebe nada, e sem login é 401', async () => {
    const tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
    for (const rota of ['/api/usuarios', '/api/convites']) {
      const r = await convidar(tecnico, 'x@exemplo.test', 'cliente', rota);
      expect(r.statusCode, rota).toBe(403);
      expect(r.body).not.toContain('#token=');
    }
    const cliente = (
      await usuarioLogado(t.app, {
        perfis: ['cliente'],
        clientes: [a.id],
        unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
      })
    ).cookies;
    // A customer user gets the same "not found" as for any team route.
    const doCliente = await convidar(cliente, 'x@exemplo.test');
    expect(doCliente.statusCode).toBe(404);
    expect(doCliente.body).not.toContain('#token=');
    expect(
      (
        await post(t.app, '/api/usuarios', {
          email: 'x@exemplo.test',
          perfil: 'cliente',
          clienteId: a.id,
        })
      ).statusCode,
    ).toBe(401);
  });

  it('o gestor do cliente, que convida um colega, nunca recebe o link: o e-mail continua sendo o caminho', async () => {
    const gestorDoCliente = (
      await usuarioLogado(t.app, {
        perfis: ['cliente'],
        clientes: [a.id],
        unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
        gestorCliente: true,
      })
    ).cookies;
    const r = await post(
      t.app,
      '/api/equipe-cliente/convites',
      { email: 'colega@exemplo.test', clienteId: a.id, unidadeIds: [a.unidadeId] },
      gestorDoCliente,
    );
    expect(r.body).not.toContain('#token=');
    expect(r.body).not.toContain('"link"');
    expect(t.mailer.para('colega@exemplo.test')).toHaveLength(1);
  });
});

describe('com a chave desligada (o normal, com e-mail funcionando)', () => {
  it('o convite sai por e-mail e a resposta não traz link', async () => {
    const adminSemLink = (await usuarioLogado(semLink.app, { perfis: ['admin'] })).cookies;
    const r = await post(
      semLink.app,
      '/api/usuarios',
      { email: 'joao@exemplo.test', perfil: 'cliente', clienteId: a.id },
      adminSemLink,
    );
    expect(r.statusCode).toBe(201);
    expect(r.json()).not.toHaveProperty('link');
    expect(semLink.mailer.para('joao@exemplo.test')).toHaveLength(1);
    expect(semLink.mailer.para('joao@exemplo.test')[0]!.texto).toContain('/convite#token=');
  });
});
