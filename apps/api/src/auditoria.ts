import { detalhesAuditoriaSchema, type AcaoAuditoria, type DetalhesAuditoria } from '@glpi/shared';
import type { Tx } from './db/cliente.js';
import { auditoria } from './db/schema.js';

export interface RegistroAuditoria {
  acao: AcaoAuditoria;
  usuarioId?: string | null;
  entidade?: string;
  entidadeId?: string;
  clienteId?: string | null;
  ip?: string | null;
  detalhes?: DetalhesAuditoria;
}

/** Appends an audit record. `detalhes` is validated against the fixed key list. */
export async function registrarAuditoria(tx: Tx, r: RegistroAuditoria): Promise<void> {
  const detalhes = r.detalhes ? detalhesAuditoriaSchema.parse(r.detalhes) : null;
  await tx.insert(auditoria).values({
    acao: r.acao,
    usuarioId: r.usuarioId ?? null,
    entidade: r.entidade ?? null,
    entidadeId: r.entidadeId ?? null,
    clienteId: r.clienteId ?? null,
    ip: r.ip ?? null,
    detalhes,
  });
}
