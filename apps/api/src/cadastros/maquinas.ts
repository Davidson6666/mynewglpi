import {
  CAMPOS_OPERACIONAIS_MAQUINA,
  alterarMaquinaSchema,
  criarMaquinaSchema,
  idParamSchema,
  listarMaquinasSchema,
  desativarMaquinasEmLoteSchema,
  type ItemDoLote,
  type ResultadoDoLote,
} from '@glpi/shared';
import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { auditarLeituraSensivel, naoEncontrado } from '../acesso.js';
import { exigir, usuarioObrigatorio } from '../autorizacao.js';
import type { Tx } from '../db/cliente.js';
import {
  clientes,
  eventosMaquina,
  maquinaTags,
  maquinas,
  setores,
  tags,
  unidades,
  usuarios,
} from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';
import {
  cadastradasEm,
  maquinasComAgenteLegado,
  notasDasMaquinas,
  upgradesDasMaquinas,
  versoesDosAgentes,
} from '../agente/notas.js';
import { auditarCadastro } from './comum.js';

const MAPA_MAQUINA = {
  unidadeId: 'unidade_id',
  setorId: 'setor_id',
  nome: 'nome',
  patrimonio: 'patrimonio',
  serial: 'serial',
  usuarioAtual: 'usuario_atual',
  sistemaOperacional: 'sistema_operacional',
  ipInterno: 'ip_interno',
  anydeskId: 'anydesk_id',
  garantiaAte: 'garantia_ate',
  notaFiscal: 'nota_fiscal',
  modoAcessoPadrao: 'modo_acesso_padrao',
  tags: 'tags',
};

const OPERACIONAIS = new Set<string>(CAMPOS_OPERACIONAIS_MAQUINA);

async function nomesDasTags(tx: Tx, maquinaId: string): Promise<string[]> {
  const r = await tx
    .select({ nome: tags.nome })
    .from(maquinaTags)
    .innerJoin(tags, eq(tags.id, maquinaTags.tagId))
    .where(eq(maquinaTags.maquinaId, maquinaId))
    .orderBy(asc(tags.nome));
  return r.map((t) => t.nome);
}

/** Replaces the machine tags, creating the ones that do not exist yet for the customer. */
export async function definirTags(
  tx: Tx,
  maquinaId: string,
  clienteId: string,
  nomes: string[],
): Promise<void> {
  const ids: string[] = [];
  for (const nome of nomes) {
    const [existente] = await tx
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.clienteId, clienteId), sql`lower(${tags.nome}) = lower(${nome})`));
    if (existente) {
      ids.push(existente.id);
    } else {
      const [nova] = await tx.insert(tags).values({ clienteId, nome }).returning({ id: tags.id });
      if (nova) ids.push(nova.id);
    }
  }
  await tx.delete(maquinaTags).where(eq(maquinaTags.maquinaId, maquinaId));
  if (ids.length) {
    await tx.insert(maquinaTags).values(ids.map((tagId) => ({ maquinaId, tagId, clienteId })));
  }
}

