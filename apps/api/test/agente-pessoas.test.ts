// Stage 5, step 9, parts 2 and 3 (docs/etapa-5.md, "Passo 9"): who uses each computer. The installer tells the names while the machine
// waits for approval; the team adds, links a name to a portal account of the same customer and removes; the portal says which machines
// are the person's own.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditoria, maquinaPessoas, maquinas } from '../src/db/schema.js';
import { AgenteFalso, IMPRESSAO_B, gerarCodigoImplantacao } from './helpers/agente-falso.js';
import { criarAppTeste, get, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import { ORIGEM } from './helpers/app.js';
import {
  criarCliente,
  criarMaquina,
  criarUsuario,
  encerrarConexoes,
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

let cliente: Awaited<ReturnType<typeof criarCliente>>;
let gestor: Cookies;
let tecnico: Cookies;
beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  tecnico = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [cliente.id] })).cookies;
});

const pessoasDoBanco = (maquinaId: string) =>
  owner.db.select().from(maquinaPessoas).where(eq(maquinaPessoas.maquinaId, maquinaId));

/** A machine that came from the installer and still waits for approval, with its agent. */
async function maquinaPendente(nome = 'PC-RECEPCAO') {
  const codigo = await gerarCodigoImplantacao(t.app, gestor, cliente.id);
  const agente = new AgenteFalso(t.app);
  await agente.implantarOuFalhar(codigo, nome);
  const [m] = await owner.db.select().from(maquinas).where(eq(maquinas.clienteId, cliente.id));
  return { agente, maquina: m! };
}

function pedir(
  cookies: Cookies,
  metodo: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
) {
  return t.app.inject({
    method: metodo,
    url,
    cookies,
    headers: { origin: ORIGEM },
    ...(payload ? { payload } : {}),
  });
}

