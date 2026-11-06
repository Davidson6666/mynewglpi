// Upgrade quotes of machines (David, 2026-11-05; docs/superpowers/specs/2026-11-05-nota-e-orcamento-design.md; migration 0047). Team
// only, with `fazer_orcamentos`; the database repeats every rule (RLS by customer and carteira, numbering, editing only as a draft).
// A draft is born from the score suggestions of the chosen machines; the team edits items and prices; the PDF goes to the customer.
// Every step is audited (never the prices).
import {
  alterarOrcamentoSchema,
  criarOrcamentoSchema,
  idParamSchema,
  mudarStatusOrcamentoSchema,
  type Orcamento,
  type OrcamentoResumo,
  type StatusOrcamento,
} from '@glpi/shared';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { naoEncontrado } from '../acesso.js';
import { notasDasMaquinas } from '../agente/notas.js';
import { nomeSeguroDeArquivo } from '../agente/nfo.js';
import { registrarAuditoria } from '../auditoria.js';
import { exigir, usuarioObrigatorio } from '../autorizacao.js';
import type { Tx } from '../db/cliente.js';
import { clientes, maquinas, orcamentoItens, orcamentos, usuarios } from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';
import { orcamentoParaPdf } from './pdf.js';

function mensagemDoBanco(e: unknown): string {
  const causa = (e as { cause?: { message?: string } }).cause?.message ?? '';
  return `${(e as Error).message ?? ''} ${causa}`;
}

/** The whole quote as the screen and the PDF need it, or null when the person does not see it. */
async function lerOrcamento(tx: Tx, id: string): Promise<Orcamento | null> {
  const [o] = await tx
    .select({
      o: orcamentos,
      clienteNome: sql<string>`coalesce(${clientes.nomeFantasia}, ${clientes.razaoSocial})`,
      criadoPor: usuarios.nome,
    })
    .from(orcamentos)
    .innerJoin(clientes, eq(clientes.id, orcamentos.clienteId))
    .leftJoin(usuarios, eq(usuarios.id, orcamentos.criadoPorId))
    .where(eq(orcamentos.id, id));
  if (!o) return null;
  const itens = await tx
    .select({ i: orcamentoItens, maquinaNome: maquinas.nome })
    .from(orcamentoItens)
    .leftJoin(maquinas, eq(maquinas.id, orcamentoItens.maquinaId))
    .where(eq(orcamentoItens.orcamentoId, id))
    .orderBy(asc(orcamentoItens.posicao));
  return {
    id: o.o.id,
    clienteId: o.o.clienteId,
    clienteNome: o.clienteNome,
    numero: o.o.numero,
    status: o.o.status as StatusOrcamento,
    validadeAte: o.o.validadeAte,
    observacoes: o.o.observacoes,
    totalCentavos: o.o.totalCentavos,
    criadoPor: o.criadoPor,
    criadoEm: o.o.criadoEm.toISOString(),
    alteradoEm: o.o.alteradoEm.toISOString(),
    itens: itens.map((x) => ({
      id: x.i.id,
      maquinaId: x.i.maquinaId,
      maquinaNome: x.maquinaNome,
      posicao: x.i.posicao,
      descricao: x.i.descricao,
      quantidade: x.i.quantidade,
      valorUnitarioCentavos: x.i.valorUnitarioCentavos,
    })),
  };
}

function auditar(
  tx: Tx,
  req: FastifyRequest,
  acao:
    | 'orcamento_criado'
    | 'orcamento_alterado'
    | 'orcamento_status_alterado'
    | 'orcamento_pdf_gerado',
  o: { id: string; clienteId: string },
) {
  return registrarAuditoria(tx, {
    acao,
    usuarioId: usuarioObrigatorio(req).id,
    entidade: 'orcamentos',
    entidadeId: o.id,
    clienteId: o.clienteId,
    ip: req.ip,
  });
}

