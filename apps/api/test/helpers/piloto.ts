// Helpers of the pilot release tests: publish a signed version (like the publishing tool) and call the database functions as a user.
import { sql } from 'drizzle-orm';
import type { PlataformaAgente } from '@glpi/shared';
import { assinarArquivo, gerarParDeChaves, verificarPublicacao } from '../../src/agente/assinatura.js';
import { gravarVersao } from '../../src/agente/publicacao.js';
import { comoApp, owner } from './db.js';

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
