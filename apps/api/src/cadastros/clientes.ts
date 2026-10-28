import {
  clienteSchema,
  contratoSchema,
  idParamSchema,
  listarClientesSchema,
  setorSchema,
  unidadeSchema,
  MINUTOS_SEM_CONTATO_OFFLINE,
} from '@glpi/shared';
import { and, asc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { naoEncontrado } from '../acesso.js';
import { exigir, usuarioObrigatorio } from '../autorizacao.js';
import type { Tx } from '../db/cliente.js';
import {
  clientes,
  contratos,
  maquinas,
  setores,
  unidades,
  usuarioCarteira,
  usuarioCliente,
  usuarioClienteUnidades,
  usuarios,
} from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';
import { auditarCadastro, contem } from './comum.js';

const MAPA_CLIENTE = {
  codigoCliente: 'codigo_cliente',
  razaoSocial: 'razao_social',
  nomeFantasia: 'nome_fantasia',
  cnpj: 'cnpj',
  endereco: 'endereco',
  observacoesInternas: 'observacoes_internas',
};
const MAPA_UNIDADE = { nome: 'nome', endereco: 'endereco', responsavelLocal: 'responsavel_local' };
const MAPA_SETOR = { nome: 'nome' };
const MAPA_CONTRATO = {
  tipo: 'tipo',
  horasIncluidas: 'horas_incluidas',
  inicio: 'inicio',
  fim: 'fim',
};

const leitura = exigir('ver_clientes_carteira', 'ver_todos_clientes');
const cadastro = exigir('cadastrar_clientes');

async function buscarOu404<T>(p: Promise<T[]>): Promise<T> {
  const [r] = await p;
  if (!r) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
  return r;
}

/** Lists the active machines that block deactivating a unit or a sector. */
async function maquinasAtivasEm(tx: Tx, filtro: SQL) {
  return tx
    .select({ id: maquinas.id, nome: maquinas.nome })
    .from(maquinas)
    .where(and(eq(maquinas.ativo, true), filtro))
    .orderBy(asc(maquinas.nome))
    .limit(50);
}

export function rotasClientes(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  // ---------- Clientes ----------

  app.get(
    '/api/clientes',
    { config: leitura, schema: { querystring: listarClientesSchema } },
    async (req) => {
      const u = usuarioObrigatorio(req);
      const { busca, carteira, inativos } = req.query;
      const filtros: SQL[] = [];
      if (!inativos) filtros.push(eq(clientes.ativo, true));
      if (busca) {
        const digitos = busca.replace(/\D/g, '');
        const termos = [
          ilike(clientes.razaoSocial, contem(busca)),
          ilike(clientes.nomeFantasia, contem(busca)),
          ilike(clientes.codigoCliente, contem(busca)),
        ];
        if (digitos.length >= 4) termos.push(ilike(clientes.cnpj, contem(digitos)));
        const algum = or(...termos);
        if (algum) filtros.push(algum);
      }
      const naCarteira = sql<boolean>`exists (select 1 from ${usuarioCarteira} uc where uc.cliente_id = ${clientes.id} and uc.usuario_id = ${u.id})`;
      if (carteira === 'minha') filtros.push(naCarteira);
      // RLS limits the rows to the customers this user may see.
      return req.comoUsuario((tx) =>
        tx
          .select({
            id: clientes.id,
            codigoCliente: clientes.codigoCliente,
            nome: clientes.razaoSocial,
            nomeFantasia: clientes.nomeFantasia,
            cnpj: clientes.cnpj,
            ativo: clientes.ativo,
            maquinasAtivas: sql<number>`(select count(*)::int from ${maquinas} m where m.cliente_id = "clientes"."id" and m.ativo and not m.pendente_aprovacao)`,
            // Same 15-minute rule as estadoDoAgente (packages/shared): a heartbeat inside the window = online.
            maquinasOnline: sql<number>`(select count(*)::int from ${maquinas} m where m.cliente_id = "clientes"."id" and m.ativo and not m.pendente_aprovacao and m.status_agente = 'com_agente' and m.ultimo_contato_em > now() - ${MINUTOS_SEM_CONTATO_OFFLINE} * interval '1 minute')`,
            maquinasAguardando: sql<number>`(select count(*)::int from ${maquinas} m where m.cliente_id = "clientes"."id" and m.ativo and m.pendente_aprovacao)`,
            naCarteira,
          })
          .from(clientes)
          .where(and(...filtros))
          .orderBy(asc(clientes.razaoSocial))
          .limit(500),
      );
    },
  );

  app.get(
    '/api/clientes/:id',
    { config: leitura, schema: { params: idParamSchema } },
    async (req) => {
      const u = usuarioObrigatorio(req);
      const id = req.params.id;
      const r = await req.comoUsuario(async (tx) => {
        const [c] = await tx.select().from(clientes).where(eq(clientes.id, id));
        if (!c) return null;
        const us = await tx
          .select()
          .from(unidades)
          .where(eq(unidades.clienteId, id))
          .orderBy(asc(unidades.nome));
        const ss = await tx
          .select()
          .from(setores)
          .where(eq(setores.clienteId, id))
          .orderBy(asc(setores.nome));
        const contagem = await tx
          .select({ unidadeId: maquinas.unidadeId, n: sql<number>`count(*)::int` })
          .from(maquinas)
          .where(
            and(
              eq(maquinas.clienteId, id),
              eq(maquinas.ativo, true),
              eq(maquinas.pendenteAprovacao, false),
            ),
          )
          .groupBy(maquinas.unidadeId);
        const cs = await tx
          .select()
          .from(contratos)
          .where(eq(contratos.clienteId, id))
          .orderBy(asc(contratos.inicio));
        const tecnicos = await tx
          .select({ id: usuarios.id, nome: usuarios.nome })
          .from(usuarioCarteira)
          .innerJoin(usuarios, eq(usuarios.id, usuarioCarteira.usuarioId))
          .where(eq(usuarioCarteira.clienteId, id))
          .orderBy(asc(usuarios.nome));

        // Customer users and their units: only for those who manage links.
        const podeVerUsuarios = u.permissoes.some(
          (p) => p === 'gerenciar_carteira' || p === 'gerenciar_usuarios',
        );
        let usuariosCliente: {
          id: string;
          nome: string;
          email: string;
          ativo: boolean;
          unidadeIds: string[];
        }[] = [];
        if (podeVerUsuarios) {
          const linhas = await tx
            .select({
              id: usuarios.id,
              nome: usuarios.nome,
              email: usuarios.email,
              ativo: usuarios.ativo,
            })
            .from(usuarioCliente)
            .innerJoin(usuarios, eq(usuarios.id, usuarioCliente.usuarioId))
            .where(and(eq(usuarioCliente.clienteId, id), isNull(usuarios.maquinaId)))
            .orderBy(asc(usuarios.nome));
          const vinculos = linhas.length
            ? await tx
                .select()
                .from(usuarioClienteUnidades)
                .where(
                  and(
                    eq(usuarioClienteUnidades.clienteId, id),
                    inArray(
                      usuarioClienteUnidades.usuarioId,
                      linhas.map((l) => l.id),
                    ),
                  ),
                )
            : [];
          usuariosCliente = linhas.map((l) => ({
            ...l,
            unidadeIds: vinculos.filter((v) => v.usuarioId === l.id).map((v) => v.unidadeId),
          }));
        }

        return {
          id: c.id,
          codigoCliente: c.codigoCliente,
          razaoSocial: c.razaoSocial,
          nomeFantasia: c.nomeFantasia,
          cnpj: c.cnpj,
          endereco: c.endereco,
          observacoesInternas: c.observacoesInternas,
          ativo: c.ativo,
          acoesRemotasAtivas: c.acoesRemotasAtivas,
          unidades: us.map((un) => ({
            ...un,
            maquinasAtivas: contagem.find((x) => x.unidadeId === un.id)?.n ?? 0,
            setores: ss.filter((s) => s.unidadeId === un.id),
          })),
          contratos: cs,
          tecnicos,
          usuariosCliente,
        };
      });
      return r ?? naoEncontrado(req, 'clientes', id);
    },
  );

  app.post(
    '/api/clientes',
    { config: cadastro, schema: { body: clienteSchema } },
    async (req, reply) => {
      const c = await req.comoUsuario(async (tx) => {
        const [novo] = await tx.insert(clientes).values(req.body).returning();
        if (!novo) throw new Error('cliente not created');
        await auditarCadastro(tx, req, {
          acao: 'cliente_criado',
          entidade: 'clientes',
          entidadeId: novo.id,
          clienteId: novo.id,
        });
        return novo;
      });
      return reply.status(201).send({ id: c.id });
    },
  );

  app.patch(
    '/api/clientes/:id',
    { config: cadastro, schema: { params: idParamSchema, body: clienteSchema.partial() } },
    async (req, reply) => {
      await req.comoUsuario(async (tx) => {
        const antes = await buscarOu404(
          tx.select().from(clientes).where(eq(clientes.id, req.params.id)),
        );
        await tx.update(clientes).set(req.body).where(eq(clientes.id, antes.id));
        await auditarCadastro(tx, req, {
          acao: 'cliente_alterado',
          entidade: 'clientes',
          entidadeId: antes.id,
          clienteId: antes.id,
          antes,
          depois: req.body,
          mapa: MAPA_CLIENTE,
        });
      });
      return reply.status(204).send();
    },
  );

  for (const [acao, ativo] of [
    ['desativar', false],
    ['reativar', true],
  ] as const) {
    app.post(
      `/api/clientes/:id/${acao}`,
      { config: cadastro, schema: { params: idParamSchema } },
      async (req, reply) => {
        await req.comoUsuario(async (tx) => {
          const c = await buscarOu404(
            tx.select().from(clientes).where(eq(clientes.id, req.params.id)),
          );
          await tx.update(clientes).set({ ativo }).where(eq(clientes.id, c.id));
          await auditarCadastro(tx, req, {
            acao: ativo ? 'cliente_reativado' : 'cliente_desativado',
            entidade: 'clientes',
            entidadeId: c.id,
            clienteId: c.id,
          });
        });
        return reply.status(204).send();
      },
    );
  }

  // ---------- Unidades ----------

  app.post(
    '/api/clientes/:id/unidades',
    { config: cadastro, schema: { params: idParamSchema, body: unidadeSchema } },
    async (req, reply) => {
      const un = await req.comoUsuario(async (tx) => {
        const c = await buscarOu404(
          tx.select().from(clientes).where(eq(clientes.id, req.params.id)),
        );
        const [nova] = await tx
          .insert(unidades)
          .values({ ...req.body, clienteId: c.id })
          .returning();
        if (!nova) throw new Error('unidade not created');
        await auditarCadastro(tx, req, {
          acao: 'unidade_criada',
          entidade: 'unidades',
          entidadeId: nova.id,
          clienteId: c.id,
        });
        return nova;
      });
      return reply.status(201).send({ id: un.id });
    },
  );

  app.patch(
    '/api/unidades/:id',
    { config: cadastro, schema: { params: idParamSchema, body: unidadeSchema.partial() } },
    async (req, reply) => {
      await req.comoUsuario(async (tx) => {
        const antes = await buscarOu404(
          tx.select().from(unidades).where(eq(unidades.id, req.params.id)),
        );
        await tx.update(unidades).set(req.body).where(eq(unidades.id, antes.id));
        await auditarCadastro(tx, req, {
          acao: 'unidade_alterada',
          entidade: 'unidades',
          entidadeId: antes.id,
          clienteId: antes.clienteId,
          antes,
          depois: req.body,
          mapa: MAPA_UNIDADE,
        });
      });
      return reply.status(204).send();
    },
  );

  async function alternarAtivo(
    req: FastifyRequest,
    tabela: typeof unidades | typeof setores,
    id: string,
    ativo: boolean,
  ): Promise<void> {
    const eUnidade = tabela === unidades;
    await req.comoUsuario(async (tx) => {
      const [r] = await tx.select().from(tabela).where(eq(tabela.id, id));
      if (!r) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      if (!ativo) {
        // Checked here to list the machines; the database trigger enforces it anyway.
        const bloqueio = await maquinasAtivasEm(
          tx,
          eUnidade ? eq(maquinas.unidadeId, id) : eq(maquinas.setorId, id),
        );
        if (bloqueio.length > 0) {
          throw new ErroHttp(
            409,
            eUnidade
              ? 'Esta unidade ainda tem máquinas ativas. Mova ou desative as máquinas antes.'
              : 'Este setor ainda tem máquinas ativas. Mova ou desative as máquinas antes.',
            { maquinas: bloqueio },
          );
        }
      }
      await tx.update(tabela).set({ ativo }).where(eq(tabela.id, id));
      await auditarCadastro(tx, req, {
        acao: eUnidade
          ? ativo
            ? 'unidade_reativada'
            : 'unidade_desativada'
          : ativo
            ? 'setor_reativado'
            : 'setor_desativado',
        entidade: eUnidade ? 'unidades' : 'setores',
        entidadeId: id,
        clienteId: r.clienteId,
      });
    });
  }

  for (const [acao, ativo] of [
    ['desativar', false],
    ['reativar', true],
  ] as const) {
    app.post(
      `/api/unidades/:id/${acao}`,
      { config: cadastro, schema: { params: idParamSchema } },
      async (req, reply) => {
        await alternarAtivo(req, unidades, req.params.id, ativo);
        return reply.status(204).send();
      },
    );
    app.post(
      `/api/setores/:id/${acao}`,
      { config: cadastro, schema: { params: idParamSchema } },
      async (req, reply) => {
        await alternarAtivo(req, setores, req.params.id, ativo);
        return reply.status(204).send();
      },
    );
  }

  // ---------- Setores ----------

  app.post(
    '/api/unidades/:id/setores',
    { config: cadastro, schema: { params: idParamSchema, body: setorSchema } },
    async (req, reply) => {
      const s = await req.comoUsuario(async (tx) => {
        const un = await buscarOu404(
          tx.select().from(unidades).where(eq(unidades.id, req.params.id)),
        );
        const [novo] = await tx
          .insert(setores)
          .values({ ...req.body, clienteId: un.clienteId, unidadeId: un.id })
          .returning();
        if (!novo) throw new Error('setor not created');
        await auditarCadastro(tx, req, {
          acao: 'setor_criado',
          entidade: 'setores',
          entidadeId: novo.id,
          clienteId: un.clienteId,
        });
        return novo;
      });
      return reply.status(201).send({ id: s.id });
    },
  );

  app.patch(
    '/api/setores/:id',
    { config: cadastro, schema: { params: idParamSchema, body: setorSchema.partial() } },
    async (req, reply) => {
      await req.comoUsuario(async (tx) => {
        const antes = await buscarOu404(
          tx.select().from(setores).where(eq(setores.id, req.params.id)),
        );
        await tx.update(setores).set(req.body).where(eq(setores.id, antes.id));
        await auditarCadastro(tx, req, {
          acao: 'setor_alterado',
          entidade: 'setores',
          entidadeId: antes.id,
          clienteId: antes.clienteId,
          antes,
          depois: req.body,
          mapa: MAPA_SETOR,
        });
      });
      return reply.status(204).send();
    },
  );

  // ---------- Contratos (registration only in stage 2) ----------

  // numeric columns travel as strings in node-postgres.
  const paraBanco = (c: {
    tipo: (typeof contratos.$inferInsert)['tipo'];
    inicio: string;
    fim: string | null;
    horasIncluidas: number | null;
  }) => ({
    tipo: c.tipo,
    inicio: c.inicio,
    fim: c.fim,
    horasIncluidas: c.horasIncluidas === null ? null : String(c.horasIncluidas),
  });

  app.post(
    '/api/clientes/:id/contratos',
    { config: cadastro, schema: { params: idParamSchema, body: contratoSchema } },
    async (req, reply) => {
      const ct = await req.comoUsuario(async (tx) => {
        const c = await buscarOu404(
          tx.select().from(clientes).where(eq(clientes.id, req.params.id)),
        );
        const [novo] = await tx
          .insert(contratos)
          .values({ ...paraBanco(req.body), clienteId: c.id })
          .returning();
        if (!novo) throw new Error('contrato not created');
        await auditarCadastro(tx, req, {
          acao: 'contrato_criado',
          entidade: 'contratos',
          entidadeId: novo.id,
          clienteId: c.id,
        });
        return novo;
      });
      return reply.status(201).send({ id: ct.id });
    },
  );

  app.patch(
    '/api/contratos/:id',
    { config: cadastro, schema: { params: idParamSchema, body: contratoSchema } },
    async (req, reply) => {
      await req.comoUsuario(async (tx) => {
        const antes = await buscarOu404(
          tx.select().from(contratos).where(eq(contratos.id, req.params.id)),
        );
        await tx.update(contratos).set(paraBanco(req.body)).where(eq(contratos.id, antes.id));
        await auditarCadastro(tx, req, {
          acao: 'contrato_alterado',
          entidade: 'contratos',
          entidadeId: antes.id,
          clienteId: antes.clienteId,
          antes: {
            ...antes,
            horasIncluidas: antes.horasIncluidas === null ? null : Number(antes.horasIncluidas),
          },
          depois: req.body,
          mapa: MAPA_CONTRATO,
        });
      });
      return reply.status(204).send();
    },
  );

  for (const [acao, ativo] of [
    ['desativar', false],
    ['reativar', true],
  ] as const) {
    app.post(
      `/api/contratos/:id/${acao}`,
      { config: cadastro, schema: { params: idParamSchema } },
      async (req, reply) => {
        await req.comoUsuario(async (tx) => {
          const ct = await buscarOu404(
            tx.select().from(contratos).where(eq(contratos.id, req.params.id)),
          );
          await tx.update(contratos).set({ ativo }).where(eq(contratos.id, ct.id));
          await auditarCadastro(tx, req, {
            acao: ativo ? 'contrato_reativado' : 'contrato_desativado',
            entidade: 'contratos',
            entidadeId: ct.id,
            clienteId: ct.clienteId,
          });
        });
        return reply.status(204).send();
      },
    );
  }
}
