// MANDATORY isolation tests for the msinfo32 file (.nfo) of a machine (2026-10-30). The file carries processes, environment variables
// and user names, so the rows (and with them the key of the object) are seen only by someone of the TEAM who has `baixar_nfo`,
// inside their portfolio. A technician of another customer, a technician without the permission and every customer user of the
// portal see nothing, even asking by id.
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { criarAppTeste, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  comoApp,
  criarCliente,
  criarMaquina,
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

type Usuario = { usuario: { id: string } };
let nfoId: string;
let gestor: Usuario;
let tecnicoComPermissao: Usuario;
let tecnicoSemPermissao: Usuario;
let tecnicoDeOutroCliente: Usuario;
let clienteA: Usuario;
let clienteB: Usuario;

beforeEach(async () => {
  await limparBanco();
  const a = await criarCliente('Hospital A');
  const b = await criarCliente('Advocacia B');
  const maquina = await criarMaquina(a, { nome: 'PC-A' });
  gestor = await usuarioLogado(t.app, { perfis: ['gestor'] });
  tecnicoComPermissao = await usuarioLogado(t.app, {
    perfis: ['tecnico'],
    carteira: [a.id],
    individuais: [{ permissao: 'baixar_nfo', concedida: true }],
  });
  tecnicoSemPermissao = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
  tecnicoDeOutroCliente = await usuarioLogado(t.app, {
    perfis: ['tecnico'],
    carteira: [b.id],
    individuais: [{ permissao: 'baixar_nfo', concedida: true }],
  });
  clienteA = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
  });
  clienteB = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [b.id],
    unidades: [{ clienteId: b.id, unidadeId: b.unidadeId }],
  });
  const acao = await owner.pool.query(
    `insert into acoes_remotas (cliente_id, maquina_id, acao, pedida_por_id, expira_em, entregue_em, concluida_em, resultado, codigo_resultado)
     values ($1, $2, 'gerar_nfo', $3, now() + interval '10 minutes', now(), now(), 'concluida', 'enviado') returning id`,
    [a.id, maquina.id, gestor.usuario.id],
  );
  nfoId = randomUUID();
  await owner.pool.query(
    `insert into maquina_nfo (id, cliente_id, maquina_id, acao_id, pedido_por_id, tamanho_bytes, tamanho_compactado_bytes, sha256, chave_objeto, expira_em)
     values ($1, $2, $3, $4, $5, 4000000, 400000, $6, $7, now() + interval '90 days')`,
    [
      nfoId,
      a.id,
      maquina.id,
      acao.rows[0].id,
      gestor.usuario.id,
      'a'.repeat(64),
      `nfo/${a.id}/${maquina.id}/${nfoId}.nfo.gz`,
    ],
  );
});

const ver = (quem: Usuario) =>
  comoApp(quem.usuario.id, async (tx) => {
    const r = await tx.execute<{ id: string; chave_objeto: string }>(
      sql`select id, chave_objeto from maquina_nfo`,
    );
    return r.rows;
  });
const verPorId = (quem: Usuario) =>
  comoApp(quem.usuario.id, async (tx) => {
    const r = await tx.execute(sql`select id from maquina_nfo where id = ${nfoId}::uuid`);
    return r.rows;
  });

describe('quem enxerga as linhas do arquivo msinfo32', () => {
  it('o gestor e o técnico da carteira COM a permissão enxergam', async () => {
    expect((await ver(gestor)).map((l) => l.id)).toEqual([nfoId]);
    expect((await ver(tecnicoComPermissao)).map((l) => l.id)).toEqual([nfoId]);
  });

  it('o técnico da carteira SEM a permissão não enxerga nada, nem por id', async () => {
    expect(await ver(tecnicoSemPermissao)).toHaveLength(0);
    expect(await verPorId(tecnicoSemPermissao)).toHaveLength(0);
  });

  it('o técnico de outro cliente, mesmo com a permissão, não enxerga nada, nem por id', async () => {
    expect(await ver(tecnicoDeOutroCliente)).toHaveLength(0);
    expect(await verPorId(tecnicoDeOutroCliente)).toHaveLength(0);
  });

  it('nenhum usuário do portal enxerga nada, nem o do próprio cliente', async () => {
    for (const quem of [clienteA, clienteB]) {
      expect(await ver(quem)).toHaveLength(0);
      expect(await verPorId(quem)).toHaveLength(0);
    }
  });

  it('sem usuário nenhum (contexto vazio) também não enxerga', async () => {
    const r = await comoApp(null, (tx) => tx.execute(sql`select id from maquina_nfo`));
    expect(r.rows).toHaveLength(0);
  });
});
