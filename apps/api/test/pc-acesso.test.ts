// The portal of a COMPUTER (docs/acesso-pelo-pc.md; David, 2026-10-28): the agent asks for a link, the link works once and opens a short
// session of a technical customer user tied to ONE machine. No password, no login, no key file.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditoria,
  chamados,
  linksPc,
  maquinaPessoas,
  maquinas,
  sessoesLogin,
  unidades,
  usuarios,
} from '../src/db/schema.js';
import {
  AgenteFalso,
  IMPRESSAO_B,
  gerarCodigo,
  gerarCodigoImplantacao,
} from './helpers/agente-falso.js';
import {
  criarAppTeste,
  get,
  post,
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

let a: Awaited<ReturnType<typeof criarCliente>>;
let tecnico: Cookies;
let gestor: Cookies;
beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
});

/** An approved machine with its agent (the agent holds the identity of the computer). */
async function maquinaComAgente(nome = 'PC-RECEPCAO') {
  const maquina = await criarMaquina(a, { nome });
  const agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnico, maquina.id));
  return { maquina, agente };
}
const tokenDoLink = (url: string) => url.split('#token=')[1]!;
const entrar = (token: string) => post(t.app, '/api/pc/entrar', { token });
const cookiesDe = (r: Awaited<ReturnType<typeof entrar>>): Cookies =>
  Object.fromEntries(r.cookies.map((c) => [c.name, c.value]));

/** The whole path: the agent asks, the shortcut opens the link, the browser holds the session. */
async function abrirPortalDoPc(agente: AgenteFalso) {
  const r = await agente.linkPc();
  expect(r.statusCode).toBe(200);
  const e = await entrar(tokenDoLink(r.json<{ url: string }>().url));
  expect(e.statusCode).toBe(204);
  return cookiesDe(e);
}