export function rotasMaquinas(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  // List (no AnyDesk ID in lists, for anyone).
  app.get(
    '/api/maquinas',
    { config: exigir('ver_maquinas'), schema: { querystring: listarMaquinasSchema } },
    async (req) => {
      const { clienteId, unidadeId, inativas, agenteLegado } = req.query;
      const filtros: SQL[] = [];
      if (clienteId) filtros.push(eq(maquinas.clienteId, clienteId));
      if (unidadeId) filtros.push(eq(maquinas.unidadeId, unidadeId));
      if (!inativas) filtros.push(eq(maquinas.ativo, true));
      // Agents are visible only to the team (row level security), so for anyone else this filter finds nothing.
      if (agenteLegado)
        filtros.push(
          sql`${maquinas.id} in (select maquina_id from agentes where revogado_em is null and plataforma like 'windows-legado-%')`,
        );
      const u = usuarioObrigatorio(req);
      return req.comoUsuario(async (tx) => {
        const lista = await tx
          .select({
            id: maquinas.id,
            nome: maquinas.nome,
            clienteId: maquinas.clienteId,
            unidadeId: maquinas.unidadeId,
            unidade: unidades.nome,
            setorId: maquinas.setorId,
            setor: setores.nome,
            usuarioAtual: maquinas.usuarioAtual,
            patrimonio: maquinas.patrimonio,
            sistemaOperacional: maquinas.sistemaOperacional,
            ipInterno: maquinas.ipInterno,
            // The agent state is worked out on screen from these two (estadoDoAgente of @glpi/shared).
            statusAgente: maquinas.statusAgente,
            ultimoContatoEm: maquinas.ultimoContatoEm,
            ativo: maquinas.ativo,
            pendenteAprovacao: maquinas.pendenteAprovacao,
          })
          .from(maquinas)
          .innerJoin(unidades, eq(unidades.id, maquinas.unidadeId))
          .leftJoin(setores, eq(setores.id, maquinas.setorId))
          .where(and(...filtros))
          .orderBy(asc(maquinas.nome))
          .limit(1000);
        // The score (2026-11-05) is for the team only (one query for the whole list).
        if (u.tipo !== 'equipe' || lista.length === 0) return lista;
        const ids = lista.map((m) => m.id);
        const notas = await notasDasMaquinas(tx, ids);
        const legadas = await maquinasComAgenteLegado(tx, ids);
        const versoes = await versoesDosAgentes(tx, ids);
        const upgrades = await upgradesDasMaquinas(tx, ids);
        const cadastros = await cadastradasEm(tx, ids);
        return lista.map((m) => {
          const n = notas.get(m.id) ?? null;
          const up = upgrades.get(m.id) ?? null;
          return {
            ...m,
            nota: n?.nota ?? null,
            faixa: n?.faixa ?? null,
            veredito: up?.veredito ?? null,
            memoriaSoldada: up?.memoriaSoldada ?? null,
            slotsLivres: up?.slotsLivres ?? null,
            agenteLegado: legadas.has(m.id),
            versaoAgente: versoes.get(m.id) ?? null,
            cadastradaEm: cadastros.get(m.id) ?? null,
          };
        });
      });
    },
  );

  // Machine record ("ficha"). The AnyDesk ID is never sent here: the team reveals it on
  // demand (audited), and customer users never get it.
  app.get(
    '/api/maquinas/:id',
    { config: exigir('ver_maquinas'), schema: { params: idParamSchema } },
    async (req) => {
      const u = usuarioObrigatorio(req);
      const r = await req.comoUsuario(async (tx) => {
        const [m] = await tx
          .select({
            maquina: maquinas,
            cliente: {
              id: clientes.id,
              nome: clientes.razaoSocial,
              codigo: clientes.codigoCliente,
            },
            unidade: { id: unidades.id, nome: unidades.nome },
            setorNome: setores.nome,
          })
          .from(maquinas)
          .innerJoin(clientes, eq(clientes.id, maquinas.clienteId))
          .innerJoin(unidades, eq(unidades.id, maquinas.unidadeId))
          .leftJoin(setores, eq(setores.id, maquinas.setorId))
          .where(eq(maquinas.id, req.params.id));
        if (!m) return null;
        const equipe = u.tipo === 'equipe';
        const { anydeskId, ...resto } = m.maquina;
        return {
          ...resto,
          ...(equipe
            ? {
                temAnydesk: anydeskId !== null,
                agenteLegado: (await maquinasComAgenteLegado(tx, [m.maquina.id])).has(m.maquina.id),
              }
            : {}),
          cliente: m.cliente,
          unidade: m.unidade,
          setor: m.maquina.setorId ? { id: m.maquina.setorId, nome: m.setorNome } : null,
          tags: equipe ? await nomesDasTags(tx, m.maquina.id) : [],
        };
      });
      return r ?? naoEncontrado(req, 'maquinas', req.params.id);
    },
  );

  // Reveal the AnyDesk ID (to copy or connect). Team only; audited without the value.
  app.post(
    '/api/maquinas/:id/anydesk',
    { config: exigir('ver_maquinas'), schema: { params: idParamSchema } },
    async (req) => {
      if (usuarioObrigatorio(req).tipo !== 'equipe')
        throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      const m = await req.comoUsuario(async (tx) => {
        const [x] = await tx
          .select({ id: maquinas.id, clienteId: maquinas.clienteId, anydeskId: maquinas.anydeskId })
          .from(maquinas)
          .where(eq(maquinas.id, req.params.id));
        return x ?? null;
      });
      if (!m) return naoEncontrado(req, 'maquinas', req.params.id);
      if (!m.anydeskId) throw new ErroHttp(404, 'Esta máquina não tem ID do AnyDesk cadastrado.');
      await auditarLeituraSensivel(req, {
        campo: 'anydesk_id',
        maquinaId: m.id,
        clienteId: m.clienteId,
      });
      return { anydeskId: m.anydeskId };
    },
  );

  // Machine history: team only (customer users get 404, and RLS hides the table anyway).
  // Opening it is a sensitive read (it holds former AnyDesk IDs).
  app.get(
    '/api/maquinas/:id/historico',
    { config: exigir('ver_maquinas'), schema: { params: idParamSchema } },
    async (req) => {
      if (usuarioObrigatorio(req).tipo !== 'equipe')
        throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      const r = await req.comoUsuario(async (tx) => {
        const [m] = await tx
          .select({ id: maquinas.id, clienteId: maquinas.clienteId })
          .from(maquinas)
          .where(eq(maquinas.id, req.params.id));
        if (!m) return null;
        const eventos = await tx
          .select({
            id: eventosMaquina.id,
            tipo: eventosMaquina.tipo,
            dadosAnteriores: eventosMaquina.dadosAnteriores,
            dadosNovos: eventosMaquina.dadosNovos,
            ocorridoEm: eventosMaquina.ocorridoEm,
            autor: usuarios.nome,
          })
          .from(eventosMaquina)
          .leftJoin(usuarios, eq(usuarios.id, eventosMaquina.autorId))
          .where(eq(eventosMaquina.maquinaId, m.id))
          .orderBy(desc(eventosMaquina.ocorridoEm))
          .limit(500);
        return { m, eventos };
      });
      if (!r) return naoEncontrado(req, 'maquinas', req.params.id);
      await auditarLeituraSensivel(req, {
        campo: 'historico_maquina',
        maquinaId: r.m.id,
        clienteId: r.m.clienteId,
      });
      return r.eventos;
    },
  );

  app.get(
    '/api/clientes/:id/tags',
    { config: exigir('editar_maquinas', 'cadastrar_maquinas'), schema: { params: idParamSchema } },
    async (req) =>
      req.comoUsuario(async (tx) =>
        (
          await tx
            .select({ nome: tags.nome })
            .from(tags)
            .where(and(eq(tags.clienteId, req.params.id), eq(tags.ativo, true)))
            .orderBy(asc(tags.nome))
        ).map((t) => t.nome),
      ),
  );

  app.post(
    '/api/maquinas',
    { config: exigir('cadastrar_maquinas'), schema: { body: criarMaquinaSchema } },
    async (req, reply) => {
      const { tags: nomes, ...dados } = req.body;
      const m = await req.comoUsuario(async (tx) => {
        const [nova] = await tx.insert(maquinas).values(dados).returning();
        if (!nova) throw new Error('maquina not created');
        if (nomes.length) await definirTags(tx, nova.id, nova.clienteId, nomes);
        await auditarCadastro(tx, req, {
          acao: 'maquina_criada',
          entidade: 'maquinas',
          entidadeId: nova.id,
          clienteId: nova.clienteId,
        });
        return nova;
      });
      return reply.status(201).send({ id: m.id });
    },
  );

  app.patch(
    '/api/maquinas/:id',
    {
      config: exigir('editar_maquinas', 'cadastrar_maquinas'),
      schema: { params: idParamSchema, body: alterarMaquinaSchema },
    },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      const corpo = req.body;
      // Application check; the database trigger enforces the same rule.
      if (!u.permissoes.includes('cadastrar_maquinas')) {
        const proibidos = Object.keys(corpo).filter((k) => !OPERACIONAIS.has(k));
        if (proibidos.length) {
          throw new ErroHttp(403, 'Você só pode alterar os dados operacionais da máquina.');
        }
      }
      await req.comoUsuario(async (tx) => {
        const [antes] = await tx.select().from(maquinas).where(eq(maquinas.id, req.params.id));
        if (!antes) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
        const { tags: nomes, ...campos } = corpo;
        // Moving to another unit drops the sector unless a new one is sent.
        if (
          campos.unidadeId &&
          campos.unidadeId !== antes.unidadeId &&
          campos.setorId === undefined
        ) {
          campos.setorId = null;
        }
        if (Object.keys(campos).length) {
          await tx.update(maquinas).set(campos).where(eq(maquinas.id, antes.id));
        }
        const tagsAntes = await nomesDasTags(tx, antes.id);
        if (nomes) await definirTags(tx, antes.id, antes.clienteId, nomes);
        await auditarCadastro(tx, req, {
          acao: 'maquina_alterada',
          entidade: 'maquinas',
          entidadeId: antes.id,
          clienteId: antes.clienteId,
          antes: { ...antes, tags: tagsAntes },
          depois: corpo,
          mapa: MAPA_MAQUINA,
        });
      });
      return reply.status(204).send();
    },
  );

  // Many machines at once (David, 2026-10-30). Each one goes through the same steps as the single route, in its OWN transaction, so a
  // refusal (already off, not found, not a customer the person sees) never stops the others; the answer says what happened to each.
  app.post(
    '/api/maquinas/desativar-lote',
    { config: exigir('cadastrar_maquinas'), schema: { body: desativarMaquinasEmLoteSchema } },
    async (req): Promise<ResultadoDoLote> => {
      const itens: ItemDoLote[] = [];
      for (const maquinaId of req.body.maquinaIds) {
        try {
          const r = await req.comoUsuario(async (tx) => {
            const [m] = await tx.select().from(maquinas).where(eq(maquinas.id, maquinaId));
            if (!m) return 'nao_encontrada' as const;
            if (!m.ativo) return 'ja_desativada' as const;
            await tx.update(maquinas).set({ ativo: false }).where(eq(maquinas.id, m.id));
            await auditarCadastro(tx, req, {
              acao: 'maquina_desativada',
              entidade: 'maquinas',
              entidadeId: m.id,
              clienteId: m.clienteId,
            });
            return 'ok' as const;
          });
          if (r === 'ok') itens.push({ maquinaId, ok: true });
          else
            itens.push({
              maquinaId,
              ok: false,
              motivo: r,
              texto:
                r === 'ja_desativada'
                  ? 'Esta máquina já estava desativada.'
                  : 'Máquina não encontrada.',
            });
        } catch (e) {
          req.log.error({ err: e }, 'batch deactivation: one machine failed');
          itens.push({ maquinaId, ok: false, motivo: 'erro', texto: MENSAGENS.interno });
        }
      }
      return { itens };
    },
  );

  for (const [acao, ativo] of [
    ['desativar', false],
    ['reativar', true],
  ] as const) {
    app.post(
      `/api/maquinas/:id/${acao}`,
      { config: exigir('cadastrar_maquinas'), schema: { params: idParamSchema } },
      async (req, reply) => {
        await req.comoUsuario(async (tx) => {
          const [m] = await tx.select().from(maquinas).where(eq(maquinas.id, req.params.id));
          if (!m) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
          await tx.update(maquinas).set({ ativo }).where(eq(maquinas.id, m.id));
          await auditarCadastro(tx, req, {
            acao: ativo ? 'maquina_reativada' : 'maquina_desativada',
            entidade: 'maquinas',
            entidadeId: m.id,
            clienteId: m.clienteId,
          });
        });
        return reply.status(204).send();
      },
    );
  }
}
