// Stage 6 (docs/etapa-6.md, "Base de conhecimento"; D5). The team writes, reviews and publishes articles; a ticket can become an article;
// the portal suggests PUBLIC articles while a customer opens a ticket. Every rule that matters (who publishes, what a public article may
// hold, nothing deleted, the version before each edit) is repeated by the database in drizzle/0032_base_de_conhecimento.sql.
import {
  ROTULO_MOTIVO_ARTIGO_PROIBIDO,
  SUGESTOES_NO_PORTAL,
  alterarArtigoSchema,
  buscaArtigosPortalSchema,
  criarArtigoSchema,
  idParamSchema,
  listarArtigosSchema,
  revisaoVencida,
  trechoDoArtigo,
  type ArtigoDetalhe,
  type ArtigoPortal,
  type ArtigoPortalResumo,
  type ArtigoResumo,
  type MotivoArtigoProibido,
} from '@glpi/shared';
import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { naoEncontrado } from '../acesso.js';
import { exigir, exigirCliente, usuarioObrigatorio } from '../autorizacao.js';
import type { Tx } from '../db/cliente.js';
import { artigoVersoes, artigos, categorias, chamados, clientes, usuarios } from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';

function mensagemDoBanco(e: unknown): string {
  const causa = (e as { cause?: { message?: string; constraint?: string } }).cause;
  return `${(e as Error).message ?? ''} ${causa?.message ?? ''} ${causa?.constraint ?? ''}`;
}

/** What the database says when it refuses an article, as a sentence for the person. */
function recusa(e: unknown): ErroHttp | null {
  const m = mensagemDoBanco(e);
  const proibido = m.match(/artigo_conteudo_proibido: ([a-z_,]+)/);
  if (proibido?.[1]) {
    const itens = proibido[1]
      .split(',')
      .map((k) => ROTULO_MOTIVO_ARTIGO_PROIBIDO[k as MotivoArtigoProibido])
      .filter(Boolean);
    return new ErroHttp(
      422,
      `Um artigo público não pode ter ${itens.join(', ')}. Tire isso do título e do texto e tente de novo.`,
    );
  }
  if (m.includes('artigo_publico_exige_permissao')) {
    return new ErroHttp(
      403,
      'Só quem tem permissão para publicar altera ou tira um artigo público.',
    );
  }
  if (m.includes('artigos_publico_generico_e_revisado')) {
    return new ErroHttp(
      422,
      'Um artigo público precisa estar revisado e não pode ser de um cliente.',
    );
  }
  if (m.includes('row-level security')) return new ErroHttp(404, MENSAGENS.naoEncontrado);
  return null;
}

