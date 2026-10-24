// Stage 5, step 6: the administrator's side of the self-update (docs/etapa-5.md, D7). The administrator sees the published
// versions and chooses which one is the stable one (or pauses the distribution). Publishing a version is NOT done here: a
// release is signed on the David's computer and put into the system by a tool that connects as the database owner
// (scripts/agente-publicar.mjs), so a hijacked administrator session can never introduce a program.
import {
  MOTIVOS_ATUALIZACAO,
  PLATAFORMAS_AGENTE,
  RESULTADOS_ATUALIZACAO,
  definirEstavelSchema,
  type DistribuicaoDoAgente,
  type MotivoAtualizacao,
  type PlataformaAgente,
  type ResultadoAtualizacao,
} from '@glpi/shared';
import { desc, eq, gt, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { exigir } from '../autorizacao.js';
import { ErroHttp } from '../erros.js';
import { agenteAtualizacoes, agenteDistribuicao, agenteVersoes } from '../db/schema.js';

const paramsSchema = z.object({ plataforma: z.enum(PLATAFORMAS_AGENTE) }).strict();

function ehMotivo(m: string): m is MotivoAtualizacao {
  return (MOTIVOS_ATUALIZACAO as readonly string[]).includes(m);
}
function ehResultado(r: string): r is ResultadoAtualizacao {
  return (RESULTADOS_ATUALIZACAO as readonly string[]).includes(r);
}

export function rotasDistribuicaoAgente(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const admin = exigir('gerenciar_configuracoes');

  async function ler(
    comoUsuario: FastifyRequest['comoUsuario'],
    plataforma: PlataformaAgente,
  ): Promise<DistribuicaoDoAgente> {
    return comoUsuario(async (tx) => {
      const [dist] = await tx
        .select()
        .from(agenteDistribuicao)
        .where(eq(agenteDistribuicao.plataforma, plataforma));
      const versoes = await tx
        .select({
          id: agenteVersoes.id,
          versao: agenteVersoes.versao,
          tamanho: agenteVersoes.tamanho,
          sha256: agenteVersoes.sha256,
          emitidoEm: agenteVersoes.emitidoEm,
          publicadoEm: agenteVersoes.publicadoEm,
        })
        .from(agenteVersoes)
        .where(eq(agenteVersoes.plataforma, plataforma))
        .orderBy(desc(agenteVersoes.publicadoEm));
      const desde = sql`now() - interval '30 days'`;
      const resultados = await tx
        .select({
          resultado: agenteAtualizacoes.resultado,
          motivo: agenteAtualizacoes.motivo,
          total: sql<number>`count(*)::int`,
        })
        .from(agenteAtualizacoes)
        .where(gt(agenteAtualizacoes.ocorridaEm, desde))
        .groupBy(agenteAtualizacoes.resultado, agenteAtualizacoes.motivo)
        .orderBy(desc(sql`count(*)`));
      return {
        plataforma,
        versaoEstavelId: dist?.versaoEstavelId ?? null,
        alteradoEm: dist?.alteradoEm.toISOString() ?? null,
        versoes: versoes.map((v) => ({
          id: v.id,
          plataforma,
          versao: v.versao,
          tamanho: v.tamanho,
          sha256: v.sha256,
          emitidoEm: v.emitidoEm.toISOString(),
          publicadoEm: v.publicadoEm.toISOString(),
          estavel: v.id === dist?.versaoEstavelId,
        })),
        ultimosResultados: resultados.flatMap((x) =>
          ehResultado(x.resultado) && ehMotivo(x.motivo)
            ? [{ resultado: x.resultado, motivo: x.motivo, total: x.total }]
            : [],
        ),
      };
    });
  }

  app.get(
    '/api/agente/distribuicao/:plataforma',
    { config: admin, schema: { params: paramsSchema } },
    async (req): Promise<DistribuicaoDoAgente> => ler(req.comoUsuario.bind(req), req.params.plataforma),
  );

  app.put(
    '/api/agente/distribuicao/:plataforma',
    { config: admin, schema: { params: paramsSchema, body: definirEstavelSchema } },
    async (req): Promise<DistribuicaoDoAgente> => {
      try {
        await req.comoUsuario(async (tx) => {
          await tx.execute(
            sql`select agente_distribuicao_definir(${req.params.plataforma}, ${req.body.versaoId}::uuid, ${req.body.motivo})`,
          );
        });
      } catch (e) {
        if (e instanceof Error && /versao_inexistente/.test(`${e.message} ${String((e as { cause?: unknown }).cause)}`)) {
          throw new ErroHttp(404, 'Essa versão não existe.');
        }
        throw e;
      }
      return ler(req.comoUsuario.bind(req), req.params.plataforma);
    },
  );
}
