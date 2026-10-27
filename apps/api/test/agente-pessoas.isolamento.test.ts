// MANDATORY isolation tests for "who uses each computer" (stage 5, step 9, parts 2 and 3; migration 0030). A customer user reads only the
// rows linked to their own account, never the names of the other people, never another customer; nobody but the team writes the list; a
// name is never linked to the account of ANOTHER customer, not even by the owner of the tables; the installer's function touches only the
// machine of its own agent.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgenteFalso, gerarCodigoImplantacao } from './helpers/agente-falso.js';
import { criarAppTeste, get, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
import { ORIGEM } from './helpers/app.js';
import {
  comoApp,
  criarCliente,
  criarMaquina,
  criarUsuario,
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
let maquinaA: Awaited<ReturnType<typeof criarMaquina>>;
let maquinaB: Awaited<ReturnType<typeof criarMaquina>>;
let ana: Awaited<ReturnType<typeof usuarioLogado>>;
let bia: Awaited<ReturnType<typeof usuarioLogado>>;
let bruno: Awaited<ReturnType<typeof usuarioLogado>>;
let gestor: Cookies;

async function ligar(clienteId: string, maquinaId: string, nome: string, usuarioId?: string) {
  await owner.pool.query(
    `insert into maquina_pessoas (cliente_id, maquina_id, nome, informado_por, usuario_id, ligado_em)
     values ($1, $2, $3, 'equipe', $4, case when $4::uuid is null then null else now() end)`,
    [clienteId, maquinaId, nome, usuarioId ?? null],
  );
}

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  maquinaA = await criarMaquina(a, { nome: 'PC-A' });
  maquinaB = await criarMaquina(b, { nome: 'PC-B' });
  const un = (c: typeof a) => [{ clienteId: c.id, unidadeId: c.unidadeId }];
  ana = await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [a.id], unidades: un(a) });
  bia = await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [a.id], unidades: un(a) });
  bruno = await usuarioLogado(t.app, { perfis: ['cliente'], clientes: [b.id], unidades: un(b) });
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  await ligar(a.id, maquinaA.id, 'Ana da Recepção', ana.usuario.id);
  await ligar(a.id, maquinaA.id, 'Bia do Financeiro', bia.usuario.id);
  await ligar(a.id, maquinaA.id, 'Sem Conta Ainda');
  await ligar(b.id, maquinaB.id, 'Bruno do Jurídico', bruno.usuario.id);
});

const linhasVistasPor = (usuarioId: string) =>
  comoApp(
    usuarioId,
    async (tx) => (await tx.execute(sql`select nome from maquina_pessoas order by nome`)).rows,
  );

describe('quem lê a lista', () => {
  it('um usuário do cliente lê SÓ a linha ligada à própria conta: nunca o nome dos outros, nem o de outro cliente', async () => {
    expect(await linhasVistasPor(ana.usuario.id)).toEqual([{ nome: 'Ana da Recepção' }]);
    expect(await linhasVistasPor(bia.usuario.id)).toEqual([{ nome: 'Bia do Financeiro' }]);
    expect(await linhasVistasPor(bruno.usuario.id)).toEqual([{ nome: 'Bruno do Jurídico' }]);
  });

  it('a equipe lê os clientes que enxerga: o gestor tudo, o técnico só a carteira e o técnico fora da carteira nada', async () => {
    const gest = await criarUsuario({ perfis: ['gestor'] });
    const nomes = (await linhasVistasPor(gest.id)).map((l) => l.nome);
    expect(nomes).toHaveLength(4);
    const tec = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    expect((await linhasVistasPor(tec.id)).map((l) => l.nome)).toEqual([
      'Ana da Recepção',
      'Bia do Financeiro',
      'Sem Conta Ainda',
    ]);
    const fora = await criarUsuario({ perfis: ['tecnico'] });
    expect(await linhasVistasPor(fora.id)).toEqual([]);
  });

  it('uma máquina ainda pendente de aprovação some do cliente, e a linha ligada a ela some junto', async () => {
    await owner.pool.query('update maquinas set pendente_aprovacao = true where id = $1', [
      maquinaA.id,
    ]);
    expect(await linhasVistasPor(ana.usuario.id)).toEqual([]);
    // The team still sees it (it must approve the machine and link the names).
    const gest = await criarUsuario({ perfis: ['gestor'] });
    expect((await linhasVistasPor(gest.id)).length).toBeGreaterThan(0);
  });

  it('um usuário da equipe aparece como ligado ao cliente só pelo próprio vínculo: a conta do cliente A não vê o portal do cliente B', async () => {
    const r = await get(t.app, `/api/portal/maquinas/${maquinaB.id}`, ana.cookies);
    expect(r.statusCode).toBe(404);
    const lista = (await get(t.app, '/api/portal/maquinas', ana.cookies)).json<
      { nome: string; minha: boolean }[]
    >();
    expect(lista.map((m) => m.nome)).toEqual(['PC-A']);
    expect(JSON.stringify(lista)).not.toMatch(/Bia|Bruno|Sem Conta/);
  });
});

