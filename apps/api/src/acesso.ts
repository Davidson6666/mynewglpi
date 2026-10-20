import type { FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import { registrarAuditoria } from './auditoria.js';
import { ErroHttp, MENSAGENS } from './erros.js';

type Recurso = 'clientes' | 'maquinas' | 'chamados' | 'chamado_anexos' | 'usuarios';

/**
 * Ends a request for a record the user cannot see. When the record exists (outside the
 * user's portfolio), the attempt is audited as `acesso_negado` in its own transaction, so
 * the 404 does not roll it back. The answer is always the same 404: existence is never
 * revealed to the caller.
 */
export async function naoEncontrado(
  req: FastifyRequest,
  recurso: Recurso,
  id: string,
): Promise<never> {
  const u = req.usuario;
  if (u) {
    await req.comoUsuario(async (tx) => {
      const r = await tx.execute<{ existe: boolean }>(
        sql`select app_registro_existe(${recurso}, ${id}::uuid) as existe`,
      );
      if (r.rows[0]?.existe) {
        await registrarAuditoria(tx, {
          acao: 'acesso_negado',
          usuarioId: u.id,
          entidade: recurso,
          entidadeId: id,
          ip: req.ip,
          detalhes: { recurso, recurso_id: id },
        });
      }
    });
  }
  throw new ErroHttp(404, MENSAGENS.naoEncontrado);
}

/** Sensitive read (field name and id only, never the value). */
export async function auditarLeituraSensivel(
  req: FastifyRequest,
  r: {
    campo: 'anydesk_id' | 'historico_maquina' | 'sessoes_remotas' | 'inventario_maquina';
    maquinaId?: string;
    chamadoId?: string;
    clienteId: string;
  },
): Promise<void> {
  const u = req.usuario;
  if (!u) return;
  await req.comoUsuario((tx) =>
    registrarAuditoria(tx, {
      acao: 'dado_sensivel_visualizado',
      usuarioId: u.id,
      entidade: r.maquinaId ? 'maquinas' : 'chamados',
      entidadeId: r.maquinaId ?? r.chamadoId,
      clienteId: r.clienteId,
      ip: req.ip,
      detalhes: {
        campo: r.campo,
        ...(r.maquinaId ? { maquina_id: r.maquinaId } : {}),
        ...(r.chamadoId ? { chamado_id: r.chamadoId } : {}),
      },
    }),
  );
}