/** "%" and "_" typed by a person are letters, not wildcards. */
const escaparLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Every word typed must appear in the title or in the text (any order, any case). */
function condicaoDeBusca(texto: string): SQL | undefined {
  const palavras = texto.split(' ').filter(Boolean);
  if (palavras.length === 0) return undefined;
  return and(
    ...palavras.map(
      (p) =>
        sql`(${artigos.titulo} ilike ${`%${escaparLike(p)}%`} or ${artigos.corpo} ilike ${`%${escaparLike(p)}%`})`,
    ),
  );
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function rotasArtigos(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const equipe = exigir('atender_chamados');
  const publicar = exigir('publicar_artigos');
  const portal = exigirCliente('ver_chamados');

  const COLUNAS = {
    id: artigos.id,
    titulo: artigos.titulo,
    visibilidade: artigos.visibilidade,
    arquivado: artigos.arquivado,
    categoria: categorias.nome,
    cliente: clientes.razaoSocial,
    responsavel: usuarios.nome,
    atualizadoEm: artigos.atualizadoEm,
    criadoEm: artigos.criadoEm,
    revisadoEm: artigos.revisadoEm,
  };

  function base(tx: Tx) {
    return tx
      .select(COLUNAS)
      .from(artigos)
      .innerJoin(usuarios, eq(usuarios.id, artigos.responsavelId))
      .leftJoin(categorias, eq(categorias.id, artigos.categoriaId))
      .leftJoin(clientes, eq(clientes.id, artigos.clienteId));
  }

  function resumo(l: {
    id: string;
    titulo: string;
    visibilidade: 'interno' | 'publico';
    arquivado: boolean;
    categoria: string | null;
    cliente: string | null;
    responsavel: string;
    atualizadoEm: Date;
    criadoEm: Date;
    revisadoEm: Date | null;
  }): ArtigoResumo {
    return {
      id: l.id,
      titulo: l.titulo,
      visibilidade: l.visibilidade,
      arquivado: l.arquivado,
      categoria: l.categoria,
      cliente: l.cliente,
      responsavel: l.responsavel,
      atualizadoEm: l.atualizadoEm.toISOString(),
      revisadoEm: iso(l.revisadoEm),
      paraRevisar: !l.arquivado && revisaoVencida(l.revisadoEm, l.criadoEm),
    };
  }

  async function detalhe(tx: Tx, id: string): Promise<ArtigoDetalhe | null> {
    const [l] = await base(tx).where(eq(artigos.id, id));
    if (!l) return null;
    const [a] = await tx.select().from(artigos).where(eq(artigos.id, id));
    if (!a) return null;
    let numero: string | null = null;
    if (a.chamadoOrigemId) {
      const [c] = await tx
        .select({ n: chamados.numero, codigo: clientes.codigoCliente })
        .from(chamados)
        .innerJoin(clientes, eq(clientes.id, chamados.clienteId))
        .where(eq(chamados.id, a.chamadoOrigemId));
      numero = c ? `${c.codigo}-${c.n}` : null;
    }
    const revisor = a.revisadoPorId
      ? ((
          await tx
            .select({ nome: usuarios.nome })
            .from(usuarios)
            .where(eq(usuarios.id, a.revisadoPorId))
        )[0]?.nome ?? null)
      : null;
    const versoes = await tx
      .select({
        versao: artigoVersoes.versao,
        titulo: artigoVersoes.titulo,
        autor: usuarios.nome,
        criadoEm: artigoVersoes.criadoEm,
      })
      .from(artigoVersoes)
      .leftJoin(usuarios, eq(usuarios.id, artigoVersoes.autorId))
      .where(eq(artigoVersoes.artigoId, id))
      .orderBy(desc(artigoVersoes.versao));
    return {
      ...resumo(l),
      corpo: a.corpo,
      categoriaId: a.categoriaId,
      clienteId: a.clienteId,
      modeloEquipamento: a.modeloEquipamento,
      responsavelId: a.responsavelId,
      chamadoOrigemId: a.chamadoOrigemId,
      chamadoOrigemNumero: numero,
      revisadoPor: revisor,
      publicadoEm: iso(a.publicadoEm),
      versoes: versoes.map((v) => ({
        versao: v.versao,
        titulo: v.titulo,
        autor: v.autor,
        criadoEm: v.criadoEm.toISOString(),
      })),
    };
  }

  // ---------- The team ----------
  app.get(
    '/api/artigos',
    { config: equipe, schema: { querystring: listarArtigosSchema } },
    async (req): Promise<ArtigoResumo[]> => {
      const q = req.query;
      const filtros: (SQL | undefined)[] = [
        q.arquivados ? undefined : eq(artigos.arquivado, false),
        q.visibilidade ? eq(artigos.visibilidade, q.visibilidade) : undefined,
        q.clienteId ? eq(artigos.clienteId, q.clienteId) : undefined,
        q.paraRevisar
          ? sql`coalesce(${artigos.revisadoEm}, ${artigos.criadoEm}) < now() - interval '6 months'`
          : undefined,
        q.busca ? condicaoDeBusca(q.busca) : undefined,
      ];
      const linhas = await req.comoUsuario((tx) =>
        base(tx)
          .where(and(...filtros))
          .orderBy(desc(artigos.atualizadoEm), asc(artigos.titulo))
          .limit(300),
      );
      return linhas.map(resumo);
    },
  );

  app.get(
    '/api/artigos/:id',
    { config: equipe, schema: { params: idParamSchema } },
    async (req): Promise<ArtigoDetalhe> => {
      const r = await req.comoUsuario((tx) => detalhe(tx, req.params.id));
      if (!r) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      return r;
    },
  );

  app.post(
    '/api/artigos',
    { config: equipe, schema: { body: criarArtigoSchema } },
    async (req, reply): Promise<ArtigoDetalhe> => {
      const u = usuarioObrigatorio(req);
      try {
        const r = await req.comoUsuario(async (tx) => {
          if (req.body.chamadoOrigemId) {
            const [c] = await tx
              .select({ id: chamados.id })
              .from(chamados)
              .where(eq(chamados.id, req.body.chamadoOrigemId));
            if (!c) return null;
          }
          const [novo] = await tx
            .insert(artigos)
            .values({
              titulo: req.body.titulo,
              corpo: req.body.corpo,
              categoriaId: req.body.categoriaId ?? null,
              clienteId: req.body.clienteId ?? null,
              modeloEquipamento: req.body.modeloEquipamento || null,
              chamadoOrigemId: req.body.chamadoOrigemId ?? null,
              responsavelId: u.id,
            })
            .returning({ id: artigos.id });
          return novo ? detalhe(tx, novo.id) : null;
        });
        if (!r) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
        return reply.status(201).send(r);
      } catch (e) {
        throw recusa(e) ?? e;
      }
    },
  );

  app.patch(
    '/api/artigos/:id',
    { config: equipe, schema: { params: idParamSchema, body: alterarArtigoSchema } },
    async (req): Promise<ArtigoDetalhe> => {
      const { modeloEquipamento, ...resto } = req.body;
      try {
        const r = await req.comoUsuario(async (tx) => {
          const alterados = await tx
            .update(artigos)
            .set({
              ...resto,
              ...(modeloEquipamento === undefined
                ? {}
                : { modeloEquipamento: modeloEquipamento || null }),
            })
            .where(eq(artigos.id, req.params.id))
            .returning({ id: artigos.id });
          return alterados.length ? detalhe(tx, req.params.id) : null;
        });
        if (!r) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
        return r;
      } catch (e) {
        throw recusa(e) ?? e;
      }
    },
  );

  /** A change of state of one article (review, archive...). `fazer` returns the columns to set. */
  async function mudar(
    req: FastifyRequest<{ Params: { id: string } }>,
    colunas: Partial<typeof artigos.$inferInsert>,
  ): Promise<ArtigoDetalhe> {
    try {
      const r = await req.comoUsuario(async (tx) => {
        const alterados = await tx
          .update(artigos)
          .set(colunas)
          .where(eq(artigos.id, req.params.id))
          .returning({ id: artigos.id });
        return alterados.length ? detalhe(tx, req.params.id) : null;
      });
      if (!r) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      return r;
    } catch (e) {
      throw recusa(e) ?? e;
    }
  }

  // "Still right": someone read it and says so. Resets the six months.
  app.post(
    '/api/artigos/:id/revisar',
    { config: equipe, schema: { params: idParamSchema } },
    async (req) =>
      mudar(req, { revisadoEm: new Date(), revisadoPorId: usuarioObrigatorio(req).id }),
  );

  // Publishing is the review of who may publish: it also makes the article generic and asks the database to check the text.
  app.post(
    '/api/artigos/:id/publicar',
    { config: publicar, schema: { params: idParamSchema } },
    async (req) =>
      mudar(req, {
        visibilidade: 'publico',
        clienteId: null,
        revisadoEm: new Date(),
        revisadoPorId: usuarioObrigatorio(req).id,
        publicadoEm: new Date(),
      }),
  );

  app.post(
    '/api/artigos/:id/despublicar',
    { config: publicar, schema: { params: idParamSchema } },
    async (req) => mudar(req, { visibilidade: 'interno', publicadoEm: null }),
  );

  for (const [acao, arquivado] of [
    ['arquivar', true],
    ['restaurar', false],
  ] as const) {
    app.post(
      `/api/artigos/:id/${acao}`,
      { config: equipe, schema: { params: idParamSchema } },
      async (req) => mudar(req, { arquivado }),
    );
  }

  // "Create an article from this ticket": the solution summary becomes a draft INTERNAL article, linked to the ticket.
  app.post(
    '/api/chamados/:id/artigo',
    { config: equipe, schema: { params: idParamSchema } },
    async (req, reply): Promise<{ id: string; jaExistia: boolean }> => {
      const u = usuarioObrigatorio(req);
      const r = await req.comoUsuario(async (tx) => {
        const [c] = await tx.select().from(chamados).where(eq(chamados.id, req.params.id));
        if (!c) return { tipo: 'sem_chamado' as const };
        const [existente] = await tx
          .select({ id: artigos.id })
          .from(artigos)
          .where(eq(artigos.chamadoOrigemId, c.id));
        if (existente) return { tipo: 'ok' as const, id: existente.id, jaExistia: true };
        const resumoSolucao = (c.resumoSolucao ?? '').trim();
        if (!resumoSolucao) return { tipo: 'sem_resumo' as const };
        const [novo] = await tx
          .insert(artigos)
          .values({
            titulo: c.titulo.length >= 3 ? c.titulo.slice(0, 120) : `${c.titulo} (chamado)`,
            corpo: resumoSolucao.slice(0, 20_000),
            categoriaId: c.categoriaId,
            clienteId: c.clienteId,
            chamadoOrigemId: c.id,
            responsavelId: u.id,
          })
          .returning({ id: artigos.id });
        return { tipo: 'ok' as const, id: novo?.id ?? '', jaExistia: false };
      });
      if (r.tipo === 'sem_chamado') return naoEncontrado(req, 'chamados', req.params.id);
      if (r.tipo === 'sem_resumo') {
        throw new ErroHttp(
          409,
          'Este chamado ainda não tem o resumo da solução. Resolva o chamado primeiro.',
        );
      }
      return reply.status(r.jaExistia ? 200 : 201).send({ id: r.id, jaExistia: r.jaExistia });
    },
  );

  // ---------- The portal: only PUBLIC articles ----------
  app.get(
    '/api/portal/artigos',
    { config: portal, schema: { querystring: buscaArtigosPortalSchema } },
    async (req): Promise<ArtigoPortalResumo[]> => {
      if (usuarioObrigatorio(req).tipo !== 'cliente')
        throw new ErroHttp(403, MENSAGENS.semPermissao);
      const linhas = await req.comoUsuario((tx) =>
        tx
          .select({ id: artigos.id, titulo: artigos.titulo, corpo: artigos.corpo })
          .from(artigos)
          // The row level security already lets a customer read only public articles; this says it again in the application.
          .where(
            and(
              eq(artigos.visibilidade, 'publico'),
              eq(artigos.arquivado, false),
              condicaoDeBusca(req.query.q),
            ),
          )
          .orderBy(asc(artigos.titulo))
          .limit(SUGESTOES_NO_PORTAL),
      );
      return linhas.map((l) => ({ id: l.id, titulo: l.titulo, trecho: trechoDoArtigo(l.corpo) }));
    },
  );

  app.get(
    '/api/portal/artigos/:id',
    { config: portal, schema: { params: idParamSchema } },
    async (req): Promise<ArtigoPortal> => {
      if (usuarioObrigatorio(req).tipo !== 'cliente')
        throw new ErroHttp(403, MENSAGENS.semPermissao);
      const [a] = await req.comoUsuario((tx) =>
        tx
          .select({
            id: artigos.id,
            titulo: artigos.titulo,
            corpo: artigos.corpo,
            atualizadoEm: artigos.atualizadoEm,
          })
          .from(artigos)
          .where(
            and(
              eq(artigos.id, req.params.id),
              eq(artigos.visibilidade, 'publico'),
              eq(artigos.arquivado, false),
            ),
          ),
      );
      // Internal, archived, unknown: the same answer.
      if (!a) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      return { ...a, atualizadoEm: a.atualizadoEm.toISOString() };
    },
  );
}
