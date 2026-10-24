// MANDATORY isolation tests of the agent self-update (stage 5, step 6). The versions and the file are global, but only an
// administrator may read the list; nobody but the offering function reads the file or the signed text; a token reports only
// about its own machine; the report table follows the portfolio; a customer sees nothing of it.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assinarArquivo, gerarParDeChaves, verificarPublicacao } from '../src/agente/assinatura.js';
import { gravarVersao } from '../src/agente/publicacao.js';
import { AgenteFalso, IMPRESSAO_B, gerarCodigo } from './helpers/agente-falso.js';
import { criarAppTeste, usuarioLogado, type AppTeste, type Cookies } from './helpers/app.js';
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
  t = await criarAppTeste({ config: { LIMITE_PUBLICO_POR_MIN: 5000, LIMITE_AGENTE_POR_MIN: 5000 } });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

const chaves = gerarParDeChaves();
const conteudo = Buffer.from('programa-de-teste-'.repeat(40));

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let maquinaA: { id: string };
let maquinaB: { id: string };
let tecnicoA: { usuario: { id: string }; cookies: Cookies };
let tecnicoB: { usuario: { id: string }; cookies: Cookies };
let admin: { usuario: { id: string }; cookies: Cookies };
let gestor: { usuario: { id: string }; cookies: Cookies };
let clienteA: { usuario: { id: string }; cookies: Cookies };
let agenteA: AgenteFalso;
let agenteB: AgenteFalso;
let versaoId: string;

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  maquinaA = await criarMaquina(a, { nome: 'PC-A' });
  maquinaB = await criarMaquina(b, { nome: 'PC-B' });
  tecnicoA = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] });
  tecnicoB = await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [b.id] });
  admin = await usuarioLogado(t.app, { perfis: ['admin'] });
  gestor = await usuarioLogado(t.app, { perfis: ['gestor'] });
  clienteA = await usuarioLogado(t.app, {
    perfis: ['cliente'],
    clientes: [a.id],
    unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
  });
  agenteA = new AgenteFalso(t.app);
  await agenteA.registrarOuFalhar(await gerarCodigo(t.app, tecnicoA.cookies, maquinaA.id));
  agenteB = new AgenteFalso(t.app, IMPRESSAO_B);
  await agenteB.registrarOuFalhar(await gerarCodigo(t.app, tecnicoB.cookies, maquinaB.id));

  const assinado = assinarArquivo(conteudo, '0.6.0', chaves.privadaPem);
  const r = verificarPublicacao(assinado, conteudo, [chaves.publicaBase64]);
  if (!r.ok) throw new Error(r.motivo);
  versaoId = await gravarVersao(owner.pool, r.manifesto, assinado, conteudo, 'teste@computador');
});

const corpo = { versaoOrigem: '0.5.0', versaoAlvo: '0.6.0', resultado: 'recusada', motivo: 'hash_diferente' };

describe('o relato de uma atualização só atinge a própria máquina', () => {
  it('o token de A grava em A e nada em B (relato, evento e contagem)', async () => {
    expect((await agenteA.resultadoDaAtualizacao(corpo)).statusCode).toBe(200);
    const q = (await owner.pool.query('select maquina_id, cliente_id from agente_atualizacoes')).rows;
    expect(q).toEqual([{ maquina_id: maquinaA.id, cliente_id: a.id }]);
    const ev = (await owner.pool.query('select count(*)::int as n from eventos_maquina where maquina_id = $1 and tipo = $2', [
      maquinaB.id,
      'atualizacao_agente_recusada',
    ])).rows[0];
    expect(ev.n).toBe(0);
  });

  it('o relato não aceita dizer de que máquina ou cliente é', async () => {
    for (const extra of [{ maquinaId: maquinaB.id }, { clienteId: b.id }, { agenteId: 'x' }]) {
      expect((await agenteA.resultadoDaAtualizacao({ ...corpo, ...extra })).statusCode).toBe(400);
    }
  });

  it('um agente revogado não consegue relatar, ver oferta nem baixar', async () => {
    await t.app.inject({
      method: 'POST',
      url: `/api/maquinas/${maquinaA.id}/agente/revogar`,
      payload: {},
      cookies: tecnicoA.cookies,
      headers: { origin: 'http://localhost:5173' },
    });
    expect((await agenteA.resultadoDaAtualizacao(corpo)).statusCode).toBe(401);
    expect((await agenteA.atualizacao()).statusCode).toBe(401);
    expect((await agenteA.arquivoDaAtualizacao('0.6.0')).statusCode).toBe(401);
    expect((await owner.pool.query('select count(*)::int as n from agente_atualizacoes')).rows[0].n).toBe(0);
  });
});