describe('quem escreve a lista', () => {
  it('o usuário do cliente não insere, não altera e não apaga nada (nem a própria linha)', async () => {
    const proprio = ana.usuario.id;
    const inserir = await erroDoBanco(
      comoApp(proprio, (tx) =>
        tx.execute(sql`insert into maquina_pessoas (cliente_id, maquina_id, nome, informado_por)
                       values (${a.id}, ${maquinaA.id}, 'Eu Mesma', 'equipe')`),
      ),
    );
    expect(inserir).toMatch(/row-level security|permission denied/i);
    await comoApp(proprio, (tx) =>
      tx.execute(sql`update maquina_pessoas set nome = 'Trocado' where usuario_id = ${proprio}`),
    );
    await comoApp(proprio, (tx) =>
      tx.execute(sql`delete from maquina_pessoas where usuario_id = ${proprio}`),
    );
    const restam = (
      await owner.pool.query('select nome from maquina_pessoas order by nome')
    ).rows.map((r) => r.nome);
    expect(restam).toEqual([
      'Ana da Recepção',
      'Bia do Financeiro',
      'Bruno do Jurídico',
      'Sem Conta Ainda',
    ]);
  });

  it('as rotas da equipe não abrem para o usuário do cliente (404, como toda rota da equipe) e a do instalador exige o agente (401)', async () => {
    for (const [metodo, url, payload] of [
      ['GET', `/api/maquinas/${maquinaA.id}/pessoas`, undefined],
      ['POST', `/api/maquinas/${maquinaA.id}/pessoas`, { nome: 'Invasor' }],
    ] as const) {
      const r = await t.app.inject({
        method: metodo,
        url,
        cookies: ana.cookies,
        headers: { origin: ORIGEM },
        ...(payload ? { payload } : {}),
      });
      // The same "not found" any team route gives a customer: it does not even confirm that the machine exists.
      expect(r.statusCode, `${metodo} ${url}`).toBe(404);
      expect(r.body, `${metodo} ${url}`).not.toMatch(/Ana da|Bia do|Bruno|Sem Conta/);
    }
    const sem = await t.app.inject({
      method: 'POST',
      url: '/api/agente/pessoas',
      payload: { pessoas: [{ nome: 'Sem Credencial' }] },
    });
    expect(sem.statusCode).toBe(401);
    const doCliente = await t.app.inject({
      method: 'POST',
      url: '/api/agente/pessoas',
      cookies: ana.cookies,
      headers: { origin: ORIGEM },
      payload: { pessoas: [{ nome: 'Cookie Não Serve' }] },
    });
    expect(doCliente.statusCode).toBe(401);
  });

  it('o aplicativo (glpi_app) não consegue mudar o cliente, a máquina nem a origem de uma linha, nem como gestor', async () => {
    const gest = await criarUsuario({ perfis: ['gestor'] });
    for (const coluna of ['cliente_id', 'maquina_id', 'informado_por', 'criado_em']) {
      const valor =
        coluna === 'cliente_id'
          ? b.id
          : coluna === 'maquina_id'
            ? maquinaB.id
            : coluna === 'criado_em'
              ? '2000-01-01'
              : 'instalador';
      const erro = await erroDoBanco(
        comoApp(gest.id, (tx) =>
          tx.execute(
            sql.raw(
              `update maquina_pessoas set ${coluna} = '${valor}' where nome = 'Sem Conta Ainda'`,
            ),
          ),
        ),
      );
      expect(erro, coluna).toMatch(/permission denied/i);
    }
  });
});

