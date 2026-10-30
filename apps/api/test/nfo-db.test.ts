// The msinfo32 file (.nfo) of a machine, at the database (2026-10-30, migration 0043): the agent registers a file only for an action
// of ITS machine that was handed to it and is still open, once; the application role cannot write the table by itself; the
// retention functions belong to the system role and only remove what has expired.
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hashToken } from '../src/seguranca/tokens.js';
import { AgenteFalso, IMPRESSAO_B, gerarCodigo } from './helpers/agente-falso.js';
import {
  criarAppTeste,
  ORIGEM,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import {
  comoApp,
  criarCliente,
  criarMaquina,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
  sistema,
} from './helpers/db.js';
import { comoUsuario } from '../src/db/cliente.js';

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
let cliente: Cliente;
let maquina: Awaited<ReturnType<typeof criarMaquina>>;
let gestor: Cookies;
let agente: AgenteFalso;
const SHA = 'a'.repeat(64);

const enviar = (cookies: Cookies, method: 'POST' | 'PUT', url: string, payload: object = {}) =>
  t.app.inject({ method, url, payload, cookies, headers: { origin: ORIGEM } });

/** Asks for an action of the catalog on the machine, and (when `entregar`) lets the agent receive it. Returns the id. */
async function pedirAcao(
  acao: string,
  quem: AgenteFalso = agente,
  id = maquina.id,
  entregar = true,
) {
  const r = await enviar(gestor, 'POST', `/api/maquinas/${id}/acoes`, { acao });
  expect(r.statusCode, r.body).toBe(201);
  const acaoId = r.json<{ id: string }>().id;
  if (entregar) {
    const pegou = await quem.acoes();
    expect(pegou.statusCode).toBe(200);
    expect(pegou.json().acoes[0]?.id).toBe(acaoId);
  }
  return acaoId;
}

/** Calls nfo_registrar as the application role, the way the API does for an agent. */
const registrar = (
  quem: AgenteFalso,
  acaoId: string,
  extra: Partial<{ id: string; tam: number; comp: number; sha: string; dias: number }> = {},
) =>
  comoApp(null, async (tx) => {
    const r = await tx.execute<{ r: string | null }>(
      sql`select nfo_registrar(${hashToken(quem.token!)}, ${quem.impressao}, ${acaoId}::uuid, ${extra.id ?? randomUUID()}::uuid,
        ${extra.tam ?? 4_000_000}::integer, ${extra.comp ?? 400_000}::integer, ${extra.sha ?? SHA}, ${extra.dias ?? 90}::integer) as r`,
    );
    return r.rows[0]?.r ?? null;
  });
const linhas = async () => (await owner.pool.query('select * from maquina_nfo')).rows;
const auditorias = async (acao: string) =>
  (await owner.pool.query('select * from auditoria where acao = $1', [acao])).rows;

beforeEach(async () => {
  await limparBanco();
  cliente = await criarCliente('Hospital A');
  maquina = await criarMaquina(cliente, { nome: 'PC-A' });
  gestor = (await usuarioLogado(t.app, { perfis: ['gestor'] })).cookies;
  agente = new AgenteFalso(t.app);
  await agente.registrarOuFalhar(await gerarCodigo(t.app, gestor, maquina.id));
  expect((await agente.batimento()).statusCode).toBe(200);
  expect(
    (await enviar(gestor, 'PUT', `/api/clientes/${cliente.id}/acoes-remotas`, { ativas: true }))
      .statusCode,
  ).toBe(200);
});

describe('o pedido da ação', () => {
  it('gerar_nfo passa na função de pedido e outra coisa continua recusada', async () => {
    expect(
      (await enviar(gestor, 'POST', `/api/maquinas/${maquina.id}/acoes`, { acao: 'gerar_nfo' }))
        .statusCode,
    ).toBe(201);
    const erro = await enviar(gestor, 'POST', `/api/maquinas/${maquina.id}/acoes`, {
      acao: 'format_c',
    });
    expect(erro.statusCode).toBe(400);
  });
});

describe('nfo_registrar (o agente envia o arquivo de uma ação sua)', () => {
  it('grava uma linha, devolve a chave do objeto e audita o recebimento sem conteúdo', async () => {
    const acaoId = await pedirAcao('gerar_nfo');
    const nfoId = randomUUID();
    const chave = await registrar(agente, acaoId, { id: nfoId });
    expect(chave).toBe(`nfo/${cliente.id}/${maquina.id}/${nfoId}.nfo.gz`);
    const [linha] = await linhas();
    expect(linha).toMatchObject({
      id: nfoId,
      cliente_id: cliente.id,
      maquina_id: maquina.id,
      acao_id: acaoId,
      tamanho_bytes: 4_000_000,
      tamanho_compactado_bytes: 400_000,
      chave_objeto: chave,
    });
    expect(new Date(linha.expira_em).getTime() - Date.now()).toBeGreaterThan(89 * 86_400_000);
    const [aud] = await auditorias('nfo_recebido');
    expect(aud).toMatchObject({
      entidade: 'maquinas',
      entidade_id: maquina.id,
      cliente_id: cliente.id,
    });
    expect(JSON.stringify(aud)).not.toContain(SHA);
  });

  it('a segunda vez para a mesma ação é recusada e não cria outra linha', async () => {
    const acaoId = await pedirAcao('gerar_nfo');
    await registrar(agente, acaoId);
    expect(await erroDoBanco(registrar(agente, acaoId))).toMatch(/nfo_ja_enviado/);
    expect(await linhas()).toHaveLength(1);
  });

  it('o agente de outra máquina (e de outro cliente) não envia arquivo de uma ação que não é dele', async () => {
    const acaoId = await pedirAcao('gerar_nfo');
    const outroCliente = await criarCliente('Advocacia B');
    for (const dono of [cliente, outroCliente]) {
      const m2 = await criarMaquina(dono, { nome: `PC-${dono.id.slice(0, 4)}` });
      const intruso = new AgenteFalso(t.app, IMPRESSAO_B);
      await intruso.registrarOuFalhar(await gerarCodigo(t.app, gestor, m2.id));
      expect(await erroDoBanco(registrar(intruso, acaoId))).toMatch(/acao_nao_e_sua/);
    }
    expect(await linhas()).toHaveLength(0);
  });

  it('só vale para a ação gerar_nfo, entregue ao agente e ainda aberta', async () => {
    const outra = await pedirAcao('rede_limpar_dns');
    expect(await erroDoBanco(registrar(agente, outra))).toMatch(/acao_invalida/);
    // Reports it closed: from then on nothing is accepted for it.
    await agente.resultadoDaAcao(outra, { resultado: 'concluida', codigo: 'ok' });
    // A nfo action that was asked for but never handed to the agent.
    const naoEntregue = await pedirAcao('gerar_nfo', agente, maquina.id, false);
    expect(await erroDoBanco(registrar(agente, naoEntregue))).toMatch(/acao_invalida/);
    expect(await linhas()).toHaveLength(0);
  });

  it('depois que a ação foi encerrada, o arquivo não é mais aceito', async () => {
    const acaoId = await pedirAcao('gerar_nfo');
    await agente.resultadoDaAcao(acaoId, { resultado: 'falhou', codigo: 'envio' });
    expect(await erroDoBanco(registrar(agente, acaoId))).toMatch(/acao_invalida/);
  });

  it('máquina desativada ou agente revogado: o agente não é reconhecido e nada é gravado', async () => {
    const acaoId = await pedirAcao('gerar_nfo');
    await owner.pool.query('update maquinas set ativo = false where id = $1', [maquina.id]);
    expect(await registrar(agente, acaoId)).toBeNull();
    await owner.pool.query('update maquinas set ativo = true where id = $1', [maquina.id]);
    await owner.pool.query(
      "update agentes set revogado_em = now(), motivo_revogacao = 'equipe' where maquina_id = $1",
      [maquina.id],
    );
    expect(await registrar(agente, acaoId)).toBeNull();
    expect(await linhas()).toHaveLength(0);
  });

  it('recusa tamanhos, impressão e prazo de guarda fora do combinado', async () => {
    const acaoId = await pedirAcao('gerar_nfo');
    const ruins: Array<Parameters<typeof registrar>[2]> = [
      { tam: 0 },
      { comp: 0 },
      { tam: 268_435_457 },
      { comp: 67_108_865 },
      { sha: 'xyz' },
      { sha: 'A'.repeat(64) },
      { dias: 0 },
      { dias: 4000 },
    ];
    for (const [n, ruim] of ruins.entries())
      expect(await erroDoBanco(registrar(agente, acaoId, ruim)), `caso ${n}`).toMatch(
        /dados_invalidos|check|violates/,
      );
    expect(await linhas()).toHaveLength(0);
  });
});

describe('a aplicação não escreve a tabela sozinha', () => {
  it('INSERT, UPDATE e DELETE diretos são negados', async () => {
    const acaoId = await pedirAcao('gerar_nfo');
    await registrar(agente, acaoId);
    const gestorId = (await owner.pool.query('select id from usuarios limit 1')).rows[0].id;
    const comandos = [
      sql`insert into maquina_nfo (cliente_id, maquina_id, acao_id, tamanho_bytes, tamanho_compactado_bytes, sha256, chave_objeto, expira_em)
          values (${cliente.id}::uuid, ${maquina.id}::uuid, ${randomUUID()}::uuid, 1, 1, ${SHA}, 'x', now())`,
      sql`update maquina_nfo set expira_em = now() + interval '10 years'`,
      sql`delete from maquina_nfo`,
    ];
    for (const c of comandos)
      expect(await erroDoBanco(comoApp(gestorId, (tx) => tx.execute(c)))).toMatch(
        /permission denied|row-level security/,
      );
    expect(await linhas()).toHaveLength(1);
  });
});

describe('a retenção (só o papel do sistema, e só o que venceu)', () => {
  async function linhaComPrazo(dias: number) {
    const acaoId = await pedirAcao('gerar_nfo');
    const nfoId = randomUUID();
    await registrar(agente, acaoId, { id: nfoId });
    await owner.pool.query(
      "update maquina_nfo set expira_em = now() + ($1 || ' days')::interval where id = $2",
      [dias, nfoId],
    );
    // The next action of the same machine needs the previous one closed.
    await agente.resultadoDaAcao(acaoId, { resultado: 'concluida', codigo: 'enviado' });
    return nfoId;
  }

  it('a aplicação não executa as funções de retenção', async () => {
    const id = await linhaComPrazo(-1);
    expect(
      await erroDoBanco(comoApp(null, (tx) => tx.execute(sql`select * from nfo_vencidos()`))),
    ).toMatch(/permission denied/);
    expect(
      await erroDoBanco(
        comoApp(null, (tx) => tx.execute(sql`select nfo_apagar_vencidos(array[${id}::uuid])`)),
      ),
    ).toMatch(/permission denied/);
    expect(await linhas()).toHaveLength(1);
  });

  it('lista o que venceu e apaga só o vencido, mesmo que peçam para apagar o que não venceu', async () => {
    const vencido = await linhaComPrazo(-1);
    const valido = await linhaComPrazo(30);
    const lista = await comoUsuario(sistema.db, null, (tx) =>
      tx.execute<{ o_id: string; o_chave: string }>(sql`select * from nfo_vencidos()`),
    );
    expect(lista.rows.map((r) => r.o_id)).toEqual([vencido]);
    const apagadas = await comoUsuario(sistema.db, null, (tx) =>
      tx.execute<{ n: number }>(
        sql`select nfo_apagar_vencidos(array[${vencido}::uuid, ${valido}::uuid]) as n`,
      ),
    );
    expect(Number(apagadas.rows[0]?.n)).toBe(1);
    expect((await linhas()).map((l) => l.id)).toEqual([valido]);
  });
});
