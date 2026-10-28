// MANDATORY isolation tests for the portal of a COMPUTER (docs/acesso-pelo-pc.md): the technical user of a machine sees ONLY its own machine
// and its own tickets, of its own customer and unit; it cannot open a ticket about anything else; it does not appear as a colleague or a user
// of any list, and nobody can edit it as if it were a person. The checks run in the database (the application role, with RLS) and on the API.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  chamados,
  linksPc,
  maquinaPessoas,
  maquinas,
  unidades,
  usuarios,
} from '../src/db/schema.js';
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
let tecnico: Cookies;
let gestor: Cookies;
let pc1: { id: string; usuarioId: string; cookies: Cookies };
let pc2: { id: string; usuarioId: string; cookies: Cookies };
let maquinaOutraUnidade: { id: string };
let maquinaDeB: { id: string };
let unidadeA2: { id: string };

const valido = {
  pessoaInformada: 'Maria da Silva',
  urgencia: 'alta',
  titulo: 'Impressora parada',
  descricao: 'A impressora da recepção não imprime desde hoje cedo e a fila está parada.',
};

async function pcDe(nome: string) {
  const maquina = await criarMaquina(a, { nome });
  const agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, tecnico, maquina.id));
  const r = await agente.linkPc();
  const e = await post(t.app, '/api/pc/entrar', {
    token: r.json<{ url: string }>().url.split('#token=')[1],
  });
  const cookies: Cookies = Object.fromEntries(e.cookies.map((c) => [c.name, c.value]));
  const [u] = await owner.db.select().from(usuarios).where(eq(usuarios.maquinaId, maquina.id));
  return { id: maquina.id, usuarioId: u!.id, cookies };
}

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id, b.id] })).cookies;
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  pc1 = await pcDe('PC-UM');
  pc2 = await pcDe('PC-DOIS'); // same customer, same unit
  const [nova] = await owner.db
    .insert(unidades)
    .values({ clienteId: a.id, nome: 'Filial A2' })
    .returning();
  unidadeA2 = { id: nova!.id };
  maquinaOutraUnidade = await criarMaquina(
    { id: a.id, unidadeId: unidadeA2.id },
    { nome: 'PC-FILIAL' },
  );
  maquinaDeB = await criarMaquina(b, { nome: 'PC-DE-B' });
});

describe('o que o computador enxerga no banco', () => {
  it('só a própria máquina, o próprio cliente e a própria unidade', async () => {
    const ve = (usuarioId: string) =>
      comoApp(usuarioId, async (tx) => ({
        maquinas: (await tx.select({ n: maquinas.nome }).from(maquinas)).map((x) => x.n),
        unidades: (await tx.select({ id: unidades.id }).from(unidades)).map((x) => x.id),
        clientes: (await tx.execute<{ id: string }>(sql`select id from clientes`)).rows.map(
          (x) => x.id,
        ),
      }));
    expect(await ve(pc1.usuarioId)).toEqual({
      maquinas: ['PC-UM'],
      unidades: [a.unidadeId],
      clientes: [a.id],
    });
    expect(await ve(pc2.usuarioId)).toEqual({
      maquinas: ['PC-DOIS'],
      unidades: [a.unidadeId],
      clientes: [a.id],
    });
  });

  it('só os chamados do próprio computador: nem os do outro computador da mesma unidade, nem os de uma pessoa do cliente', async () => {
    const pessoa = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    });
    expect(
      (await post(t.app, '/api/portal/chamados', { ...valido, titulo: 'Do UM' }, pc1.cookies))
        .statusCode,
    ).toBe(201);
    expect(
      (await post(t.app, '/api/portal/chamados', { ...valido, titulo: 'Do DOIS' }, pc2.cookies))
        .statusCode,
    ).toBe(201);
    await criarChamado(a, {
      titulo: 'De uma pessoa',
      solicitanteId: pessoa.usuario.id,
      maquinaId: pc1.id,
    });
    await criarChamado(b, { titulo: 'Do outro cliente' });
    const titulos = (usuarioId: string) =>
      comoApp(usuarioId, async (tx) =>
        (await tx.select({ t: chamados.titulo }).from(chamados)).map((x) => x.t),
      );
    expect(await titulos(pc1.usuarioId)).toEqual(['Do UM']);
    expect(await titulos(pc2.usuarioId)).toEqual(['Do DOIS']);
    // The same through the API: the list, and the ticket of the other computer by its id.
    const lista = await get(t.app, '/api/portal/chamados', pc1.cookies);
    expect(lista.json().map((c: { titulo: string }) => c.titulo)).toEqual(['Do UM']);
    const [doDois] = await owner.db.select().from(chamados).where(eq(chamados.titulo, 'Do DOIS'));
    const direto = await get(t.app, `/api/portal/chamados/${doDois!.id}`, pc1.cookies);
    const inexistente = await get(
      t.app,
      '/api/portal/chamados/00000000-0000-4000-8000-000000000000',
      pc1.cookies,
    );
    expect(direto.statusCode).toBe(404);
    expect(direto.body).toBe(inexistente.body);
  });

  it('não vê as máquinas dos outros pela API do portal, nem pelo identificador', async () => {
    const lista = await get(t.app, '/api/portal/maquinas', pc1.cookies);
    expect(lista.json().map((m: { nome: string }) => m.nome)).toEqual(['PC-UM']);
    for (const alvo of [pc2.id, maquinaOutraUnidade.id, maquinaDeB.id]) {
      const r = await get(t.app, `/api/portal/maquinas/${alvo}`, pc1.cookies);
      expect(r.statusCode, alvo).toBe(404);
    }
    const corpo = JSON.stringify(
      await get(t.app, '/api/portal/formulario-chamado', pc1.cookies).then((r) => r.json()),
    );
    for (const proibido of ['PC-DOIS', 'PC-FILIAL', 'PC-DE-B', 'Advocacia B'])
      expect(corpo).not.toContain(proibido);
  });
});