describe('o vínculo com a conta', () => {
  it('uma conta de OUTRO cliente nunca é ligada, nem por quem é dono das tabelas', async () => {
    const erro = await erroDoBanco(
      owner.pool.query(
        `insert into maquina_pessoas (cliente_id, maquina_id, nome, informado_por, usuario_id, ligado_em)
         values ($1, $2, 'Cruzada', 'equipe', $3, now())`,
        [a.id, maquinaA.id, bruno.usuario.id],
      ),
    );
    expect(erro).toContain('pessoa_conta_invalida');
    const equipe = await criarUsuario({ perfis: ['gestor'] });
    const erro2 = await erroDoBanco(
      owner.pool.query(
        `insert into maquina_pessoas (cliente_id, maquina_id, nome, informado_por, usuario_id, ligado_em)
         values ($1, $2, 'Da Equipe', 'equipe', $3, now())`,
        [a.id, maquinaA.id, equipe.id],
      ),
    );
    expect(erro2).toContain('pessoa_conta_invalida');
  });

  it('uma conta desativada não é ligada, e a máquina de um cliente não aceita linha com o código de outro cliente', async () => {
    const velha = await criarUsuario({ perfis: ['cliente'], clientes: [a.id], ativo: false });
    const erro = await erroDoBanco(
      owner.pool.query(
        `insert into maquina_pessoas (cliente_id, maquina_id, nome, informado_por, usuario_id, ligado_em)
         values ($1, $2, 'Desativada', 'equipe', $3, now())`,
        [a.id, maquinaA.id, velha.id],
      ),
    );
    expect(erro).toContain('pessoa_conta_invalida');
    const erro2 = await erroDoBanco(
      owner.pool.query(
        `insert into maquina_pessoas (cliente_id, maquina_id, nome, informado_por) values ($1, $2, 'Mistura', 'equipe')`,
        [b.id, maquinaA.id],
      ),
    );
    expect(erro2).toMatch(/foreign key|violates/i);
  });
});

describe('o instalador', () => {
  it('só mexe na lista da máquina do PRÓPRIO agente: a de outro cliente fica intacta', async () => {
    const codigo = await gerarCodigoImplantacao(t.app, gestor, a.id);
    const agente = new AgenteFalso(t.app);
    await agente.implantarOuFalhar(codigo, 'PC-NOVO');
    expect((await agente.informarPessoas([{ nome: 'Nova Pessoa' }])).statusCode).toBe(200);
    const linhas = (
      await owner.pool.query(
        `select p.nome, p.cliente_id, m.nome as maquina from maquina_pessoas p join maquinas m on m.id = p.maquina_id order by p.nome`,
      )
    ).rows;
    expect(linhas.find((l) => l.nome === 'Nova Pessoa')).toMatchObject({
      cliente_id: a.id,
      maquina: 'PC-NOVO',
    });
    expect(linhas.filter((l) => l.cliente_id === b.id).map((l) => l.nome)).toEqual([
      'Bruno do Jurídico',
    ]);
    expect(linhas.filter((l) => l.maquina === 'PC-A')).toHaveLength(3);
  });

  it('a função do instalador responde NULL para um token desconhecido, sem efeito, e só o aplicativo pode chamá-la', async () => {
    const r = await comoApp(null, (tx) =>
      tx.execute<{ r: number | null }>(
        sql`select agente_informar_pessoas(${'0'.repeat(64)}, ${'1'.repeat(64)}, '[]'::jsonb) as r`,
      ),
    );
    expect(r.rows[0]?.r).toBeNull();
    const privilegios = (
      await owner.pool.query(
        `select has_function_privilege('glpi_app', 'agente_informar_pessoas(text,text,jsonb)', 'EXECUTE') as app,
                has_function_privilege('glpi_sistema', 'agente_informar_pessoas(text,text,jsonb)', 'EXECUTE') as sistema,
                has_function_privilege('public', 'agente_informar_pessoas(text,text,jsonb)', 'EXECUTE') as publico`,
      )
    ).rows[0];
    expect(privilegios).toEqual({ app: true, sistema: false, publico: false });
  });
});
