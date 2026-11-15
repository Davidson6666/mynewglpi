// The events of the agent, at the database (2026-11-15, migration 0063; docs/superpowers/specs/2026-11-15-diagnostico-e-logs-design.md): the agent
// records fixed codes with a date through a function that knows who it is by the token; the history is insert-only and kept for a period;
// the team reads only the customers it sees.
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { agentes } from '../src/db/schema.js';
import {
  comoApp,
  criarCliente,
  criarMaquina,
  criarUsuario,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
  sistema,
} from './helpers/db.js';

afterAll(encerrarConexoes);

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
const hex64 = () => (randomUUID() + randomUUID()).replaceAll('-', '');
let a: Cliente;
let b: Cliente;
let agenteA: { token: string; impressao: string; maquinaId: string };
let agenteB: { token: string; impressao: string; maquinaId: string };

async function novoAgente(c: Cliente) {
  const m = await criarMaquina(c, { statusAgente: 'com_agente', ultimoContatoEm: new Date() });
  const token = hex64();
  const impressao = hex64();
  await owner.db.insert(agentes).values({
    maquinaId: m.id,
    clienteId: c.id,
    tokenHash: token,
    impressaoHash: impressao,
    versao: '0.23.0',
  });
  return { token, impressao, maquinaId: m.id };
}

beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Escritório B');
  agenteA = await novoAgente(a);
  agenteB = await novoAgente(b);
});

const minutosAtras = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const registrar = async (
  ag: { token: string; impressao: string },
  eventos: unknown,
): Promise<{ gravados: number; recusados: number } | null> => {
  const r = await comoApp(null, (tx) =>
    tx.execute<{ r: { gravados: number; recusados: number } | null }>(
      sql`select agente_eventos_registrar(${ag.token}, ${ag.impressao}, ${JSON.stringify(eventos)}::jsonb) as r`,
    ),
  );
  return r.rows[0]!.r;
};
const linhas = async () =>
  (
    await owner.pool.query(
      'select cliente_id, maquina_id, codigo from agente_eventos order by codigo, ocorrido_em',
    )
  ).rows as { cliente_id: string; maquina_id: string; codigo: string }[];

describe('o agente registra eventos', () => {
  it('grava o código e a data na máquina e no cliente do próprio agente', async () => {
    const r = await registrar(agenteA, [
      { codigo: 'COLETA_FALHOU', ocorridoEm: minutosAtras(5) },
      { codigo: 'SERVIDOR_INACESSIVEL', ocorridoEm: minutosAtras(3) },
    ]);
    expect(r).toEqual({ gravados: 2, recusados: 0 });
    expect(await linhas()).toEqual([
      { cliente_id: a.id, maquina_id: agenteA.maquinaId, codigo: 'COLETA_FALHOU' },
      { cliente_id: a.id, maquina_id: agenteA.maquinaId, codigo: 'SERVIDOR_INACESSIVEL' },
    ]);
  });

  it('token errado não grava nada e não diz nada', async () => {
    expect(
      await registrar({ token: hex64(), impressao: agenteA.impressao }, [
        { codigo: 'COLETA_FALHOU', ocorridoEm: minutosAtras(1) },
      ]),
    ).toBeNull();
    expect(await linhas()).toEqual([]);
  });

  it('reenviar o mesmo lote não duplica', async () => {
    const lote = [{ codigo: 'COLETA_FALHOU', ocorridoEm: minutosAtras(5) }];
    await registrar(agenteA, lote);
    expect(await registrar(agenteA, lote)).toEqual({ gravados: 0, recusados: 0 });
    expect(await linhas()).toHaveLength(1);
  });

  it('o evento cai sempre na máquina de quem mandou: o agente de A nunca grava em B', async () => {
    await registrar(agenteA, [{ codigo: 'COLETA_FALHOU', ocorridoEm: minutosAtras(1) }]);
    await registrar(agenteB, [{ codigo: 'COLETA_FALHOU', ocorridoEm: minutosAtras(1) }]);
    const l = await linhas();
    expect(l.find((x) => x.cliente_id === a.id)!.maquina_id).toBe(agenteA.maquinaId);
    expect(l.find((x) => x.cliente_id === b.id)!.maquina_id).toBe(agenteB.maquinaId);
  });

  it('recusa o que está errado, evento por evento: código mal formado, data no futuro, data velha demais', async () => {
    const r = await registrar(agenteA, [
      { codigo: 'coleta_falhou', ocorridoEm: minutosAtras(1) },
      { codigo: 'COLETA FALHOU', ocorridoEm: minutosAtras(1) },
      { codigo: 'COLETA_FALHOU', ocorridoEm: new Date(Date.now() + 3_600_000).toISOString() },
      { codigo: 'COLETA_FALHOU', ocorridoEm: minutosAtras(60 * 24 * 40) },
      { codigo: 'COLETA_FALHOU', ocorridoEm: 'ontem' },
      { codigo: 'COLETA_FALHOU', ocorridoEm: minutosAtras(2) },
    ]);
    expect(r).toEqual({ gravados: 1, recusados: 5 });
  });

  it('o lote precisa ser uma lista de 1 a 100', async () => {
    for (const ruim of [
      [],
      {},
      'x',
      Array.from({ length: 101 }, (_, i) => ({
        codigo: 'COLETA_FALHOU',
        ocorridoEm: minutosAtras(i + 1),
      })),
    ]) {
      expect(await erroDoBanco(registrar(agenteA, ruim))).toMatch(/eventos_invalidos/);
    }
  });

  it('no máximo 500 eventos por máquina por hora: o resto é recusado', async () => {
    const lote = (de: number) =>
      Array.from({ length: 100 }, (_, i) => ({
        codigo: 'COLETA_FALHOU',
        ocorridoEm: minutosAtras(de + i),
      }));
    for (let i = 0; i < 5; i++) {
      expect(await registrar(agenteA, lote(i * 100 + 1))).toEqual({ gravados: 100, recusados: 0 });
    }
    expect(await registrar(agenteA, lote(600))).toEqual({ gravados: 0, recusados: 100 });
  });
});

