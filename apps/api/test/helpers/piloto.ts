// Helpers of the pilot release tests: publish a signed version (like the publishing tool) and call the database functions as a user.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { PlataformaAgente } from '@glpi/shared';
import { assinarArquivo, gerarParDeChaves, verificarPublicacao } from '../../src/agente/assinatura.js';
import { gravarVersao } from '../../src/agente/publicacao.js';
import { agentes } from '../../src/db/schema.js';
import { comoApp, criarMaquina, owner } from './db.js';

const chaves = gerarParDeChaves();

/** Publishes a version (it is NOT made stable). Returns the id of the version. */
export async function publicarVersao(versao: string, plataforma: PlataformaAgente = 'windows-amd64'): Promise<string> {
  const conteudo = Buffer.from(`programa-de-teste-${versao}-${plataforma}-`.repeat(40));
  const assinado = assinarArquivo(conteudo, versao, chaves.privadaPem, new Date(), plataforma);
  const r = verificarPublicacao(assinado, conteudo, [chaves.publicaBase64]);
  if (!r.ok) throw new Error(r.motivo);
  return gravarVersao(owner.pool, r.manifesto, assinado, conteudo, 'teste@computador');
}

export type AlvoDeTeste = { clienteId: string; maquinaId: string | null };

export async function criarPiloto(
  usuarioId: string,
  p: { plataforma?: string; versaoId: string; alvos: AlvoDeTeste[]; motivo?: string },
): Promise<string> {
  const r = await comoApp(usuarioId, (tx) =>
    tx.execute<{ id: string }>(
      sql`select agente_piloto_criar(${p.plataforma ?? 'windows-amd64'}, ${p.versaoId}::uuid, ${JSON.stringify(p.alvos)}::jsonb, ${p.motivo ?? 'testar nas máquinas da loja'}) as id`,
    ),
  );
  const id = r.rows[0]?.id;
  if (!id) throw new Error('piloto não criado');
  return id;
}

export const acaoDoPiloto = (usuarioId: string, funcao: 'retomar' | 'promover' | 'encerrar', id: string, motivo = 'motivo de teste') =>
  comoApp(usuarioId, (tx) => tx.execute(sql.raw(`select agente_piloto_${funcao}('${id}'::uuid, '${motivo}')`)));

/** Marks the stable version of the platform (as the owner, bypassing the administrator function). */
export async function definirEstavel(versaoId: string | null, plataforma = 'windows-amd64'): Promise<void> {
  await owner.db.execute(
    sql`insert into agente_distribuicao (plataforma, versao_estavel_id) values (${plataforma}, ${versaoId}::uuid)
        on conflict (plataforma) do update set versao_estavel_id = excluded.versao_estavel_id`,
  );
}

const hex64 = () => (randomUUID() + randomUUID()).replaceAll('-', '');
const MIN = (n: number) => `${n} minutes`;

/**
 * A machine of the customer whose agent moved to `versaoAlvo` `atualizouHa` minutes ago. `semSinalHa`: minutes since the last heartbeat
 * (null = never spoke; omitted = speaking now).
 */
export async function maquinaAtualizada(
  c: { id: string; unidadeId: string },
  o: { versaoAlvo?: string; atualizouHa?: number; semSinalHa?: number | null; revogado?: boolean } = {},
) {
  const m = await criarMaquina(c, { statusAgente: 'com_agente' });
  const [ag] = await owner.db
    .insert(agentes)
    .values({ maquinaId: m.id, clienteId: c.id, tokenHash: hex64(), impressaoHash: hex64(), versao: o.versaoAlvo ?? '0.7.0', plataforma: 'windows-amd64' })
    .returning();
  if (o.revogado) await owner.db.execute(sql`update agentes set revogado_em = now(), motivo_revogacao = 'clone' where id = ${ag!.id}::uuid`);
  const sem = o.semSinalHa === undefined ? 'now()' : o.semSinalHa === null ? 'null' : `now() - interval '${MIN(o.semSinalHa)}'`;
  await owner.db.execute(sql.raw(`update maquinas set ultimo_contato_em = ${sem} where id = '${m.id}'`));
  await owner.db.execute(sql`insert into agente_atualizacoes (agente_id, maquina_id, cliente_id, versao_origem, versao_alvo, resultado, motivo, ocorrida_em)
    values (${ag!.id}::uuid, ${m.id}::uuid, ${c.id}::uuid, '0.5.0', ${o.versaoAlvo ?? '0.7.0'}, 'aplicada', 'ok', now() - ${MIN(o.atualizouHa ?? 30)}::interval)`);
  return m.id;
}