describe('o instalador informa quem usa o computador', () => {
  it('guarda até 5 nomes com o setor enquanto a máquina aguarda aprovação, limpando espaços e caracteres de controle', async () => {
    const { agente, maquina } = await maquinaPendente();
    const r = await agente.informarPessoas([
      { nome: '  Maria da Silva  ', setor: ' Financeiro ' },
      { nome: 'João\u0000 Souza', setor: '' },
      { nome: 'Ana' },
    ]);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ total: 3 });
    const linhas = await pessoasDoBanco(maquina.id);
    expect(linhas.map((l) => [l.nome, l.setor, l.informadoPor, l.usuarioId]).sort()).toEqual([
      ['Ana', null, 'instalador', null],
      ['João Souza', null, 'instalador', null],
      ['Maria da Silva', 'Financeiro', 'instalador', null],
    ]);
    expect(linhas.every((l) => l.clienteId === cliente.id)).toBe(true);
  });

  it('uma lista vazia (a pessoa apertou Enter) é aceita, e mandar de novo troca a lista anterior do instalador', async () => {
    const { agente, maquina } = await maquinaPendente();
    expect((await agente.informarPessoas([])).json()).toEqual({ total: 0 });
    expect(await pessoasDoBanco(maquina.id)).toHaveLength(0);
    await agente.informarPessoas([{ nome: 'Primeira Lista' }]);
    await agente.informarPessoas([{ nome: 'Segunda Lista' }, { nome: 'Outra Pessoa' }]);
    expect((await pessoasDoBanco(maquina.id)).map((l) => l.nome).sort()).toEqual([
      'Outra Pessoa',
      'Segunda Lista',
    ]);
  });

  it('mandar de novo não apaga o que a equipe já escreveu nem o que já foi ligado a uma conta', async () => {
    const { agente, maquina } = await maquinaPendente();
    await agente.informarPessoas([{ nome: 'Da Instalação' }]);
    await pedir(gestor, 'POST', `/api/maquinas/${maquina.id}/pessoas`, { nome: 'Da Equipe' });
    const conta = (await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [cliente.id] }))
      .usuario;
    const [ligada] = await owner.db
      .insert(maquinaPessoas)
      .values({
        clienteId: cliente.id,
        maquinaId: maquina.id,
        nome: 'Ligada',
        informadoPor: 'instalador',
        usuarioId: conta.id,
        ligadoEm: new Date(),
      })
      .returning();
    await agente.informarPessoas([{ nome: 'Nova Lista' }]);
    const nomes = (await pessoasDoBanco(maquina.id)).map((l) => l.nome).sort();
    expect(nomes).toEqual(['Da Equipe', 'Ligada', 'Nova Lista']);
    expect(ligada).toBeDefined();
  });

  it('recusa mais de 5 nomes e nome ou setor curto ou comprido demais (400, em português), e também formato errado, sem guardar nada', async () => {
    const { agente, maquina } = await maquinaPendente();
    const paraPessoas: unknown[][] = [
      Array.from({ length: 6 }, (_, i) => ({ nome: `Pessoa ${i}` })),
      [{ nome: 'A' }],
      [{ nome: 'x'.repeat(81) }],
      [{ nome: 'Maria', setor: 'y'.repeat(61) }],
    ];
    for (const lista of paraPessoas) {
      const r = await agente.informarPessoas(lista);
      expect(r.statusCode, JSON.stringify(lista).slice(0, 60)).toBe(400);
      expect(r.body).not.toMatch(/Too (small|big)|expected/i);
    }
    // Structure that a person never types (a bug or a forged call): refused all the same.
    for (const lista of [
      [{ nome: 'Maria', extra: 'não pode' }],
      ['Maria'],
      [{ setor: 'Sem nome' }],
    ]) {
      const r = await agente.informarPessoas(lista);
      expect(r.statusCode, JSON.stringify(lista).slice(0, 60)).toBe(400);
    }
    expect(await pessoasDoBanco(maquina.id)).toHaveLength(0);
  });

  it('depois que a equipe aprova a máquina, o instalador não muda mais a lista (409)', async () => {
    const { agente, maquina } = await maquinaPendente();
    await agente.informarPessoas([{ nome: 'Antes Da Aprovação' }]);
    const ap = await pedir(gestor, 'POST', `/api/maquinas/${maquina.id}/aprovar`, {});
    expect(ap.statusCode).toBe(200);
    const r = await agente.informarPessoas([{ nome: 'Depois Da Aprovação' }]);
    expect(r.statusCode).toBe(409);
    expect(r.json<{ erro?: string; mensagem?: string }>()).toBeTruthy();
    expect((await pessoasDoBanco(maquina.id)).map((l) => l.nome)).toEqual(['Antes Da Aprovação']);
  });

  it('sem credencial, com token desconhecido ou de uma cópia (outra impressão) o servidor responde 401 e não guarda nada', async () => {
    const { agente, maquina } = await maquinaPendente();
    const sem = new AgenteFalso(t.app);
    expect((await sem.informarPessoas([{ nome: 'Sem Token' }])).statusCode).toBe(401);
    const falso = new AgenteFalso(t.app);
    falso.token = 'x'.repeat(40);
    expect((await falso.informarPessoas([{ nome: 'Token Falso' }])).statusCode).toBe(401);
    const copia = agente.comoOutraMaquina(IMPRESSAO_B);
    expect((await copia.informarPessoas([{ nome: 'Clone' }])).statusCode).toBe(401);
    expect(await pessoasDoBanco(maquina.id)).toHaveLength(0);
  });
});

