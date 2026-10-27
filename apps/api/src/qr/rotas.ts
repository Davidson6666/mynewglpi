// Stage 6 (docs/etapa-6.md, "QR code por máquina"; D7). The team makes (and replaces) the code of a machine; scanning it leads to the login
// and, signed in, to the machine ONLY for a person who may see it: anyone else gets the same "not found" as for a code that never
// existed. There is no route that opens a machine without a session. Replacing a code goes to the audit and the old one stops working.
import {
  idParamSchema,
  tokenQrParamSchema,
  urlDoQr,
  type DestinoDoQr,
  type QrDaMaquina,
} from '@glpi/shared';
import { eq } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { naoEncontrado } from '../acesso.js';
import { registrarAuditoria } from '../auditoria.js';
import { exigir, exigirCliente, usuarioObrigatorio } from '../autorizacao.js';
import { maquinaQr, maquinas } from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';

/** 22 characters from 16 random bytes (128 bits): it cannot be guessed, and it holds nothing of the machine. */
const novoToken = () => randomBytes(16).toString('base64url');

export function rotasQr(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  const paraTela = (l: { token: string; versao: number; geradoEm: Date }): QrDaMaquina => ({
    url: urlDoQr(app.deps.config.APP_URL, l.token),
    versao: l.versao,
    geradoEm: l.geradoEm.toISOString(),
  });

  app.get(
    '/api/maquinas/:id/qr',
    { config: exigir('ver_maquinas'), schema: { params: idParamSchema } },
    async (req): Promise<QrDaMaquina | null> => {
      const r = await req.comoUsuario(async (tx) => {
        const [m] = await tx
          .select({ id: maquinas.id })
          .from(maquinas)
          .where(eq(maquinas.id, req.params.id));
        if (!m) return 'sem_maquina' as const;
        const [q] = await tx.select().from(maquinaQr).where(eq(maquinaQr.maquinaId, m.id));
        return q ?? null;
      });
      if (r === 'sem_maquina') return naoEncontrado(req, 'maquinas', req.params.id);
      return r ? paraTela(r) : null;
    },
  );

  // The first code of a machine, or a new one (the printed one stops working at once).
  app.post(
    '/api/maquinas/:id/qr',
    { config: exigir('editar_maquinas', 'cadastrar_maquinas'), schema: { params: idParamSchema } },
    async (req, reply): Promise<QrDaMaquina> => {
      const u = usuarioObrigatorio(req);
      const r = await req.comoUsuario(async (tx) => {
        const [m] = await tx
          .select({ id: maquinas.id, clienteId: maquinas.clienteId })
          .from(maquinas)
          .where(eq(maquinas.id, req.params.id));
        if (!m) return null;
        const [atual] = await tx.select().from(maquinaQr).where(eq(maquinaQr.maquinaId, m.id));
        const token = novoToken();
        let q: typeof maquinaQr.$inferSelect | undefined;
        if (atual) {
          [q] = await tx
            .update(maquinaQr)
            .set({ token, versao: atual.versao + 1, geradoEm: new Date(), geradoPorId: u.id })
            .where(eq(maquinaQr.maquinaId, m.id))
            .returning();
        } else {
          [q] = await tx
            .insert(maquinaQr)
            .values({ maquinaId: m.id, clienteId: m.clienteId, token, geradoPorId: u.id })
            .returning();
        }
        await registrarAuditoria(tx, {
          acao: 'maquina_alterada',
          usuarioId: u.id,
          entidade: 'maquinas',
          entidadeId: m.id,
          clienteId: m.clienteId,
          ip: req.ip,
          detalhes: { alteracoes: [{ campo: 'qr_code', alterado: true }] },
        });
        return { q, criado: !atual };
      });
      if (!r?.q) return naoEncontrado(req, 'maquinas', req.params.id);
      return reply.status(r.criado ? 201 : 200).send(paraTela(r.q));
    },
  );

  // What the screen asks after the login: where does this code lead for ME? A machine I may not see, an old code and a code that never
  // existed all answer the same.
  app.get(
    '/api/qr/:token',
    { config: exigirCliente('ver_maquinas'), schema: { params: tokenQrParamSchema } },
    async (req): Promise<DestinoDoQr> => {
      const u = usuarioObrigatorio(req);
      const [q] = await req.comoUsuario((tx) =>
        tx
          .select({ maquinaId: maquinaQr.maquinaId })
          .from(maquinaQr)
          .where(eq(maquinaQr.token, req.params.token)),
      );
      if (!q) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      return { maquinaId: q.maquinaId, area: u.tipo === 'cliente' ? 'portal' : 'equipe' };
    },
  );
}
