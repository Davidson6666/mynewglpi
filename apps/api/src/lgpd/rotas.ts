// Step 13 (docs/etapa-4.md): LGPD requests (copy and deletion of one's own data) and the customer
// manager's "Acessos" panel.
//
// Who may see what: a person sees only their OWN requests (RLS), the customer manager does not see
// colleagues'. The team with `atender_solicitacoes_lgpd` (store manager and admins) handles every
// request by hand. The CONTENT of a copy, the ANONYMIZATION of a deletion and the VISIBILITY of the
// "Acessos" panel are decided by database functions (migration 0020), not by this file.
import {
  PRAZO_LGPD_DIAS,
  TEXTO_STATUS_LGPD,
  TEXTO_TIPO_LGPD,
  VALIDADE_COPIA_LGPD_DIAS,
  criarSolicitacaoLgpdSchema,
  executarExclusaoLgpdSchema,
  idParamSchema,
  recusarSolicitacaoLgpdSchema,
  type AcessoPortal,
  type LgpdPortal,
  type SolicitacaoLgpdEquipe,
  type SolicitacaoLgpdPortal,
} from '@glpi/shared';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { registrarAuditoria } from '../auditoria.js';
import { autenticadoCliente, exigir, exigirCliente } from '../autorizacao.js';
import { notificar, destinatariosSolicitacaoLgpd } from '../chamados/notificacoes.js';
import { avisarContaDesativada } from '../email/avisar-acesso.js';
import { clientes, solicitacoesLgpd, usuarioCliente, usuarios } from '../db/schema.js';
import { ErroHttp, MENSAGENS, erroPg } from '../erros.js';
import { soCliente } from '../portal/rotas.js';

const DIA = 86_400_000;
const prazoDe = (criadaEm: Date) => new Date(criadaEm.getTime() + PRAZO_LGPD_DIAS * DIA);

/** Messages for the exceptions raised by the database (migration 0020), by their code. */
const POR_CODIGO: Record<string, { status: number; mensagem: string }> = {
  lgpd_nao_encontrada: { status: 404, mensagem: 'Pedido não encontrado.' },
  lgpd_estado_invalido: { status: 409, mensagem: 'Este pedido não está em análise.' },
  lgpd_tipo_invalido: { status: 409, mensagem: 'Esta ação não serve para este tipo de pedido.' },
  lgpd_conta_compartilhada: {
    status: 409,
    mensagem: 'Esta conta está ligada a mais de um cliente. Resolva com o admin antes de excluir.',
  },
  lgpd_titular_invalido: {
    status: 409,
    mensagem: 'Só contas de cliente podem ser excluídas por aqui.',
  },
  solicitacao_transicao: {
    status: 409,
    mensagem: 'Esta mudança de situação não é permitida para este pedido.',
  },
  solicitacao_concluida: { status: 409, mensagem: 'Este pedido já foi encerrado.' },
};

/** Runs a database step and turns its known exceptions into plain answers. */
async function comMensagens<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const pg = erroPg(e);
    const conhecida = pg?.message ? POR_CODIGO[pg.message] : undefined;
    if (conhecida) throw new ErroHttp(conhecida.status, conhecida.mensagem);
    if (pg?.constraint === 'solicitacoes_lgpd_aberta_unica') {
      throw new ErroHttp(409, 'Você já tem um pedido igual em andamento.');
    }
    throw e;
  }
}