describe('o que o computador não consegue fazer', () => {
  it('abrir chamado sobre outra máquina, sem máquina, de outra unidade ou de outro cliente: o banco recusa', async () => {
    const tenta = (maquinaId: string | null, unidadeId: string, clienteId: string) =>
      erroDoBanco(
        comoApp(pc1.usuarioId, (tx) =>
          tx.insert(chamados).values({
            clienteId,
            unidadeId,
            maquinaId,
            solicitanteId: pc1.usuarioId,
            titulo: 'Invasão',
            descricao: 'tentativa',
            urgenciaDeclarada: 'media',
            prazoPrimeiroAtendimento: new Date(Date.now() + 3_600_000),
          }),
        ),
      );
    expect(await tenta(pc2.id, a.unidadeId, a.id)).toMatch(/row-level security/i);
    expect(await tenta(null, a.unidadeId, a.id)).toMatch(/row-level security/i);
    expect(await tenta(maquinaOutraUnidade.id, unidadeA2.id, a.id)).toMatch(/row-level security/i);
    expect(await tenta(maquinaDeB.id, b.unidadeId, b.id)).toMatch(/row-level security/i);
    expect(await owner.db.select().from(chamados)).toHaveLength(0);
  });

  it('o pedido de chamado da API também é sempre sobre o próprio computador, mesmo pedindo outro', async () => {
    const r = await post(
      t.app,
      '/api/portal/chamados',
      { ...valido, maquinaId: maquinaDeB.id },
      pc1.cookies,
    );
    expect(r.statusCode).toBe(201);
    const [c] = await owner.db.select().from(chamados);
    expect(c).toMatchObject({
      maquinaId: pc1.id,
      clienteId: a.id,
      unidadeId: a.unidadeId,
      solicitanteId: pc1.usuarioId,
    });
  });

  it('não lê a tabela dos links nem aprende nada dos outros computadores', async () => {
    expect(await erroDoBanco(comoApp(pc1.usuarioId, (tx) => tx.select().from(linksPc)))).toMatch(
      /permission denied/i,
    );
    // A link made for one computer opens that computer and no other: its session speaks only for it.
    const sessao = await get(t.app, '/api/auth/sessao', pc1.cookies);
    expect(sessao.json().maquina.id).toBe(pc1.id);
    expect(sessao.json().maquina.id).not.toBe(pc2.id);
  });

  it('não é chamado como o de uma pessoa: as rotas da equipe respondem 403 e a de gestão do cliente 404', async () => {
    for (const url of [
      '/api/chamados',
      '/api/maquinas',
      '/api/clientes',
      '/api/usuarios',
      '/api/relatorios/sla?de=2026-10-01&ate=2026-10-31',
    ]) {
      expect([403, 404], url).toContain((await get(t.app, url, pc1.cookies)).statusCode);
    }
    const convida = await t.app.inject({
      method: 'POST',
      url: '/api/equipe-cliente/convites',
      cookies: pc1.cookies,
      headers: { origin: ORIGEM },
      payload: { email: 'colega@teste.local', clienteId: a.id, unidadeIds: [a.unidadeId] },
    });
    expect([403, 404]).toContain(convida.statusCode);
  });
});