describe('o histórico e quem lê', () => {
  it('só inserção: nem a aplicação nem o sistema alteram ou apagam, e a aplicação não insere direto', async () => {
    await registrar(agenteA, [{ codigo: 'COLETA_FALHOU', ocorridoEm: minutosAtras(1) }]);
    const gestor = await criarUsuario({ perfis: ['gestor'] });
    for (const comando of [
      'update agente_eventos set codigo = $$X_X_X$$',
      'delete from agente_eventos',
    ]) {
      expect(await erroDoBanco(sistema.db.execute(sql.raw(comando)))).toMatch(/permission denied/);
      expect(await erroDoBanco(comoApp(gestor.id, (tx) => tx.execute(sql.raw(comando))))).toMatch(
        /permission denied/,
      );
    }
    expect(
      await erroDoBanco(
        comoApp(gestor.id, (tx) =>
          tx.execute(
            sql`insert into agente_eventos (cliente_id, maquina_id, codigo, ocorrido_em) values (${a.id}::uuid, ${agenteA.maquinaId}::uuid, 'COLETA_FALHOU', now())`,
          ),
        ),
      ),
    ).toMatch(/permission denied|row-level security/);
  });

  it('a equipe lê os eventos do cliente que enxerga, e só dele; o portal não lê nada', async () => {
    await registrar(agenteA, [{ codigo: 'COLETA_FALHOU', ocorridoEm: minutosAtras(1) }]);
    await registrar(agenteB, [{ codigo: 'COLETA_FALHOU', ocorridoEm: minutosAtras(1) }]);
    const tecnicoA = await criarUsuario({ perfis: ['tecnico'], carteira: [a.id] });
    const gestor = await criarUsuario({ perfis: ['gestor'] });
    const portal = await criarUsuario({ perfis: ['cliente'], clientes: [a.id] });
    const ler = (id: string) =>
      comoApp(id, (tx) =>
        tx.execute<{ cliente_id: string }>(sql`select cliente_id from agente_eventos`),
      );
    expect((await ler(tecnicoA.id)).rows.map((r) => r.cliente_id)).toEqual([a.id]);
    expect((await ler(gestor.id)).rows).toHaveLength(2);
    expect((await ler(portal.id)).rows).toHaveLength(0);
  });

  it('a chave composta impede ligar um evento a máquina de outro cliente, mesmo como dono', async () => {
    await expect(
      owner.pool.query(
        `insert into agente_eventos (cliente_id, maquina_id, codigo, ocorrido_em) values ($1, $2, 'COLETA_FALHOU', now())`,
        [a.id, agenteB.maquinaId],
      ),
    ).rejects.toThrow(/foreign key/);
  });
});

describe('a retenção', () => {
  it('só o papel do sistema limpa; apaga o que passou do prazo, guarda o resto e registra o total na auditoria', async () => {
    await registrar(agenteA, [
      { codigo: 'COLETA_FALHOU', ocorridoEm: minutosAtras(1) },
      { codigo: 'SERVIDOR_INACESSIVEL', ocorridoEm: minutosAtras(2) },
    ]);
    await owner.pool.query(
      `update agente_eventos set recebido_em = now() - interval '40 days' where codigo = 'SERVIDOR_INACESSIVEL'`,
    );
    const gestor = await criarUsuario({ perfis: ['gestor'] });
    expect(
      await erroDoBanco(
        comoApp(gestor.id, (tx) => tx.execute(sql`select agente_eventos_limpar(30)`)),
      ),
    ).toMatch(/permission denied/);
    const r = await sistema.db.execute<{ n: number }>(
      sql`select agente_eventos_limpar(30)::integer as n`,
    );
    expect(r.rows[0]!.n).toBe(1);
    expect((await linhas()).map((l) => l.codigo)).toEqual(['COLETA_FALHOU']);
    const aud = (
      await owner.pool.query(
        `select detalhes from auditoria where acao = 'retencao_executada' and entidade = 'agente_eventos'`,
      )
    ).rows;
    expect(aud).toHaveLength(1);
    expect(aud[0].detalhes).toMatchObject({ total_removido: 1, prazo_dias: 30 });
    // nothing to remove: no new audit row
    await sistema.db.execute(sql`select agente_eventos_limpar(30)`);
    expect(
      (
        await owner.pool.query(
          `select 1 from auditoria where acao = 'retencao_executada' and entidade = 'agente_eventos'`,
        )
      ).rows,
    ).toHaveLength(1);
  });

  it('prazo menor que 7 dias é recusado', async () => {
    expect(await erroDoBanco(sistema.db.execute(sql`select agente_eventos_limpar(3)`))).toMatch(
      /retencao_prazo_minimo/,
    );
  });
});