describe('a equipe cuida da lista na ficha da máquina', () => {
  it('lista os nomes e só as contas ATIVAS DO MESMO CLIENTE (nunca de outro cliente nem da equipe)', async () => {
    const m = await criarMaquina(cliente);
    const outro = await criarCliente('Advocacia B');
    const daqui = (
      await usuarioLogado(t.app, {
        perfis: ['cliente'],
        clientes: [cliente.id],
        email: 'a@teste.local',
      })
    ).usuario;
    await criarUsuario({ perfis: ['cliente'], clientes: [cliente.id], ativo: false });
    await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [outro.id] });
    const r = await get(t.app, `/api/maquinas/${m.id}/pessoas`, gestor);
    expect(r.statusCode).toBe(200);
    const corpo = r.json<{ pessoas: unknown[]; contas: { id: string; email: string }[] }>();
    expect(corpo.pessoas).toEqual([]);
    expect(corpo.contas.map((c) => c.id)).toEqual([daqui.id]);
  });

  it('adiciona, liga a uma conta do cliente, desliga e remove, e cada mudança vai para a auditoria sem os nomes', async () => {
    const m = await criarMaquina(cliente);
    const conta = (await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [cliente.id] }))
      .usuario;
    const add = await pedir(gestor, 'POST', `/api/maquinas/${m.id}/pessoas`, {
      nome: 'Carlos Pereira',
      setor: 'Recepção',
    });
    expect(add.statusCode).toBe(201);
    const pessoaId = add.json<{ pessoas: { id: string }[] }>().pessoas[0]!.id;

    const lig = await pedir(gestor, 'PATCH', `/api/maquinas/${m.id}/pessoas/${pessoaId}`, {
      usuarioId: conta.id,
    });
    expect(lig.statusCode).toBe(200);
    expect(lig.json<{ pessoas: { usuarioId: string | null }[] }>().pessoas[0]!.usuarioId).toBe(
      conta.id,
    );
    const [linha] = await pessoasDoBanco(m.id);
    expect(linha).toMatchObject({ usuarioId: conta.id, informadoPor: 'equipe' });
    expect(linha!.ligadoPorId).not.toBeNull();
    expect(linha!.ligadoEm).not.toBeNull();

    const des = await pedir(gestor, 'PATCH', `/api/maquinas/${m.id}/pessoas/${pessoaId}`, {
      usuarioId: null,
    });
    expect(des.statusCode).toBe(200);
    const [solta] = await pessoasDoBanco(m.id);
    expect(solta).toMatchObject({ usuarioId: null, ligadoPorId: null, ligadoEm: null });

    expect(
      (await pedir(gestor, 'DELETE', `/api/maquinas/${m.id}/pessoas/${pessoaId}`)).statusCode,
    ).toBe(204);
    expect(await pessoasDoBanco(m.id)).toHaveLength(0);

    const aud = (await owner.db.select().from(auditoria)).filter(
      (a) =>
        a.entidade === 'maquinas' &&
        JSON.stringify(a.detalhes ?? {}).includes('pessoas_da_maquina'),
    );
    expect(aud).toHaveLength(4);
    expect(aud.every((a) => a.acao === 'maquina_alterada' && a.clienteId === cliente.id)).toBe(
      true,
    );
    expect(JSON.stringify(aud)).not.toMatch(/Carlos|Pereira|Recepção/);
  });

  it('recusa em português ligar a conta de OUTRO cliente (422), a mesma conta em duas pessoas (409) e passar de 10 nomes (409)', async () => {
    const m = await criarMaquina(cliente);
    const outro = await criarCliente('Advocacia B');
    const deOutro = (await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [outro.id] }))
      .usuario;
    const daqui = (await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [cliente.id] }))
      .usuario;
    const a = (
      await pedir(gestor, 'POST', `/api/maquinas/${m.id}/pessoas`, { nome: 'Pessoa Um' })
    ).json<{
      pessoas: { id: string }[];
    }>().pessoas[0]!.id;
    const b = (
      await pedir(gestor, 'POST', `/api/maquinas/${m.id}/pessoas`, { nome: 'Pessoa Dois' })
    ).json<{
      pessoas: { id: string }[];
    }>().pessoas[1]!.id;

    const cruzada = await pedir(gestor, 'PATCH', `/api/maquinas/${m.id}/pessoas/${a}`, {
      usuarioId: deOutro.id,
    });
    expect(cruzada.statusCode).toBe(422);
    expect(cruzada.body).toContain('Essa conta não é de um usuário ativo deste cliente.');

    expect(
      (await pedir(gestor, 'PATCH', `/api/maquinas/${m.id}/pessoas/${a}`, { usuarioId: daqui.id }))
        .statusCode,
    ).toBe(200);
    const repetida = await pedir(gestor, 'PATCH', `/api/maquinas/${m.id}/pessoas/${b}`, {
      usuarioId: daqui.id,
    });
    expect(repetida.statusCode).toBe(409);

    for (let i = 3; i <= 10; i++) {
      expect(
        (await pedir(gestor, 'POST', `/api/maquinas/${m.id}/pessoas`, { nome: `Pessoa ${i}` }))
          .statusCode,
      ).toBe(201);
    }
    const onze = await pedir(gestor, 'POST', `/api/maquinas/${m.id}/pessoas`, {
      nome: 'Pessoa Onze',
    });
    expect(onze.statusCode).toBe(409);
    expect(onze.body).toContain('10 pessoas');
    expect(await pessoasDoBanco(m.id)).toHaveLength(10);
  });

  it('o técnico da carteira vê a lista mas não altera (403); técnico fora da carteira recebe o mesmo 404 de qualquer máquina', async () => {
    const m = await criarMaquina(cliente);
    expect((await get(t.app, `/api/maquinas/${m.id}/pessoas`, tecnico)).statusCode).toBe(200);
    expect(
      (await pedir(tecnico, 'POST', `/api/maquinas/${m.id}/pessoas`, { nome: 'Técnico Tenta' }))
        .statusCode,
    ).toBe(403);
    const fora = (await usuarioLogado(t.app, { perfis: ['tecnico'] })).cookies;
    expect((await get(t.app, `/api/maquinas/${m.id}/pessoas`, fora)).statusCode).toBe(404);
    expect(
      (await pedir(fora, 'POST', `/api/maquinas/${m.id}/pessoas`, { nome: 'De Fora' })).statusCode,
    ).toBe(403);
    expect(await pessoasDoBanco(m.id)).toHaveLength(0);
  });

  it('um nome de máquina que não existe ou outra pessoa da lista de outra máquina dá 404', async () => {
    const m1 = await criarMaquina(cliente);
    const m2 = await criarMaquina(cliente);
    const add = await pedir(gestor, 'POST', `/api/maquinas/${m1.id}/pessoas`, {
      nome: 'Da Primeira',
    });
    const id = add.json<{ pessoas: { id: string }[] }>().pessoas[0]!.id;
    expect((await pedir(gestor, 'DELETE', `/api/maquinas/${m2.id}/pessoas/${id}`)).statusCode).toBe(
      404,
    );
    expect(
      (await pedir(gestor, 'PATCH', `/api/maquinas/${m2.id}/pessoas/${id}`, { usuarioId: null }))
        .statusCode,
    ).toBe(404);
    expect(
      (await get(t.app, '/api/maquinas/00000000-0000-4000-8000-000000000000/pessoas', gestor))
        .statusCode,
    ).toBe(404);
    expect(await pessoasDoBanco(m1.id)).toHaveLength(1);
  });
});