describe('o computador não aparece como pessoa, e ninguém o edita como se fosse', () => {
  it('não está na lista de usuários, na do cliente, na da equipe do cliente nem nas contas para ligar a um nome', async () => {
    const gestorDoCliente = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
      gestorCliente: true,
    });
    const nomes = (corpo: unknown) => JSON.stringify(corpo);
    expect(nomes((await get(t.app, '/api/usuarios', gestor)).json())).not.toContain('PC-UM');
    expect(nomes((await get(t.app, `/api/clientes/${a.id}`, gestor)).json())).not.toContain(
      'PC-UM',
    );
    expect(
      nomes((await get(t.app, '/api/portal/empresa', gestorDoCliente.cookies)).json()),
    ).not.toContain('PC-UM');
    expect(
      nomes(
        (await get(t.app, `/api/equipe-cliente?clienteId=${a.id}`, gestorDoCliente.cookies)).json(),
      ),
    ).not.toContain('PC-UM');
    const maq = await owner.db.select().from(maquinas).where(eq(maquinas.id, pc1.id));
    const contas = await get(t.app, `/api/maquinas/${maq[0]!.id}/pessoas`, tecnico);
    expect(nomes(contas.json())).not.toContain('PC-UM');
  });

  it('o administrador e o gestor do cliente não conseguem desativar, redefinir nem promover o computador pelo identificador', async () => {
    const admin = (await usuarioLogado(t.app, { perfis: ['admin'] })).cookies;
    const gestorDoCliente = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
      gestorCliente: true,
    });
    const id = pc1.usuarioId;
    for (const [metodo, url, quem] of [
      ['POST', `/api/usuarios/${id}/redefinir-acesso`, admin],
      ['GET', `/api/usuarios/${id}`, admin],
      ['POST', `/api/equipe-cliente/usuarios/${id}/desativar`, gestorDoCliente.cookies],
    ] as const) {
      const r = await t.app.inject({
        method: metodo,
        url,
        cookies: quem,
        headers: { origin: ORIGEM },
        ...(metodo === 'POST' ? { payload: {} } : {}),
      });
      expect([403, 404], `${metodo} ${url}`).toContain(r.statusCode);
    }
    const [u] = await owner.db.select().from(usuarios).where(eq(usuarios.id, id));
    expect(u!.ativo).toBe(true);
  });
});

describe('as telas do computador não vazam nomes nem chamados de outros', () => {
  it('a lista de nomes e a de chamados são só da máquina dele; uma pessoa do cliente não lê nada pelas funções do computador', async () => {
    await owner.db.insert(maquinaPessoas).values([
      { clienteId: a.id, maquinaId: pc1.id, nome: 'Nome do UM', informadoPor: 'equipe' },
      { clienteId: a.id, maquinaId: pc2.id, nome: 'Nome do DOIS', informadoPor: 'equipe' },
    ]);
    await criarChamado(a, { titulo: 'Chamado do UM', maquinaId: pc1.id });
    await criarChamado(a, { titulo: 'Chamado do DOIS', maquinaId: pc2.id });
    await criarChamado(b, { titulo: 'Chamado de B', maquinaId: maquinaDeB.id });
    const eu1 = await get(t.app, '/api/pc/eu', pc1.cookies);
    expect(eu1.json().pessoas.map((p: { nome: string }) => p.nome)).toEqual(['Nome do UM']);
    const chamadosUm = await get(t.app, '/api/pc/chamados', pc1.cookies);
    expect(chamadosUm.json().map((c: { titulo: string }) => c.titulo)).toEqual(['Chamado do UM']);
    for (const proibido of ['Nome do DOIS', 'Chamado do DOIS', 'Chamado de B']) {
      expect(eu1.body + chamadosUm.body).not.toContain(proibido);
    }
    // The same functions answer nothing to a person (even of the same customer and unit) and to nobody.
    const pessoa = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
      gestorCliente: true,
    });
    for (const usuarioId of [pessoa.usuario.id, null]) {
      const vazio = await comoApp(usuarioId, async (tx) => ({
        pessoas: (await tx.execute(sql`select * from pc_pessoas()`)).rows.length,
        chamados: (await tx.execute(sql`select * from pc_chamados_da_maquina()`)).rows.length,
      }));
      expect(vazio).toEqual({ pessoas: 0, chamados: 0 });
    }
  });
});
