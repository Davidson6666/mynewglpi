// MANDATORY isolation tests for the knowledge base (stage 6): a customer reads only public articles; an internal article or one of
// another customer never reaches them; the team sees the articles of its own customers and the generic ones; nothing is deleted and the
// versions can be neither changed nor removed (critério 11); only who may publish makes an article public.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { criarAppTeste, type AppTeste } from './helpers/app.js';
import {
  comoApp,
  criarCliente,
  criarUsuario,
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
let b: Awaited<ReturnType<typeof criarCliente>>;
let autor: Awaited<ReturnType<typeof criarUsuario>>;
const ids: Record<string, string> = {};

async function inserir(
  nome: string,
  extra: { clienteId?: string; publico?: boolean; arquivado?: boolean } = {},
) {
  const r = await owner.pool.query<{ id: string }>(
    `insert into artigos (titulo, corpo, visibilidade, responsavel_id, cliente_id, arquivado, revisado_em, revisado_por_id, publicado_em)
     values ($1, 'texto', $2::visibilidade_artigo, $3, $4, $5, now(), $3, case when $2::text = 'publico' then now() end) returning id`,
    [
      nome,
      extra.publico ? 'publico' : 'interno',
      autor.id,
      extra.clienteId ?? null,
      extra.arquivado ?? false,
    ],
  );
  ids[nome] = r.rows[0]!.id;
}

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  autor = await criarUsuario({ perfis: ['gestor'] });
  await inserir('Publico generico', { publico: true });
  await inserir('Publico arquivado', { publico: true, arquivado: true });
  await inserir('Interno generico');
  await inserir('Interno do A', { clienteId: a.id });
  await inserir('Interno do B', { clienteId: b.id });
});

const titulos = (usuarioId: string) =>
  comoApp(usuarioId, async (tx) =>
    (
      await tx.execute<{ titulo: string }>(sql`select titulo from artigos order by titulo`)
    ).rows.map((r) => r.titulo),
  );

const clienteDoA = () =>
  criarUsuario({
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
  });

describe('quem lê', () => {
  it('um usuário do cliente lê SÓ o artigo público que não está arquivado (nenhum interno, nem o do próprio cliente)', async () => {
    const c = await clienteDoA();
    expect(await titulos(c.id)).toEqual(['Publico generico']);
    // Not even by id.
    const porId = await comoApp(c.id, (tx) =>
      tx.execute(sql`select 1 from artigos where id = ${ids['Interno generico']!}`),
    );
    expect(porId.rows).toHaveLength(0);
  });

  it('o técnico lê os genéricos e os dos clientes da carteira, nunca os de outro cliente; sem carteira, só os genéricos', async () => {
    const doA = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    expect(await titulos(doA.id)).toEqual([
      'Interno do A',
      'Interno generico',
      'Publico arquivado',
      'Publico generico',
    ]);
    const semCarteira = await criarUsuario({ perfis: ['tecnico'] });
    expect(await titulos(semCarteira.id)).toEqual([
      'Interno generico',
      'Publico arquivado',
      'Publico generico',
    ]);
    const gestor = await criarUsuario({ perfis: ['gestor'] });
    expect((await titulos(gestor.id)).length).toBe(5);
  });

  it('as versões só aparecem para a equipe, e só as dos artigos que ela enxerga', async () => {
    await owner.pool.query(`update artigos set corpo = 'texto novo' where id = $1`, [
      ids['Interno do B']!,
    ]);
    await owner.pool.query(`update artigos set corpo = 'texto novo' where id = $1`, [
      ids['Interno do A']!,
    ]);
    const versoes = (usuarioId: string) =>
      comoApp(
        usuarioId,
        async (tx) => (await tx.execute(sql`select 1 from artigo_versoes`)).rows.length,
      );
    const doA = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    expect(await versoes(doA.id)).toBe(1);
    const c = await clienteDoA();
    expect(await versoes(c.id)).toBe(0);
  });
});

describe('quem escreve e o que nunca se apaga', () => {
  it('o cliente não insere, não altera e não apaga artigo', async () => {
    const c = await clienteDoA();
    const inserir1 = await erroDoBanco(
      comoApp(c.id, (tx) =>
        tx.execute(sql`insert into artigos (titulo, responsavel_id) values ('Invasor', ${c.id})`),
      ),
    );
    expect(inserir1).toMatch(/row-level security|permission denied/i);
    await comoApp(c.id, (tx) => tx.execute(sql`update artigos set titulo = 'Trocado'`));
    expect(await erroDoBanco(comoApp(c.id, (tx) => tx.execute(sql`delete from artigos`)))).toMatch(
      /permission denied/i,
    );
    const todos = (await owner.pool.query(`select titulo from artigos order by titulo`)).rows.map(
      (r) => r.titulo,
    );
    expect(todos).toHaveLength(5);
    expect(todos).not.toContain('Trocado');
  });

  it('ninguém apaga um artigo (nem o técnico, nem o gestor) e ninguém muda ou apaga uma versão (nem o dono das tabelas)', async () => {
    await owner.pool.query(`update artigos set corpo = 'texto novo' where id = $1`, [
      ids['Interno generico']!,
    ]);
    for (const perfil of ['tecnico', 'gestor', 'admin'] as const) {
      const u = await criarUsuario({ perfis: [perfil] });
      expect(
        await erroDoBanco(comoApp(u.id, (tx) => tx.execute(sql`delete from artigos`))),
        perfil,
      ).toMatch(/permission denied/i);
      for (const comando of [
        sql`update artigo_versoes set titulo = 'x'`,
        sql`delete from artigo_versoes`,
        sql`insert into artigo_versoes (artigo_id, versao, titulo, corpo) values (${ids['Interno generico']!}, 9, 'x', 'y')`,
      ]) {
        expect(await erroDoBanco(comoApp(u.id, (tx) => tx.execute(comando))), perfil).toMatch(
          /permission denied/i,
        );
      }
    }
    expect(await erroDoBanco(owner.pool.query(`update artigo_versoes set titulo = 'x'`))).toContain(
      'artigo_versao_imutavel',
    );
    expect(await erroDoBanco(owner.pool.query(`delete from artigo_versoes`))).toContain(
      'artigo_versao_imutavel',
    );
    expect((await owner.pool.query(`select 1 from artigo_versoes`)).rows).toHaveLength(1);
  });

  it('só quem tem "publicar artigos" torna um artigo público, mesmo falando direto com o banco', async () => {
    const tecnico = await criarUsuario({ perfis: ['tecnico'] });
    const publicar = (usuarioId: string) =>
      comoApp(usuarioId, (tx) =>
        tx.execute(sql`update artigos set visibilidade = 'publico', revisado_em = now(),
                       revisado_por_id = ${usuarioId}, publicado_em = now()
                       where id = ${ids['Interno generico']!}`),
      );
    expect(await erroDoBanco(publicar(tecnico.id))).toContain('artigo_publico_exige_permissao');
    const gestor = await criarUsuario({ perfis: ['gestor'] });
    await publicar(gestor.id);
    const r = await owner.pool.query(`select visibilidade from artigos where id = $1`, [
      ids['Interno generico']!,
    ]);
    expect(r.rows[0].visibilidade).toBe('publico');
  });

  it('um artigo público tem de ser genérico e revisado: o banco recusa de outro jeito', async () => {
    const erro = await erroDoBanco(
      owner.pool.query(
        `update artigos set visibilidade = 'publico', publicado_em = now() where id = $1`,
        [ids['Interno do A']!],
      ),
    );
    expect(erro).toMatch(/artigos_publico_generico_e_revisado/);
  });
});