describe('quem lê o quê', () => {
  it('a lista de versões e a distribuição são só do administrador (RLS): técnico, gestor e cliente leem zero linhas', async () => {
    await owner.pool.query(
      `insert into agente_distribuicao (plataforma, versao_estavel_id, alterado_por_id, motivo) values ('windows-amd64', $1, $2, 'teste')`,
      [versaoId, admin.usuario.id],
    );
    for (const u of [tecnicoA, gestor, clienteA]) {
      const v = await comoApp(u.usuario.id, (tx) => tx.execute(sql`select id from agente_versoes`));
      const d = await comoApp(u.usuario.id, (tx) => tx.execute(sql`select plataforma from agente_distribuicao`));
      expect(v.rows).toHaveLength(0);
      expect(d.rows).toHaveLength(0);
    }
    const v = await comoApp(admin.usuario.id, (tx) => tx.execute(sql`select id from agente_versoes`));
    expect(v.rows).toHaveLength(1);
  });

  it('ninguém lê o arquivo nem o texto assinado pela aplicação, nem o administrador', async () => {
    for (const consulta of [
      sql`select conteudo from agente_arquivos`,
      sql`select * from agente_arquivos`,
      sql`select manifesto from agente_versoes`,
      sql`select assinatura from agente_versoes`,
    ]) {
      expect(await erroDoBanco(comoApp(admin.usuario.id, (tx) => tx.execute(consulta)))).toMatch(/permission denied/i);
    }
  });

  it('a aplicação não escreve em nenhuma das tabelas novas, nem o administrador', async () => {
    const escritas = [
      sql`insert into agente_versoes (plataforma, versao, manifesto, assinatura, tamanho, sha256, emitido_em, publicado_por) values ('windows-amd64', '9.9.9', 'm', 's', 1, ${'a'.repeat(64)}, now(), 'x')`,
      sql`insert into agente_arquivos (versao_id, conteudo) values (${versaoId}::uuid, 'x'::bytea)`,
      sql`insert into agente_distribuicao (plataforma, versao_estavel_id) values ('windows-amd64', ${versaoId}::uuid)`,
      sql`update agente_versoes set versao = '9.9.9'`,
      sql`delete from agente_versoes`,
      sql`insert into agente_atualizacoes (agente_id, maquina_id, cliente_id, versao_origem, versao_alvo, resultado, motivo) values (gen_random_uuid(), ${maquinaA.id}::uuid, ${a.id}::uuid, '0.1.0', '0.2.0', 'aplicada', 'ok')`,
      sql`update agente_atualizacoes set motivo = 'ok'`,
      sql`delete from agente_atualizacoes`,
    ];
    for (const e of escritas) {
      expect(await erroDoBanco(comoApp(admin.usuario.id, (tx) => tx.execute(e)))).toMatch(/permission denied/i);
    }
  });

  it('a função que escolhe a versão estável recusa quem não é administrador', async () => {
    for (const u of [tecnicoA, gestor, clienteA]) {
      expect(
        await erroDoBanco(
          comoApp(u.usuario.id, (tx) =>
            tx.execute(sql`select agente_distribuicao_definir('windows-amd64', ${versaoId}::uuid, 'tentativa')`),
          ),
        ),
      ).toMatch(/sem_permissao/);
    }
    expect((await owner.pool.query('select count(*)::int as n from agente_distribuicao')).rows[0].n).toBe(0);
  });

  it('os relatos seguem a carteira: o técnico de A vê os de A; o de B não; o cliente não vê nenhum', async () => {
    await agenteA.resultadoDaAtualizacao(corpo);
    await agenteB.resultadoDaAtualizacao(corpo);
    const conta = (u: { usuario: { id: string } }) =>
      comoApp(u.usuario.id, async (tx) => (await tx.execute<{ maquina_id: string }>(sql`select maquina_id from agente_atualizacoes`)).rows.map((r) => r.maquina_id));
    expect(await conta(tecnicoA)).toEqual([maquinaA.id]);
    expect(await conta(tecnicoB)).toEqual([maquinaB.id]);
    expect(await conta(clienteA)).toEqual([]);
    expect((await conta(gestor)).sort()).toEqual([maquinaA.id, maquinaB.id].sort());
  });

  it('as rotas do administrador são fechadas para técnico, gestor e cliente (e a oferta do agente não aceita sessão)', async () => {
    for (const u of [tecnicoA, gestor, clienteA]) {
      const r = await t.app.inject({ method: 'GET', url: '/api/agente/distribuicao/windows-amd64', cookies: u.cookies });
      expect([403, 404]).toContain(r.statusCode);
    }
    // A logged-in person (even an administrator) is not an agent: the cookie is ignored on the agent routes.
    const r = await t.app.inject({ method: 'GET', url: '/api/agente/atualizacao?plataforma=windows-amd64', cookies: admin.cookies });
    expect(r.statusCode).toBe(401);
  });
});
