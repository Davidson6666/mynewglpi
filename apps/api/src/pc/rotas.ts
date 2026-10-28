// The portal of a COMPUTER (docs/acesso-pelo-pc.md): the agent proves "I am this machine" with the identity it already has and gets back a
// link that opens the portal of that machine. The link works once and lives a few minutes (LINK_PC_MIN); the first use swaps it for a short
// session (POST /api/pc/entrar, in auth/rotas.ts). Nothing here is typed or kept by a person: there is no key file and no password.
import {
  ROTULO_STATUS,
  idParamSchema,
  numeroExibido,
  type AcessoPcDaMaquina,
  type ChamadoDoPc,
  type PcEu,
  type StatusChamado,
} from '@glpi/shared';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { naoEncontrado } from '../acesso.js';
import { agente, autenticadoCliente, exigir, usuarioObrigatorio } from '../autorizacao.js';
import { chamados, clientes, maquinas, usuarios } from '../db/schema.js';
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
        if (m.includes('acesso_pc_revogado')) {
          throw new ErroHttp(409, 'O acesso por este computador foi desligado pela equipe.');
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

  // ---------- What the screens of the computer read (session of a computer only; for anyone else: "not found") ----------
  app.get('/api/pc/eu', { config: autenticadoCliente }, async (req): Promise<PcEu> => {
    const u = usuarioObrigatorio(req);
    if (!u.maquina) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
    const maquina = u.maquina;
    return req.comoUsuario(async (tx) => {
      const [c] = await tx.select({ nome: clientes.razaoSocial }).from(clientes);
      const p = await tx.execute<{ id: string; nome: string; setor: string | null }>(
        sql`select id, nome, setor from pc_pessoas()`,
      );
      return { maquina, cliente: c?.nome ?? '', pessoas: p.rows };
    });
  });

  // Every ticket about this computer, whoever opened it, as a line (no description, no comment, no author): see pc_chamados_da_maquina().
  app.get(
    '/api/pc/chamados',
    { config: autenticadoCliente },
    async (req): Promise<ChamadoDoPc[]> => {
      const u = usuarioObrigatorio(req);
      if (!u.maquina) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      const r = await req.comoUsuario((tx) =>
        tx.execute<{
          id: string;
          numero: number;
          codigo_cliente: string;
          titulo: string;
          status: StatusChamado;
          aberto_em: Date;
          resolvido_em: Date | null;
          prazo_confirmacao: Date | null;
          minha: boolean;
        }>(sql`select * from pc_chamados_da_maquina()`),
      );
      return r.rows.map((x) => ({
        id: x.id,
        numero: numeroExibido(x.codigo_cliente, x.numero),
        titulo: x.titulo,
        status: ROTULO_STATUS[x.status],
        abertoEm: new Date(x.aberto_em).toISOString(),
        resolvidoEm: x.resolvido_em ? new Date(x.resolvido_em).toISOString() : null,
        minha: x.minha,
        aguardandoConfirmacao: x.minha && x.status === 'resolvido',
        prazoConfirmacao: x.prazo_confirmacao ? new Date(x.prazo_confirmacao).toISOString() : null,
      }));
    },
  );

  // ---------- The panel of the team on the machine record ----------
  app.get(
    '/api/maquinas/:id/acesso-pc',
    { config: exigir('ver_maquinas'), schema: { params: idParamSchema } },
    async (req): Promise<AcessoPcDaMaquina> => {
      const r = await req.comoUsuario(async (tx) => {
        const [m] = await tx
          .select({
            pendente: maquinas.pendenteAprovacao,
            agente: maquinas.statusAgente,
            desligadoEm: maquinas.acessoPcRevogadoEm,
            desligadoPor: maquinas.acessoPcRevogadoPorId,
            ultimoAcessoEm: maquinas.ultimoAcessoPcEm,
          })
          .from(maquinas)
          .where(eq(maquinas.id, req.params.id));
        if (!m) return null;
        const [quem] = m.desligadoPor
          ? await tx
              .select({ nome: usuarios.nome })
              .from(usuarios)
              .where(eq(usuarios.id, m.desligadoPor))
          : [];
        const [n] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(chamados)
          .innerJoin(usuarios, eq(usuarios.id, chamados.solicitanteId))
          .where(eq(usuarios.maquinaId, req.params.id));
        return { m, quem: quem?.nome ?? null, n: n?.n ?? 0 };
      });
      if (!r) return naoEncontrado(req, 'maquinas', req.params.id);
      return {
        aprovada: !r.m.pendente,
        comAgente: r.m.agente === 'com_agente',
        ligado: r.m.desligadoEm === null,
        desligadoEm: r.m.desligadoEm ? r.m.desligadoEm.toISOString() : null,
        desligadoPor: r.quem,
        ultimoAcessoEm: r.m.ultimoAcessoEm ? r.m.ultimoAcessoEm.toISOString() : null,
        chamadosAbertos: r.n,
      };
    },
  );

  // Switch the access of one computer off or on (a lost machine, a person who should not open tickets from it). Done by the database
  // function, which also checks that the team may edit machines of this customer: anyone else gets "not found".
  for (const [caminho, funcao] of [
    ['desligar', 'pc_revogar_acesso'],
    ['religar', 'pc_religar_acesso'],
  ] as const) {
    app.post(
      `/api/maquinas/:id/acesso-pc/${caminho}`,
      {
        config: exigir('editar_maquinas'),
        schema: { params: idParamSchema, body: z.object({}).strict() },
      },
      async (req, reply) => {
        const ok = await req.comoUsuario(async (tx) => {
          const x = await tx.execute<{ ok: boolean }>(
            sql`select ${sql.raw(funcao)}(${req.params.id}::uuid) as ok`,
          );
          return x.rows[0]?.ok === true;
        });
        if (!ok) return naoEncontrado(req, 'maquinas', req.params.id);
        return reply.status(204).send();
      },
    );
  }
}
