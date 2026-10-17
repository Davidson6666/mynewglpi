// Verification job (glpi_sistema): scans pending attachments and records the result once
// (pendente -> aprovado | bloqueado). Until then nobody can download the file, not even the
// person who sent it (docs/etapa-4.md, criterion 9).
import { asc, eq, and } from 'drizzle-orm';
import type { Db } from '../db/cliente.js';
import { chamadoAnexos } from '../db/schema.js';
import type { Armazenamento } from './armazenamento.js';
import type { Scanner } from './scanner.js';

export interface DependenciasVerificacao {
  db: Db;
  armazenamento: Armazenamento;
  scanner: Scanner;
}

/**
 * One pass over pending attachments. A storage or scanner failure leaves the file pending
 * (it is retried next minute) and is reported by code only, never with file content.
 */
export async function verificarAnexosPendentes(
  d: DependenciasVerificacao,
  limite = 20,
): Promise<{ aprovados: number; bloqueados: number; falhas: number }> {
  const pendentes = await d.db
    .select({ id: chamadoAnexos.id, chave: chamadoAnexos.arquivoStorageKey })
    .from(chamadoAnexos)
    .where(eq(chamadoAnexos.statusVerificacao, 'pendente'))
    .orderBy(asc(chamadoAnexos.criadoEm))
    .limit(limite);

  const r = { aprovados: 0, bloqueados: 0, falhas: 0 };
  for (const p of pendentes) {
    let resultado;
    try {
      resultado = await d.scanner.verificar(await d.armazenamento.ler(p.chave));
    } catch {
      r.falhas++;
      continue;
    }
    await d.db
      .update(chamadoAnexos)
      .set(
        resultado.limpo
          ? { statusVerificacao: 'aprovado', verificadoEm: new Date() }
          : {
              statusVerificacao: 'bloqueado',
              motivoBloqueio: resultado.motivo.slice(0, 200),
              verificadoEm: new Date(),
            },
      )
      .where(and(eq(chamadoAnexos.id, p.id), eq(chamadoAnexos.statusVerificacao, 'pendente')));
    if (resultado.limpo) r.aprovados++;
    else r.bloqueados++;
  }
  return r;
}