export function rotasLgpd(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const atender = exigir('atender_solicitacoes_lgpd');

  // ================= The person: "Meus dados" =================

  function paraOPortal(
    s: typeof solicitacoesLgpd.$inferSelect,
    agora: Date,
  ): SolicitacaoLgpdPortal {
    const expira = s.copiaGeradaEm !== null ? s.copiaExpiraEm : null;
    const disponivel = expira !== null && s.copiaConteudo !== null && expira > agora;
    return {
      id: s.id,
      tipo: s.tipo,
      tipoTexto: TEXTO_TIPO_LGPD[s.tipo],
      status: s.status,
      statusTexto: TEXTO_STATUS_LGPD[s.status],
      criadaEm: s.criadaEm.toISOString(),
      encerradaEm: s.concluidaEm?.toISOString() ?? null,
      prazoEm: prazoDe(s.criadaEm).toISOString(),
      motivoRecusa: s.status === 'recusada' ? s.motivoRecusa : null,
      copia: expira ? { disponivel, expiraEm: expira.toISOString(), expirou: !disponivel } : null,
    };
  }

  app.get('/api/portal/lgpd', { config: autenticadoCliente }, async (req): Promise<LgpdPortal> => {
    const u = soCliente(req);
    const agora = req.server.deps.agora?.() ?? new Date();
    const linhas = await req.comoUsuario((tx) =>
      tx
        .select()
        .from(solicitacoesLgpd)
        // RLS already limits this to the own requests; the filter says it too.
        .where(eq(solicitacoesLgpd.usuarioId, u.id))
        .orderBy(desc(solicitacoesLgpd.criadaEm))
        .limit(50),
    );
    return {
      prazoDias: PRAZO_LGPD_DIAS,
      prazoProvisorio: true,
      validadeCopiaDias: VALIDADE_COPIA_LGPD_DIAS,
      solicitacoes: linhas.map((s) => paraOPortal(s, agora)),
    };
  });

  app.post(
    '/api/portal/lgpd',
    { config: autenticadoCliente, schema: { body: criarSolicitacaoLgpdSchema } },
    async (req, reply) => {
      const u = soCliente(req);
      const agora = req.server.deps.agora?.() ?? new Date();
      const criada = await comMensagens(() =>
        req.comoUsuario(async (tx) => {
          const [vinculo] = await tx
            .select({ clienteId: usuarioCliente.clienteId })
            .from(usuarioCliente)
            .where(eq(usuarioCliente.usuarioId, u.id))
            .limit(1);
          if (!vinculo) throw new ErroHttp(403, MENSAGENS.semPermissao);
          const [s] = await tx
            .insert(solicitacoesLgpd)
            .values({ clienteId: vinculo.clienteId, usuarioId: u.id, tipo: req.body.tipo })
            .returning();
          if (!s) throw new Error('request not created');
          await registrarAuditoria(tx, {
            acao: 'solicitacao_lgpd_criada',
            usuarioId: u.id,
            entidade: 'solicitacoes_lgpd',
            entidadeId: s.id,
            clienteId: s.clienteId,
            ip: req.ip,
          });
          // The store manager and the active admins hear about it (panel). Never technicians,
          // never the customer manager, and never the Telegram group.
          await notificar(tx, {
            tipo: 'solicitacao_lgpd',
            chamadoId: s.id,
            clienteId: s.clienteId,
            destinatarios: await destinatariosSolicitacaoLgpd(tx),
          });
          return s;
        }),
      );
      return reply.status(201).send(paraOPortal(criada, agora));
    },
  );

  // The copy: only the person it is about, only while it lasts, never cached.
  app.get(
    '/api/portal/lgpd/:id/copia',
    { config: autenticadoCliente, schema: { params: idParamSchema } },
    async (req, reply) => {
      const u = soCliente(req);
      const agora = req.server.deps.agora?.() ?? new Date();
      const s = await req.comoUsuario(async (tx) => {
        const [linha] = await tx
          .select()
          .from(solicitacoesLgpd)
          .where(and(eq(solicitacoesLgpd.id, req.params.id), eq(solicitacoesLgpd.usuarioId, u.id)));
        const valida =
          linha &&
          linha.tipo === 'copia' &&
          linha.status === 'concluida' &&
          linha.copiaConteudo !== null &&
          linha.copiaExpiraEm !== null &&
          linha.copiaExpiraEm > agora;
        if (!valida) return null;
        await registrarAuditoria(tx, {
          acao: 'lgpd_copia_baixada',
          usuarioId: u.id,
          entidade: 'solicitacoes_lgpd',
          entidadeId: linha.id,
          clienteId: linha.clienteId,
          ip: req.ip,
        });
        return linha;
      });
      // Another person's request, an expired copy and an unknown id all answer the same.
      if (!s) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      const data = agora.toISOString().slice(0, 10);
      return reply
        .header('content-type', 'application/json; charset=utf-8')
        .header('content-disposition', `attachment; filename="meus-dados-${data}.json"`)
        .header('cache-control', 'no-store, private')
        .header('x-content-type-options', 'nosniff')
        .send(JSON.stringify(s.copiaConteudo, null, 2));
    },
  );

  // ================= The team: handling the requests =================

  const colunasEquipe = {
    s: solicitacoesLgpd,
    clienteNome: clientes.razaoSocial,
    pessoaNome: usuarios.nome,
    pessoaEmail: usuarios.email,
  };
  function paraAEquipe(
    l: {
      s: typeof solicitacoesLgpd.$inferSelect;
      clienteNome: string;
      pessoaNome: string;
      pessoaEmail: string;
    },
    agora: Date,
  ): SolicitacaoLgpdEquipe {
    const s = l.s;
    const aberta = s.status === 'aberta' || s.status === 'em_andamento';
    return {
      id: s.id,
      cliente: { id: s.clienteId, nome: l.clienteNome },
      pessoa: { nome: l.pessoaNome, email: l.pessoaEmail },
      tipo: s.tipo,
      tipoTexto: TEXTO_TIPO_LGPD[s.tipo],
      status: s.status,
      statusTexto: TEXTO_STATUS_LGPD[s.status],
      criadaEm: s.criadaEm.toISOString(),
      prazoEm: prazoDe(s.criadaEm).toISOString(),
      atrasada: aberta && prazoDe(s.criadaEm) < agora,
      encerradaEm: s.concluidaEm?.toISOString() ?? null,
      motivoRecusa: s.motivoRecusa,
      observacoesInternas: s.observacoesInternas,
      copia:
        s.copiaExpiraEm !== null
          ? {
              disponivel: s.copiaConteudo !== null && s.copiaExpiraEm > agora,
              expiraEm: s.copiaExpiraEm.toISOString(),
            }
          : null,
    };
  }

  app.get('/api/lgpd', { config: atender }, async (req): Promise<SolicitacaoLgpdEquipe[]> => {
    const agora = req.server.deps.agora?.() ?? new Date();
    const linhas = await req.comoUsuario((tx) =>
      tx
        .select(colunasEquipe)
        .from(solicitacoesLgpd)
        .innerJoin(clientes, eq(clientes.id, solicitacoesLgpd.clienteId))
        .innerJoin(usuarios, eq(usuarios.id, solicitacoesLgpd.usuarioId))
        .orderBy(desc(solicitacoesLgpd.criadaEm))
        .limit(200),
    );
    const abertas = linhas.filter((l) => l.s.status === 'aberta' || l.s.status === 'em_andamento');
    const encerradas = linhas.filter((l) => !abertas.includes(l));
    return [...abertas, ...encerradas].map((l) => paraAEquipe(l, agora));
  });

  /** The request must exist and be visible to the team user; otherwise the same 404. */
  async function existe(req: FastifyRequest, id: string) {
    const [s] = await req.comoUsuario((tx) =>
      tx
        .select({ id: solicitacoesLgpd.id })
        .from(solicitacoesLgpd)
        .where(eq(solicitacoesLgpd.id, id)),
    );
    if (!s) throw new ErroHttp(404, 'Pedido não encontrado.');
  }

  app.post(
    '/api/lgpd/:id/analisar',
    { config: atender, schema: { params: idParamSchema } },
    async (req, reply) => {
      await existe(req, req.params.id);
      const mudou = await comMensagens(() =>
        req.comoUsuario((tx) =>
          tx
            .update(solicitacoesLgpd)
            .set({ status: 'em_andamento' })
            // Only a request that was just received can start to be analysed.
            .where(
              and(eq(solicitacoesLgpd.id, req.params.id), eq(solicitacoesLgpd.status, 'aberta')),
            )
            .returning({ id: solicitacoesLgpd.id }),
        ),
      );
      if (mudou.length === 0) {
        throw new ErroHttp(409, 'Este pedido já está em análise ou foi encerrado.');
      }
      return reply.status(204).send();
    },
  );

  app.post(
    '/api/lgpd/:id/recusar',
    { config: atender, schema: { params: idParamSchema, body: recusarSolicitacaoLgpdSchema } },
    async (req, reply) => {
      await existe(req, req.params.id);
      await comMensagens(() =>
        req.comoUsuario((tx) =>
          tx
            .update(solicitacoesLgpd)
            .set({
              status: 'recusada',
              motivoRecusa: req.body.motivo,
              concluidaEm: sql`now()`,
            })
            .where(eq(solicitacoesLgpd.id, req.params.id)),
        ),
      );
      return reply.status(204).send();
    },
  );

  app.post(
    '/api/lgpd/:id/gerar-copia',
    { config: atender, schema: { params: idParamSchema } },
    async (req) => {
      const expira = await comMensagens(() =>
        req.comoUsuario(async (tx) => {
          const r = await tx.execute<{ expira: Date | string }>(
            sql`select lgpd_gerar_copia(${req.params.id}::uuid) as expira`,
          );
          return r.rows[0]?.expira;
        }),
      );
      return { expiraEm: new Date(expira ?? Date.now()).toISOString() };
    },
  );

  app.post(
    '/api/lgpd/:id/executar-exclusao',
    {
      config: atender,
      schema: { params: idParamSchema, body: executarExclusaoLgpdSchema },
    },
    async (req, reply) => {
      const emailAnterior = await comMensagens(() =>
        req.comoUsuario(async (tx) => {
          const r = await tx.execute<{ email: string }>(
            sql`select lgpd_executar_exclusao(${req.params.id}::uuid) as email`,
          );
          return r.rows[0]?.email;
        }),
      );
      // The account is deactivated at the moment of the approval: tell the person (step 12), at
      // the address the account had, after the change is saved.
      if (emailAnterior) await avisarContaDesativada(req, emailAnterior);
      return reply.status(204).send();
    },
  );

  // ================= "Acessos": the customer manager's panel =================

  const TEXTO_ACESSO: Record<string, string> = {
    login_sucesso: 'Entrou no sistema',
    convite_aceito: 'Aceitou um convite e criou a conta',
    chamado_aberto: 'Abriu um chamado',
    chamado_comentado: 'Comentou em um chamado',
    chamado_confirmado: 'Confirmou a solução de um chamado',
    chamado_reaberto: 'Reabriu um chamado',
    anexo_baixado: 'Baixou um anexo',
  };

  app.get(
    '/api/portal/acessos',
    { config: exigirCliente('gerenciar_equipe_cliente') },
    async (req): Promise<AcessoPortal[]> => {
      soCliente(req);
      const linhas = await req.comoUsuario(async (tx) => {
        const r = await tx.execute<{
          quando: Date | string;
          usuario: string;
          acao: string;
          dispositivo_novo: boolean;
          alvo: string | null;
        }>(sql`select * from portal_acessos(200)`);
        return r.rows;
      });
      const acessos: AcessoPortal[] = [];
      for (const l of linhas) {
        let texto = TEXTO_ACESSO[l.acao];
        if (l.acao === 'login_sucesso' && l.dispositivo_novo) {
          texto = 'Entrou em um dispositivo novo';
        }
        if (l.acao === 'usuario_desativado') {
          texto = l.alvo ? `Desativou o acesso de ${l.alvo}` : 'Desativou um acesso';
        }
        if (!texto) continue; // unknown kinds are never shown
        acessos.push({
          quando: new Date(l.quando).toISOString(),
          usuario: l.usuario,
          texto,
        });
      }
      return acessos;
    },
  );
}
