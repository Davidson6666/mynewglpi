// The packages of tweaks at the database (2026-12-04, migration 0072; docs/superpowers/specs/2026-12-04-lote-de-ajustes-design.md): a named,
// ordered list of tweaks of the catalog. Who may save and delete, what the functions refuse, who reads which package, and the audit.
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { comoApp, criarCliente, criarUsuario, encerrarConexoes, erroDoBanco, limparBanco, owner } from './helpers/db.js';

afterAll(encerrarConexoes);

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let gestor: string;
let tecnico: string;

const salvar = (usuario: string, p: { id?: string | null; cliente?: string | null; nome?: string; ajustes?: string[] }) =>
  comoApp(usuario, async (tx) => {
    const r = await tx.execute<{ id: string }>(
      sql`select pacote_ajustes_salvar(${p.id ?? null}::uuid, ${p.cliente ?? null}::uuid, ${p.nome ?? 'Padrão hospital'}, ${JSON.stringify(p.ajustes ?? ['tema_escuro'])}::jsonb) as id`,
    );
    return r.rows[0]!.id;
  });
const apagar = (usuario: string, id: string) => comoApp(usuario, (tx) => tx.execute(sql`select pacote_ajustes_apagar(${id}::uuid)`));
const itens = async (id: string) =>
  (await owner.db.execute<{ ajuste_id: string }>(sql`select ajuste_id from pacote_ajustes_itens where pacote_id = ${id}::uuid order by posicao`)).rows.map(
    (r) => r.ajuste_id,
  );
const auditorias = async (acao: string) =>
  (await owner.db.execute<{ detalhes: { recurso?: string } }>(sql`select detalhes from auditoria where acao = ${acao}::acao_auditoria`)).rows;

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Escritório B');
  gestor = (await criarUsuario({ perfis: ['gestor'] })).id;
  tecnico = (await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] })).id;
});

describe('pacote_ajustes_salvar', () => {
  it('creates a package and keeps the order of the tweaks', async () => {
    const id = await salvar(gestor, { ajustes: ['tema_escuro', 'indexacao_desligar', 'hibernacao_desligar'] });
    expect(await itens(id)).toEqual(['tema_escuro', 'indexacao_desligar', 'hibernacao_desligar']);
  });

  it('replaces the whole list when it edits a package', async () => {
    const id = await salvar(gestor, { ajustes: ['tema_escuro', 'indexacao_desligar'] });
    await salvar(gestor, { id, nome: 'Renomeado', ajustes: ['hibernacao_desligar', 'tema_escuro'] });
    expect(await itens(id)).toEqual(['hibernacao_desligar', 'tema_escuro']);
    const nome = (await owner.db.execute<{ nome: string }>(sql`select nome from pacotes_de_ajustes where id = ${id}::uuid`)).rows[0]!.nome;
    expect(nome).toBe('Renomeado');
  });

  it('refuses a technician, who cannot apply tweaks', async () => {
    expect(await erroDoBanco(salvar(tecnico, { cliente: a.id }))).toContain('sem_permissao');
  });

  it('refuses a tweak outside the catalog, an empty list and a repeated tweak', async () => {
    expect(await erroDoBanco(salvar(gestor, { ajustes: ['nao_existe'] }))).toContain('ajuste_fora_do_catalogo');
    expect(await erroDoBanco(salvar(gestor, { ajustes: [] }))).toContain('pacote_invalido');
    expect(await erroDoBanco(salvar(gestor, { ajustes: ['tema_escuro', 'tema_escuro'] }))).toContain('pacote_invalido');
  });

  it('refuses an empty name and a name that is too long', async () => {
    expect(await erroDoBanco(salvar(gestor, { nome: '   ' }))).toContain('pacote_invalido');
    expect(await erroDoBanco(salvar(gestor, { nome: 'x'.repeat(81) }))).toContain('pacote_invalido');
  });

  it('refuses editing a package that does not exist', async () => {
    expect(await erroDoBanco(salvar(gestor, { id: '00000000-0000-4000-8000-000000000001' }))).toContain('pacote_inexistente');
  });

  it('audits the save with the name in "recurso" and nothing else of the customer', async () => {
    await salvar(gestor, { cliente: a.id, nome: 'Padrão hospital' });
    const aud = await auditorias('pacote_ajustes_salvo');
    expect(aud).toHaveLength(1);
    expect(aud[0]?.detalhes.recurso).toContain('Padrão hospital');
  });
});

describe('pacote_ajustes_apagar', () => {
  it('deletes the package and its items, and audits it', async () => {
    const id = await salvar(gestor, {});
    await apagar(gestor, id);
    expect(await itens(id)).toEqual([]);
    expect((await owner.db.execute(sql`select 1 from pacotes_de_ajustes where id = ${id}::uuid`)).rows).toHaveLength(0);
    expect(await auditorias('pacote_ajustes_apagado')).toHaveLength(1);
  });

  it('refuses a technician and an unknown package', async () => {
    const id = await salvar(gestor, {});
    expect(await erroDoBanco(apagar(tecnico, id))).toContain('sem_permissao');
    expect(await erroDoBanco(apagar(gestor, '00000000-0000-4000-8000-000000000001'))).toContain('pacote_inexistente');
  });
});

describe('who reads the packages', () => {
  it('lets a technician read the general packages and the ones of the customers of the portfolio, never the others', async () => {
    const geral = await salvar(gestor, { nome: 'Geral' });
    const deA = await salvar(gestor, { cliente: a.id, nome: 'De A' });
    const deB = await salvar(gestor, { cliente: b.id, nome: 'De B' });
    const vistos = await comoApp(tecnico, async (tx) => (await tx.execute<{ id: string }>(sql`select id from pacotes_de_ajustes`)).rows.map((r) => r.id));
    expect(vistos.sort()).toEqual([geral, deA].sort());
    expect(vistos).not.toContain(deB);
    const itensVistos = await comoApp(tecnico, async (tx) => (await tx.execute<{ pacote_id: string }>(sql`select pacote_id from pacote_ajustes_itens`)).rows.map((r) => r.pacote_id));
    expect(itensVistos).not.toContain(deB);
  });

  it('hides the packages from a customer user', async () => {
    await salvar(gestor, { cliente: a.id });
    const cliente = (await criarUsuario({ perfis: ['cliente'], clientes: [a.id], unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }] })).id;
    const vistos = await comoApp(cliente, async (tx) => (await tx.execute(sql`select id from pacotes_de_ajustes`)).rows);
    expect(vistos).toHaveLength(0);
  });

  it('does not let the application write the tables directly', async () => {
    expect(
      await erroDoBanco(comoApp(gestor, (tx) => tx.execute(sql`insert into pacotes_de_ajustes (nome, criado_por_id) values ('x', ${gestor}::uuid)`))),
    ).toMatch(/permission denied|negado/i);
  });
});
