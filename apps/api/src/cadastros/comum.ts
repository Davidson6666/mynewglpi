import type { AcaoAuditoria } from '@glpi/shared';
import type { FastifyRequest } from 'fastify';
import { registrarAuditoria } from '../auditoria.js';
import { usuarioObrigatorio } from '../autorizacao.js';
import type { Tx } from '../db/cliente.js';
import { listarAlteracoes } from './alteracoes.js';

/** ILIKE pattern for "contains", with LIKE wildcards in the user text escaped. */
export function contem(texto: string): string {
  return `%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Records a create/update/deactivate of a record, with only the changed fields. */
export async function auditarCadastro(
  tx: Tx,
  req: FastifyRequest,
  r: {
    acao: AcaoAuditoria;
    entidade: string;
    entidadeId: string;
    clienteId: string;
    antes?: Record<string, unknown>;
    depois?: Record<string, unknown>;
    mapa?: Record<string, string>;
  },
): Promise<void> {
  const alteracoes =
    r.antes && r.depois && r.mapa ? listarAlteracoes(r.antes, r.depois, r.mapa) : [];
  await registrarAuditoria(tx, {
    acao: r.acao,
    usuarioId: usuarioObrigatorio(req).id,
    entidade: r.entidade,
    entidadeId: r.entidadeId,
    clienteId: r.clienteId,
    ip: req.ip,
    ...(alteracoes.length ? { detalhes: { alteracoes } } : {}),
  });
}
