// Stage 5, step 6: storing a signed release in the database. Used by the publishing tool (which connects as the database
// OWNER) and by the tests. The tool checks the signature and the file BEFORE calling this (verificarPublicacao).
import type { ManifestoAgente } from '@glpi/shared';
import type { Pool } from 'pg';
import type { Assinado } from './assinatura.js';

/** Stores the version and its file in one transaction. It is NOT made the stable version. Returns the id of the version. */
export async function gravarVersao(
  pool: Pool,
  m: ManifestoAgente,
  entrada: Assinado,
  conteudo: Buffer,
  publicadoPor: string,
): Promise<string> {
  const cliente = await pool.connect();
  try {
    await cliente.query('begin');
    const { rows } = await cliente.query<{ id: string }>(
      `insert into agente_versoes (plataforma, versao, manifesto, assinatura, tamanho, sha256, emitido_em, publicado_por)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [m.plataforma, m.versao, entrada.manifesto, entrada.assinatura, m.tamanho, m.sha256, m.emitidoEm, publicadoPor],
    );
    const id = rows[0]?.id;
    if (!id) throw new Error('a versão não foi gravada');
    await cliente.query('insert into agente_arquivos (versao_id, conteudo) values ($1, $2)', [id, conteudo]);
    await cliente.query('commit');
    return id;
  } catch (e) {
    await cliente.query('rollback');
    throw e;
  } finally {
    cliente.release();
  }
}
