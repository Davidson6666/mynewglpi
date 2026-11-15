// The machine report: upgrade or replace (David, 2026-11-14/15; docs/superpowers/specs/2026-11-14-relatorio-da-maquina-design.md). The analysis is
// worked out from the latest inventory of the valid agent by the pure rules of the shared package; the prices come from the table the team fills
// (and, later, the weekly routine); the memory kind a technician typed beats the reading. Team only, inside the portfolio (row level security).
import {
  CHAVES_DE_PRECO,
  PECAS_DE_REFERENCIA,
  analiseDeUpgrade,
  definirPrecoSchema,
  idParamSchema,
  informarMemoriaSchema,
  type Inventario,
  type LinhaDePreco,
  type PrecosDeReferencia,
  type RespostaDaAnaliseDeUpgrade,
  type TipoDeMemoria,
} from '@glpi/shared';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { naoEncontrado } from '../acesso.js';
import { ultimoInventarioValido } from '../agente/equipe.js';
import { exigir } from '../autorizacao.js';
import { maquinaMemoriaManual, maquinas, precosDeReferencia } from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';

const ver = exigir('ver_maquinas');
const editarPrecos = exigir('fazer_orcamentos');
const editarMaquinas = exigir('editar_maquinas');
const chaveParamSchema = z.object({ chave: z.string().max(60) }).strict();

function mensagemDoBanco(e: unknown): string {
  const causa = (e as { cause?: { message?: string } }).cause?.message ?? '';
  return `${(e as Error).message ?? ''} ${causa}`;
}

export function rotasUpgrade(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/api/maquinas/:id/upgrade',
    { config: ver, schema: { params: idParamSchema } },
    async (req): Promise<RespostaDaAnaliseDeUpgrade> => {
      const r = await req.comoUsuario(async (tx) => {
        const [m] = await tx
          .select({ id: maquinas.id })
          .from(maquinas)
          .where(eq(maquinas.id, req.params.id));
        if (!m) return null;
        const ultimo = await ultimoInventarioValido(tx, m.id);
        const [manual] = await tx
          .select({ tipo: maquinaMemoriaManual.tipo })
          .from(maquinaMemoriaManual)
          .where(eq(maquinaMemoriaManual.maquinaId, m.id));
        const linhas = await tx.select().from(precosDeReferencia);
        return { ultimo, manual: manual?.tipo ?? null, linhas };
      });
      if (!r) return naoEncontrado(req, 'maquinas', req.params.id);
      if (!r.ultimo) return { analise: null, coletadoEm: null };
      const precos: PrecosDeReferencia = {};
      for (const l of r.linhas) {
        precos[l.chave] = {
          minimoCentavos: l.minimoCentavos,
          medianoCentavos: l.medianoCentavos,
          maximoCentavos: l.maximoCentavos,
          lojas: l.lojas,
          atualizadoEm: l.atualizadoEm.toISOString(),
          fonte: l.fonte,
        };
      }
      return {
        coletadoEm: r.ultimo.coletadoEm.toISOString(),
        analise: analiseDeUpgrade(r.ultimo.dados as Inventario, precos, {
          memoriaManual: r.manual as TipoDeMemoria | null,
        }),
      };
    },
  );

  app.put(
    '/api/maquinas/:id/memoria',
    { config: editarMaquinas, schema: { params: idParamSchema, body: informarMemoriaSchema } },
    async (req, reply) => {
      try {
        await req.comoUsuario((tx) =>
          tx.execute(
            sql`select maquina_memoria_definir(${req.params.id}::uuid, ${req.body.tipo}::text)`,
          ),
        );
      } catch (e) {
        if (/sem_permissao/.test(mensagemDoBanco(e))) {
          return naoEncontrado(req, 'maquinas', req.params.id);
        }
        throw e;
      }
      return reply.status(204).send();
    },
  );

  app.get('/api/precos', { config: ver }, async (req): Promise<LinhaDePreco[]> => {
    const linhas = await req.comoUsuario((tx) => tx.select().from(precosDeReferencia));
    const porChave = new Map(linhas.map((l) => [l.chave, l]));
    return PECAS_DE_REFERENCIA.map((p) => {
      const l = porChave.get(p.chave);
      return {
        chave: p.chave,
        rotulo: p.rotulo,
        categoria: p.categoria,
        preco: l
          ? {
              minimoCentavos: l.minimoCentavos,
              medianoCentavos: l.medianoCentavos,
              maximoCentavos: l.maximoCentavos,
              lojas: l.lojas,
              atualizadoEm: l.atualizadoEm.toISOString(),
              fonte: l.fonte,
            }
          : null,
      };
    });
  });

  app.put(
    '/api/precos/:chave',
    { config: editarPrecos, schema: { params: chaveParamSchema, body: definirPrecoSchema } },
    async (req, reply) => {
      const { chave } = req.params;
      if (!CHAVES_DE_PRECO.includes(chave as (typeof CHAVES_DE_PRECO)[number])) {
        throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      }
      const p = req.body;
      await req.comoUsuario((tx) =>
        tx.execute(
          sql`select preco_de_referencia_definir(${chave}, ${p.minimoCentavos}::integer, ${p.medianoCentavos}::integer, ${p.maximoCentavos}::integer, ${p.lojas}::integer)`,
        ),
      );
      return reply.status(204).send();
    },
  );

  app.delete(
    '/api/precos/:chave',
    { config: editarPrecos, schema: { params: chaveParamSchema } },
    async (req, reply) => {
      const { chave } = req.params;
      if (!CHAVES_DE_PRECO.includes(chave as (typeof CHAVES_DE_PRECO)[number])) {
        throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      }
      await req.comoUsuario((tx) => tx.execute(sql`select preco_de_referencia_apagar(${chave})`));
      return reply.status(204).send();
    },
  );
}
