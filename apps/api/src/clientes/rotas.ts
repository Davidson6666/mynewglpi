import { idParamSchema } from '@glpi/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { exigir } from '../autorizacao.js';
import { clientes } from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';

// Read-only in stage 1 (needed by the invitation form). Full CRUD comes in stage 2.
// Customer visibility is enforced by RLS; a customer outside it is reported as not found.
export function rotasClientes(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const leitura = exigir('ver_clientes_carteira', 'ver_todos_clientes');

  app.get('/api/clientes', { config: leitura }, async (req) =>
    req.comoUsuario((tx) =>
      tx
        .select({ id: clientes.id, nome: clientes.razaoSocial })
        .from(clientes)
        .where(eq(clientes.ativo, true))
        .orderBy(clientes.razaoSocial),
    ),
  );

  app.get(
    '/api/clientes/:id',
    { config: leitura, schema: { params: idParamSchema } },
    async (req) => {
      const [c] = await req.comoUsuario((tx) =>
        tx
          .select({ id: clientes.id, nome: clientes.razaoSocial })
          .from(clientes)
          .where(eq(clientes.id, req.params.id)),
      );
      if (!c) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      return c;
    },
  );
}