export function rotasOrcamentos(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const fazer = exigir('fazer_orcamentos');

  // ---------- Create a draft from the score suggestions ----------
  app.post(
    '/api/orcamentos',
    { config: fazer, schema: { body: criarOrcamentoSchema } },
    async (req, reply): Promise<{ id: string }> => {
      const u = usuarioObrigatorio(req);
      const { clienteId, maquinaIds, validadeDias } = req.body;
      const id = await req.comoUsuario(async (tx) => {
        const lista = await tx
          .select({ id: maquinas.id, nome: maquinas.nome })
          .from(maquinas)
          .where(and(eq(maquinas.clienteId, clienteId), inArray(maquinas.id, maquinaIds)));
        if (lista.length !== maquinaIds.length) {
          throw new ErroHttp(
            400,
            'Uma das máquinas escolhidas não é deste cliente ou não está disponível.',
          );
        }
        const notas = await notasDasMaquinas(tx, maquinaIds);
        let criado: { id: string };
        try {
          const r = await tx.execute<{ id: string }>(sql`
            insert into orcamentos (cliente_id, numero, validade_ate, criado_por_id)
            values (${clienteId}, orcamento_proximo_numero(${clienteId}::uuid), current_date + ${validadeDias}::integer, ${u.id})
            returning id`);
          const linha = r.rows[0];
          if (!linha) throw new Error('o orçamento não foi criado');
          criado = linha;
        } catch (e) {
          if (/sem_permissao|row-level security/.test(mensagemDoBanco(e))) return null;
          throw e;
        }

        const itens = maquinaIds.flatMap((mid) =>
          // Only what is bought or done as a paid service: a setting to change (firewall, restart...) is not a quote item.
          (notas.get(mid)?.motivos ?? [])
            .filter((m) => m.orcavel)
            .map((m) => ({
              maquinaId: mid,
              descricao: `${m.sugestao} (${m.texto})`.slice(0, 300),
            })),
        );
        if (itens.length > 0) {
          await tx.insert(orcamentoItens).values(
            itens.map((it, i) => ({
              orcamentoId: criado.id,
              clienteId,
              maquinaId: it.maquinaId,
              posicao: i + 1,
              descricao: it.descricao,
              quantidade: 1,
              valorUnitarioCentavos: 0,
            })),
          );
        }

        await auditar(tx, req, 'orcamento_criado', { id: criado.id, clienteId });
        return criado.id;
      });
      if (!id) return naoEncontrado(req, 'clientes', clienteId);
      void reply.status(201);
      return { id };
    },
  );

  // ---------- List the quotes of a customer ----------
  app.get(
    '/api/clientes/:id/orcamentos',
    { config: fazer, schema: { params: idParamSchema } },
    async (req): Promise<OrcamentoResumo[]> => {
      const linhas = await req.comoUsuario(async (tx) => {
        const [c] = await tx
          .select({ id: clientes.id })
          .from(clientes)
          .where(eq(clientes.id, req.params.id));
        if (!c) return null;
        return tx
          .select({
            o: orcamentos,
            criadoPor: usuarios.nome,
            quantidadeItens: sql<number>`(select count(*)::int from orcamento_itens i where i.orcamento_id = ${orcamentos.id})`,
          })
          .from(orcamentos)
          .leftJoin(usuarios, eq(usuarios.id, orcamentos.criadoPorId))
          .where(eq(orcamentos.clienteId, req.params.id))
          .orderBy(desc(orcamentos.numero))
          .limit(500);
      });
      if (!linhas) return naoEncontrado(req, 'clientes', req.params.id);
      return linhas.map((l) => ({
        id: l.o.id,
        numero: l.o.numero,
        status: l.o.status as StatusOrcamento,
        totalCentavos: l.o.totalCentavos,
        validadeAte: l.o.validadeAte,
        criadoEm: l.o.criadoEm.toISOString(),
        criadoPor: l.criadoPor,
        quantidadeItens: l.quantidadeItens,
      }));
    },
  );

  // ---------- Read one ----------
  app.get(
    '/api/orcamentos/:id',
    { config: fazer, schema: { params: idParamSchema } },
    async (req): Promise<Orcamento> => {
      const o = await req.comoUsuario((tx) => lerOrcamento(tx, req.params.id));
      if (!o) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      return o;
    },
  );

  // ---------- Edit a draft: replaces the items, recomputes the total ----------
  app.put(
    '/api/orcamentos/:id',
    { config: fazer, schema: { params: idParamSchema, body: alterarOrcamentoSchema } },
    async (req): Promise<Orcamento> => {
      const { itens, observacoes, validadeDias } = req.body;
      try {
        const r = await req.comoUsuario(async (tx) => {
          const [o] = await tx.select().from(orcamentos).where(eq(orcamentos.id, req.params.id));
          if (!o) return null;
          if (o.status !== 'rascunho') {
            throw new ErroHttp(
              409,
              'Só dá para editar um orçamento em rascunho. Volte o status para rascunho antes.',
            );
          }
          await tx.delete(orcamentoItens).where(eq(orcamentoItens.orcamentoId, o.id));
          if (itens.length > 0) {
            await tx.insert(orcamentoItens).values(
              itens.map((it, i) => ({
                orcamentoId: o.id,
                clienteId: o.clienteId,
                maquinaId: it.maquinaId ?? null,
                posicao: i + 1,
                descricao: it.descricao,
                quantidade: it.quantidade,
                valorUnitarioCentavos: it.valorUnitarioCentavos,
              })),
            );
          }
          const total = itens.reduce((s, it) => s + it.quantidade * it.valorUnitarioCentavos, 0);
          await tx
            .update(orcamentos)
            .set({
              totalCentavos: total,
              ...(observacoes !== undefined ? { observacoes } : {}),
              ...(validadeDias !== undefined
                ? { validadeAte: sql`current_date + ${validadeDias}::integer` }
                : {}),
            })
            .where(eq(orcamentos.id, o.id));
          await auditar(tx, req, 'orcamento_alterado', o);
          return lerOrcamento(tx, o.id);
        });
        if (!r) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
        return r;
      } catch (e) {
        if (e instanceof ErroHttp) throw e;
        const m = mensagemDoBanco(e);
        if (m.includes('orcamento_itens_maquina_fk')) {
          throw new ErroHttp(400, 'Um dos itens aponta para uma máquina que não é deste cliente.');
        }
        if (m.includes('orcamento_fechado')) {
          throw new ErroHttp(
            409,
            'Só dá para editar um orçamento em rascunho. Volte o status para rascunho antes.',
          );
        }
        throw e;
      }
    },
  );

  // ---------- Change the status ----------
  app.post(
    '/api/orcamentos/:id/status',
    { config: fazer, schema: { params: idParamSchema, body: mudarStatusOrcamentoSchema } },
    async (req): Promise<Orcamento> => {
      const r = await req.comoUsuario(async (tx) => {
        const [o] = await tx.select().from(orcamentos).where(eq(orcamentos.id, req.params.id));
        if (!o) return null;
        await tx.update(orcamentos).set({ status: req.body.status }).where(eq(orcamentos.id, o.id));
        await auditar(tx, req, 'orcamento_status_alterado', o);
        return lerOrcamento(tx, o.id);
      });
      if (!r) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      return r;
    },
  );

  // ---------- The PDF for the customer (audited BEFORE it leaves) ----------
  app.get(
    '/api/orcamentos/:id/pdf',
    { config: fazer, schema: { params: idParamSchema } },
    async (req, reply) => {
      const o = await req.comoUsuario(async (tx) => {
        const lido = await lerOrcamento(tx, req.params.id);
        if (lido) await auditar(tx, req, 'orcamento_pdf_gerado', lido);
        return lido;
      });
      if (!o) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      const nome = `orcamento-${o.numero}-${nomeSeguroDeArquivo(o.clienteNome)}.pdf`;
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${nome}"`)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', 'no-store')
        .send(await orcamentoParaPdf(o));
    },
  );
}
