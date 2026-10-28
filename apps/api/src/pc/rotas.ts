// The portal of a COMPUTER (docs/acesso-pelo-pc.md): the agent proves "I am this machine" with the identity it already has and gets back a
// link that opens the portal of that machine. The link works once and lives a few minutes (LINK_PC_MIN); the first use swaps it for a short
// session (POST /api/pc/entrar, in auth/rotas.ts). Nothing here is typed or kept by a person: there is no key file and no password.
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { agente } from '../autorizacao.js';
import { ErroHttp, MENSAGENS } from '../erros.js';
import { gerarToken, hashToken } from '../seguranca/tokens.js';

function mensagemDoBanco(e: unknown): string {
  const causa = (e as { cause?: { message?: string; code?: string } }).cause;
  return `${(e as Error).message ?? ''} ${causa?.message ?? ''} ${causa?.code ?? ''}`;
}

export function rotasPc(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { config } = app.deps;

  app.post(
    '/api/agente/link-pc',
    { config: agente, schema: { body: z.object({}).strict() } },
    async (req): Promise<{ url: string; expiraEm: string }> => {
      if (!req.credencialAgente) throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
      const { tokenHash, impressao } = req.credencialAgente;
      const token = gerarToken();
      let expira: Date | null;
      try {
        expira = await req.comoUsuario(async (tx) => {
          const x = await tx.execute<{ r: Date | null }>(
            sql`select agente_gerar_link_pc(${tokenHash}, ${impressao}, ${hashToken(token)}, ${config.LINK_PC_MIN}::integer) as r`,
          );
          return x.rows[0]?.r ?? null;
        });
      } catch (e) {
        const m = mensagemDoBanco(e);
        if (m.includes('maquina_nao_aprovada')) {
          throw new ErroHttp(409, 'Esta máquina ainda aguarda a aprovação da equipe.');
        }
        if (m.includes('links_demais')) {
          throw new ErroHttp(429, 'Muitos pedidos em pouco tempo. Aguarde alguns minutos.');
        }
        throw e;
      }
      // The transaction ended before the 401 is raised, so a clone revocation made by the function is kept.
      if (expira === null) throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
      return {
        url: `${config.APP_URL}/pc#token=${token}`,
        expiraEm: new Date(expira).toISOString(),
      };
    },
  );
}