describe('o link que o agente pede', () => {
  it('só o agente de uma máquina aprovada recebe o link; ele vale poucos minutos e leva só um código aleatório', async () => {
    const { maquina, agente } = await maquinaComAgente();
    const r = await agente.linkPc();
    expect(r.statusCode).toBe(200);
    const { url, expiraEm } = r.json<{ url: string; expiraEm: string }>();
    expect(url).toMatch(/^http:\/\/localhost:5173\/pc#token=[A-Za-z0-9_-]{30,}$/);
    for (const proibido of [maquina.id, maquina.nome, a.id, 'Hospital'])
      expect(url).not.toContain(proibido);
    const minutos = (Date.parse(expiraEm) - Date.now()) / 60_000;
    // It lives a little longer than the renewal of the shortcut (the agent renews it every few minutes).
    expect(minutos).toBeGreaterThan(10);
    expect(minutos).toBeLessThanOrEqual(12.1);
    // Only the hash of the secret is kept.
    const [l] = await owner.db.select().from(linksPc);
    expect(JSON.stringify(l)).not.toContain(tokenDoLink(url));
  });

  it('sem credencial, com credencial errada ou com a impressão de outra máquina (cópia de disco) é 401, e a cópia perde o acesso', async () => {
    const { agente } = await maquinaComAgente();
    expect((await new AgenteFalso(t.app).linkPc()).statusCode).toBe(401);
    expect((await agente.linkPc({ authorization: 'Bearer ' + 'x'.repeat(40) })).statusCode).toBe(
      401,
    );
    const copia = new AgenteFalso(t.app, IMPRESSAO_B);
    copia.token = agente.token;
    expect((await copia.linkPc()).statusCode).toBe(401);
    // The original is revoked too (clone detection): it does not get a link either.
    expect((await agente.linkPc()).statusCode).toBe(401);
    expect(await owner.db.select().from(linksPc)).toHaveLength(0);
  });

  it('uma máquina que aguarda a aprovação da equipe não recebe link', async () => {
    const codigo = await gerarCodigoImplantacao(t.app, gestor, a.id);
    const agente = new AgenteFalso(t.app);
    await agente.implantarOuFalhar(codigo, 'PC-NOVO');
    const r = await agente.linkPc();
    expect(r.statusCode).toBe(409);
    expect(r.json().mensagem).toContain('aprovação');
    expect(await owner.db.select().from(linksPc)).toHaveLength(0);
  });

  it('no máximo 30 por hora para a mesma máquina (a renovação do atalho usa 15)', async () => {
    const { agente } = await maquinaComAgente();
    for (let i = 0; i < 30; i++) expect((await agente.linkPc()).statusCode).toBe(200);
    const r = await agente.linkPc();
    expect(r.statusCode).toBe(429);
  });
});

describe('abrir o portal com o link', () => {
  it('o mesmo navegador reabre o link enquanto ele vale; outro navegador, um link desconhecido ou um vencido recebem a mesma recusa, em português', async () => {
    const { agente } = await maquinaComAgente();
    const token = tokenDoLink((await agente.linkPc()).json<{ url: string }>().url);
    const primeira = await entrar(token);
    expect(primeira.statusCode).toBe(204);
    expect(cookiesDe(primeira).glpi_sessao).toBeTruthy();
    const dispositivo = cookiesDe(primeira).glpi_dispositivo;
    expect(dispositivo).toBeTruthy();
    // The person clicks the shortcut again in the same browser: it works (a new session), nothing to wait for.
    const mesmoNavegador = await post(
      t.app,
      '/api/pc/entrar',
      { token },
      { glpi_dispositivo: dispositivo! },
    );
    expect(mesmoNavegador.statusCode).toBe(204);
    expect(cookiesDe(mesmoNavegador).glpi_sessao).toBeTruthy();
    // Another browser (a copy of the file taken elsewhere) is refused, in the same words as an unknown link.
    const outroNavegador = await entrar(token);
    const desconhecido = await entrar('x'.repeat(43));
    expect(outroNavegador.statusCode).toBe(400);
    expect(outroNavegador.body).toBe(desconhecido.body);
    expect(outroNavegador.json().mensagem).toContain('Clique de novo no atalho');
    // Expired: the same answer, even for the browser that used it.
    await owner.db.update(linksPc).set({ expiraEm: new Date(Date.now() - 1000) });
    const vencido = await post(
      t.app,
      '/api/pc/entrar',
      { token },
      { glpi_dispositivo: dispositivo! },
    );
    expect(vencido.statusCode).toBe(400);
    expect(vencido.body).toBe(desconhecido.body);
  });

  it('os links vencidos de um computador são apagados quando ele pede um novo, então a tabela não cresce', async () => {
    const { agente } = await maquinaComAgente();
    await agente.linkPc();
    await agente.linkPc();
    await owner.db.update(linksPc).set({ expiraEm: new Date(Date.now() - 2 * 3_600_000) });
    await agente.linkPc();
    expect(await owner.db.select().from(linksPc)).toHaveLength(1);
  });

  it('a sessão é do computador: cliente, sem senha, presa àquela máquina e à unidade dela, curta, e fica na auditoria', async () => {
    const { maquina, agente } = await maquinaComAgente('PC-FINANCEIRO');
    const cookies = await abrirPortalDoPc(agente);
    const s = await get(t.app, '/api/auth/sessao', cookies);
    expect(s.statusCode).toBe(200);
    expect(s.json()).toMatchObject({
      tipo: 'cliente',
      nome: 'PC-FINANCEIRO',
      maquina: { id: maquina.id, nome: 'PC-FINANCEIRO' },
    });
    expect(s.json().clientes.map((c: { id: string }) => c.id)).toEqual([a.id]);
    const [u] = await owner.db.select().from(usuarios).where(eq(usuarios.maquinaId, maquina.id));
    expect(u).toMatchObject({ tipo: 'cliente', ativo: true, nome: 'PC-FINANCEIRO' });
    expect(u!.email).toMatch(/^pc-[0-9a-f-]{36}@/);
    // It lasts hours, not days.
    const [sessao] = await owner.db
      .select()
      .from(sessoesLogin)
      .where(eq(sessoesLogin.usuarioId, u!.id));
    const horas = (sessao!.expiraEm.getTime() - Date.now()) / 3_600_000;
    expect(horas).toBeGreaterThan(7);
    expect(horas).toBeLessThanOrEqual(8.1);
    const registros = (await owner.db.select().from(auditoria)).filter(
      (x) => x.acao === 'acesso_pc_aberto',
    );
    expect(registros).toHaveLength(1);
    expect(registros[0]).toMatchObject({
      usuarioId: u!.id,
      entidade: 'maquinas',
      entidadeId: maquina.id,
      clienteId: a.id,
    });
    expect(JSON.stringify(registros[0])).not.toMatch(/token/i);
  });

  it('parada por mais de uma hora, a sessão do computador acaba (a de uma pessoa do cliente duraria mais)', async () => {
    const { agente } = await maquinaComAgente();
    const cookies = await abrirPortalDoPc(agente);
    expect((await get(t.app, '/api/auth/sessao', cookies)).statusCode).toBe(200);
    await owner.db
      .update(sessoesLogin)
      .set({ ultimaAtividadeEm: new Date(Date.now() - 90 * 60_000) });
    expect((await get(t.app, '/api/auth/sessao', cookies)).statusCode).toBe(401);
  });
});

describe('o computador não tem senha nem login', () => {
  it('o e-mail técnico não entra por senha nenhuma, e "esqueci a senha" não manda nada', async () => {
    const { maquina, agente } = await maquinaComAgente();
    await abrirPortalDoPc(agente);
    const [u] = await owner.db.select().from(usuarios).where(eq(usuarios.maquinaId, maquina.id));
    for (const senha of ['senha-de-teste-forte-123', '!sem-senha', 'x'.repeat(12)]) {
      const r = await post(t.app, '/api/auth/login', { email: u!.email, senha });
      expect(r.statusCode, senha).toBe(401);
    }
    const antes = t.mailer.enviadas.length;
    await post(t.app, '/api/auth/recuperar-senha', { email: u!.email });
    await new Promise((r) => setTimeout(r, 200));
    expect(t.mailer.enviadas.length).toBe(antes);
  });
});

describe('abrir e ver chamados pelo computador', () => {
  const valido = {
    pessoaInformada: 'Maria da Silva',
    urgencia: 'alta',
    titulo: 'Impressora parada',
    descricao: 'A impressora da recepção não imprime desde hoje cedo e a fila está parada.',
  };

  it('o chamado é sempre sobre o computador, mesmo que o pedido diga outra coisa ou nada, e ele vê só os chamados dele', async () => {
    const { maquina, agente } = await maquinaComAgente('PC-RECEPCAO');
    const outra = await criarMaquina(a, { nome: 'PC-OUTRA' });
    const cookies = await abrirPortalDoPc(agente);
    const semMaquina = await post(t.app, '/api/portal/chamados', valido, cookies);
    expect(semMaquina.statusCode).toBe(201);
    const deOutra = await post(
      t.app,
      '/api/portal/chamados',
      { ...valido, titulo: 'Outro', maquinaId: outra.id },
      cookies,
    );
    expect(deOutra.statusCode).toBe(201);
    const todos = await owner.db.select().from(chamados);
    expect(todos).toHaveLength(2);
    expect(todos.every((c) => c.maquinaId === maquina.id)).toBe(true);
    const lista = await get(t.app, '/api/portal/chamados', cookies);
    expect(
      lista
        .json()
        .map((c: { titulo: string }) => c.titulo)
        .sort(),
    ).toEqual(['Impressora parada', 'Outro']);
  });

  it('o chamado aparece normalmente para a equipe, com o computador como solicitante', async () => {
    const { agente } = await maquinaComAgente('PC-RECEPCAO');
    const cookies = await abrirPortalDoPc(agente);
    await post(t.app, '/api/portal/chamados', valido, cookies);
    const fila = await get(t.app, '/api/chamados', tecnico);
    expect(fila.statusCode).toBe(200);
    expect(JSON.stringify(fila.json())).toContain('PC-RECEPCAO');
  });
});

describe('quando a máquina deixa de valer', () => {
  it('máquina desativada ou agente revogado desliga o acesso na hora; um agente válido liga de novo', async () => {
    const { maquina, agente } = await maquinaComAgente();
    const cookies = await abrirPortalDoPc(agente);
    expect((await get(t.app, '/api/auth/sessao', cookies)).statusCode).toBe(200);
    // The team deactivates the machine.
    await owner.db.update(maquinas).set({ ativo: false }).where(eq(maquinas.id, maquina.id));
    expect((await get(t.app, '/api/auth/sessao', cookies)).statusCode).toBe(401);
    const [u] = await owner.db.select().from(usuarios).where(eq(usuarios.maquinaId, maquina.id));
    expect(u!.ativo).toBe(false);
    // While it is off, the agent gets no link.
    expect((await agente.linkPc()).statusCode).toBe(401);
  });

  it('mudar o computador de unidade leva o acesso junto', async () => {
    const { maquina, agente } = await maquinaComAgente();
    await abrirPortalDoPc(agente);
    const [filial] = await owner.db
      .insert(unidades)
      .values({ clienteId: a.id, nome: 'Filial' })
      .returning();
    await owner.db
      .update(maquinas)
      .set({ unidadeId: filial!.id })
      .where(eq(maquinas.id, maquina.id));
    const [u] = await owner.db.select().from(usuarios).where(eq(usuarios.maquinaId, maquina.id));
    const ligadas = await owner.pool.query<{ unidade_id: string }>(
      `select unidade_id from usuario_cliente_unidades where usuario_id = $1`,
      [u!.id],
    );
    expect(ligadas.rows.map((r) => r.unidade_id)).toEqual([filial!.id]);
  });
});

describe('as telas do computador: quem abre, a lista de nomes, os chamados da máquina e a confirmação', () => {
  const valido = {
    urgencia: 'media',
    titulo: 'Teclado sem resposta',
    descricao: 'Algumas teclas do teclado não respondem desde ontem à tarde.',
  };

  it('o chamado guarda o nome escolhido, marcado como informado no computador; sem nome é recusado; pessoa com conta não pode usar o campo', async () => {
    const { agente } = await maquinaComAgente('PC-RECEPCAO');
    const cookies = await abrirPortalDoPc(agente);
    const sem = await post(t.app, '/api/portal/chamados', valido, cookies);
    expect(sem.statusCode).toBe(400);
    expect(sem.json().campos.pessoaInformada).toContain('quem está abrindo');
    const ok = await post(
      t.app,
      '/api/portal/chamados',
      { ...valido, pessoaInformada: '  Maria da Silva ', contatoRetorno: 'ramal 21' },
      cookies,
    );
    expect(ok.statusCode).toBe(201);
    const [c] = await owner.db.select().from(chamados);
    expect(c).toMatchObject({
      solicitanteNome: 'Maria da Silva (informado no PC-RECEPCAO)',
      contatoRetorno: 'ramal 21',
    });
    // The team sees it as "who asked".
    const detalhe = await get(t.app, `/api/chamados/${c!.id}`, tecnico);
    expect(JSON.stringify(detalhe.json())).toContain('Maria da Silva (informado no PC-RECEPCAO)');
    // A person with an account cannot use the field.
    const pessoa = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    const r = await post(
      t.app,
      '/api/portal/chamados',
      { ...valido, pessoaInformada: 'Fulano' },
      pessoa.cookies,
    );
    expect(r.statusCode).toBe(400);
  });

  it('a lista de nomes traz nome e setor do computador, nunca e-mail, e só para o computador', async () => {
    const { maquina, agente } = await maquinaComAgente('PC-RECEPCAO');
    await owner.db.insert(maquinaPessoas).values([
      {
        clienteId: a.id,
        maquinaId: maquina.id,
        nome: 'Maria da Silva',
        setor: 'Financeiro',
        email: 'maria@teste.local',
        informadoPor: 'equipe',
      },
      { clienteId: a.id, maquinaId: maquina.id, nome: 'Ana Lima', informadoPor: 'instalador' },
    ]);
    const cookies = await abrirPortalDoPc(agente);
    const eu = await get(t.app, '/api/pc/eu', cookies);
    expect(eu.statusCode).toBe(200);
    expect(eu.json()).toMatchObject({
      maquina: { id: maquina.id, nome: 'PC-RECEPCAO' },
      cliente: 'Hospital A',
    });
    expect(
      eu.json().pessoas.map((p: { nome: string; setor: string | null }) => [p.nome, p.setor]),
    ).toEqual([
      ['Ana Lima', null],
      ['Maria da Silva', 'Financeiro'],
    ]);
    expect(eu.body).not.toContain('teste.local');
    // A person of the customer and the team get "not found".
    const pessoa = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    expect((await get(t.app, '/api/pc/eu', pessoa.cookies)).statusCode).toBe(404);
    expect([403, 404]).toContain((await get(t.app, '/api/pc/eu', tecnico)).statusCode);
  });

  it('os chamados da máquina vêm de todas as origens, mas os dos outros só como linha (título, situação, data), sem descrição nem autor', async () => {
    const { maquina, agente } = await maquinaComAgente('PC-RECEPCAO');
    const outra = await criarMaquina(a, { nome: 'PC-OUTRA' });
    const cookies = await abrirPortalDoPc(agente);
    await post(
      t.app,
      '/api/portal/chamados',
      { ...valido, titulo: 'Do computador', pessoaInformada: 'Maria' },
      cookies,
    );
    const pessoa = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    const base = {
      clienteId: a.id,
      unidadeId: a.unidadeId,
      urgenciaDeclarada: 'media' as const,
      prazoPrimeiroAtendimento: new Date(Date.now() + 3_600_000),
    };
    await owner.db.insert(chamados).values([
      {
        ...base,
        maquinaId: maquina.id,
        solicitanteId: pessoa.usuario.id,
        solicitanteNome: 'SEGREDO-AUTOR',
        titulo: 'Aberto por uma pessoa',
        descricao: 'SEGREDO-DESCRICAO',
      },
      {
        ...base,
        maquinaId: maquina.id,
        solicitanteNome: 'SEGREDO-AUTOR',
        titulo: 'Aberto pela equipe',
        descricao: 'SEGREDO-DESCRICAO',
      },
      { ...base, maquinaId: outra.id, titulo: 'De outra máquina', descricao: 'x' },
    ]);
    const r = await get(t.app, '/api/pc/chamados', cookies);
    expect(r.statusCode).toBe(200);
    const linhas: { titulo: string; minha: boolean; numero: string }[] = r.json();
    expect(linhas.map((l) => [l.titulo, l.minha]).sort()).toEqual([
      ['Aberto pela equipe', false],
      ['Aberto por uma pessoa', false],
      ['Do computador', true],
    ]);
    expect(linhas[0]!.numero).toMatch(/^[A-Z0-9-]+-\d+$/);
    for (const proibido of ['SEGREDO-DESCRICAO', 'SEGREDO-AUTOR', 'De outra máquina', 'PC-OUTRA']) {
      expect(r.body).not.toContain(proibido);
    }
    // Only its own ticket opens in full.
    const alheio = linhas.find((l) => !l.minha)!;
    const [doBanco] = await owner.db
      .select()
      .from(chamados)
      .where(eq(chamados.titulo, alheio.titulo));
    expect((await get(t.app, `/api/portal/chamados/${doBanco!.id}`, cookies)).statusCode).toBe(404);
  });

  it('quando o técnico resolve, o computador vê "aguardando confirmação" e pode confirmar (fecha) ou dizer que o problema continua (reabre)', async () => {
    const { agente } = await maquinaComAgente('PC-RECEPCAO');
    const cookies = await abrirPortalDoPc(agente);
    const aberto = async (titulo: string) => {
      const r = await post(
        t.app,
        '/api/portal/chamados',
        { ...valido, titulo, pessoaInformada: 'Maria' },
        cookies,
      );
      const id = r.json<{ id: string }>().id;
      await owner.db
        .update(chamados)
        .set({
          status: 'resolvido',
          resolvidoEm: new Date(),
          prazoConfirmacao: new Date(Date.now() + 3 * 86_400_000),
          resumoSolucao: 'Trocamos o teclado.',
        })
        .where(eq(chamados.id, id));
      return id;
    };
    const um = await aberto('Teclado um');
    const dois = await aberto('Teclado dois');
    const lista = (await get(t.app, '/api/pc/chamados', cookies)).json<
      { titulo: string; aguardandoConfirmacao: boolean }[]
    >();
    expect(lista.every((l) => l.aguardandoConfirmacao)).toBe(true);
    expect([200, 204]).toContain(
      (await post(t.app, `/api/portal/chamados/${um}/confirmar`, {}, cookies)).statusCode,
    );
    const reabrir = await post(
      t.app,
      `/api/portal/chamados/${dois}/reabrir`,
      { descricao: 'O teclado continua falhando depois da troca.' },
      cookies,
    );
    expect([200, 204]).toContain(reabrir.statusCode);
    const [c1] = await owner.db.select().from(chamados).where(eq(chamados.id, um));
    const [c2] = await owner.db.select().from(chamados).where(eq(chamados.id, dois));
    expect(c1!.status).toBe('fechado');
    expect(c2!.status).not.toBe('resolvido');
  });
});
