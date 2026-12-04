// Helpers of the tweak batch tests: a machine that can take a remote action, and the database functions called as a user.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { agentes } from '../../src/db/schema.js';
import { comoApp, criarMaquina, owner } from './db.js';

const hex64 = () => (randomUUID() + randomUUID()).replaceAll('-', '');

/**
 * A machine of the customer that can take a remote action now: an agent talking right now, the customer with remote actions on.
 * `legado`: the agent is the legacy one. `semSinalHa`: minutes since the last heartbeat (omitted = speaking now).
 */
export async function maquinaPronta(
  c: { id: string; unidadeId: string },
  o: { legado?: boolean; semSinalHa?: number } = {},
) {
  await owner.db.execute(sql`update clientes set acoes_remotas_ativas = true where id = ${c.id}::uuid`);
  const m = await criarMaquina(c, { statusAgente: 'com_agente' });
  await owner.db
    .insert(agentes)
    .values({
      maquinaId: m.id,
      clienteId: c.id,
      tokenHash: hex64(),
      impressaoHash: hex64(),
      versao: '0.28.3',
      plataforma: o.legado ? 'windows-legado-386' : 'windows-amd64',
    });
  await owner.db.execute(
    sql`update maquinas set ultimo_contato_em = now() - ${`${o.semSinalHa ?? 0} minutes`}::interval where id = ${m.id}::uuid`,
  );
  return m;
}

export const lancarLote = (
  usuario: string,
  l: { cliente: string; acao?: string; ajustes?: string[]; maquinas: string[] },
) =>
  comoApp(usuario, async (tx) => {
    const r = await tx.execute<{ id: string }>(
      sql`select lote_ajustes_lancar(${l.cliente}::uuid, ${l.acao ?? 'aplicar'}, ${`{${(l.ajustes ?? ['tema_escuro', 'indexacao_desligar']).join(',')}}`}::text[], ${`{${l.maquinas.join(',')}}`}::uuid[]) as id`,
    );
    return r.rows[0]!.id;
  });

export const estadosDoLote = async (lote: string) =>
  (
    await owner.db.execute<{ maquina_id: string; estado: string; motivo_pulo: string | null }>(
      sql`select maquina_id, estado, motivo_pulo from lote_ajustes_maquinas where lote_id = ${lote}::uuid`,
    )
  ).rows;

/** Asks one tweak action of a machine as the user, the way the queue does (with the batch id). */
export const pedirAjuste = (usuario: string, maquina: string, ajuste: string | null, lote: string | null = null, acao = 'ajuste_aplicar') =>
  comoApp(usuario, async (tx) => {
    const r = await tx.execute<{ r: string }>(
      sql`select acao_remota_pedir(${maquina}::uuid, ${acao}, null::integer, null, false, false, ${ajuste}, null::uuid, null, ${lote}::uuid) as r`,
    );
    return r.rows[0]!.r;
  });

/** Closes the pending actions of a machine (the agent answered), so that the next request is not refused as "already in progress". */
export const concluirAcoes = (maquina: string) =>
  owner.db.execute(
    sql`update acoes_remotas set concluida_em = now(), resultado = 'concluida', entregue_em = coalesce(entregue_em, now()) where maquina_id = ${maquina}::uuid and concluida_em is null`,
  );

/** n loose (not batch) actions already done on the machine in the last hour. */
export async function acoesSoltasNaUltimaHora(maquina: string, clienteId: string, usuario: string, n: number) {
  for (let i = 0; i < n; i++) {
    await owner.db.execute(
      sql`insert into acoes_remotas (cliente_id, maquina_id, acao, pedida_por_id, expira_em, concluida_em, resultado)
          values (${clienteId}::uuid, ${maquina}::uuid, 'rede_limpar_dns', ${usuario}::uuid, now() + interval '10 minutes', now(), 'concluida')`,
    );
  }
}