describe('o portal diz quais computadores são da própria pessoa', () => {
  it('marca "minha" só nas ligadas à conta de quem está vendo, e coloca essas primeiro', async () => {
    const ma = await criarMaquina(cliente, { nome: 'AAA-PRIMEIRO' });
    const mb = await criarMaquina(cliente, { nome: 'BBB-SEGUNDO' });
    const mc = await criarMaquina(cliente, { nome: 'CCC-TERCEIRO' });
    const eu = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [cliente.id],
      unidades: [{ clienteId: cliente.id, unidadeId: cliente.unidadeId }],
    });
    const colega = await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [cliente.id],
      unidades: [{ clienteId: cliente.id, unidadeId: cliente.unidadeId }],
    });
    const agora = new Date();
    await owner.db.insert(maquinaPessoas).values([
      {
        clienteId: cliente.id,
        maquinaId: mc.id,
        nome: 'Eu',
        informadoPor: 'equipe',
        usuarioId: eu.usuario.id,
        ligadoEm: agora,
      },
      {
        clienteId: cliente.id,
        maquinaId: ma.id,
        nome: 'Colega',
        informadoPor: 'equipe',
        usuarioId: colega.usuario.id,
        ligadoEm: agora,
      },
      { clienteId: cliente.id, maquinaId: mb.id, nome: 'Sem Conta', informadoPor: 'instalador' },
    ]);

    const minhas = (await get(t.app, '/api/portal/maquinas', eu.cookies)).json<
      { id: string; nome: string; minha: boolean }[]
    >();
    expect(minhas.map((x) => [x.nome, x.minha])).toEqual([
      ['CCC-TERCEIRO', true],
      ['AAA-PRIMEIRO', false],
      ['BBB-SEGUNDO', false],
    ]);
    const detalhe = (await get(t.app, `/api/portal/maquinas/${mc.id}`, eu.cookies)).json<{
      minha: boolean;
    }>();
    expect(detalhe.minha).toBe(true);
    const doColega = (await get(t.app, '/api/portal/maquinas', colega.cookies)).json<
      { nome: string; minha: boolean }[]
    >();
    expect(doColega.map((x) => [x.nome, x.minha])).toEqual([
      ['AAA-PRIMEIRO', true],
      ['BBB-SEGUNDO', false],
      ['CCC-TERCEIRO', false],
    ]);
    // Nobody is told who uses the other computers: no name or sector of any person goes out.
    expect(JSON.stringify(minhas)).not.toMatch(/Colega|Sem Conta/);
  });
});
