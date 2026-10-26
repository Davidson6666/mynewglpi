// Stage 5, step 7: deployment by customer code (docs/etapa-5.md, "Passo 7"). The team's side: generate (shown once) and revoke the
// secret code of a customer, see the machines that came from an installer and wait, approve or refuse them. The installer's side
// (POST /api/agente/implantar) is in rotas.ts. Every rule that matters is repeated in the database functions of
// drizzle/0026_implantacao_agente.sql; a customer user never reaches any of these routes.
import {
  formatarCodigoImplantacao,
  gerarCodigoImplantacaoSchema,
  idParamSchema,
  type CodigoImplantacaoDoCliente,
  type CodigoImplantacaoGerado,
  type EstadoCodigoImplantacao,
  type MaquinaPendente,
} from '@glpi/shared';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ALFABETO_CODIGO, TAMANHO_CODIGO } from '@glpi/shared';
import { randomInt } from 'node:crypto';
import { naoEncontrado } from '../acesso.js';
import { exigir } from '../autorizacao.js';
import { clientes, codigosImplantacao, maquinas, unidades } from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';
import { hashToken } from '../seguranca/tokens.js';

/** 16 random characters from the alphabet without 0/O and 1/I/L (about 79 bits), like the installation codes. */
export function gerarCodigoImplantacao(): string {
  let codigo = '';
  for (let i = 0; i < TAMANHO_CODIGO; i++)
    codigo += ALFABETO_CODIGO[randomInt(ALFABETO_CODIGO.length)];
  return codigo;
}

function estadoDoCodigo(c: {
  revogadoEm: Date | null;
  expiraEm: Date;
  limite: number;
  usadas: number;
}): EstadoCodigoImplantacao {
  if (c.revogadoEm) return 'revogado';
  if (c.expiraEm.getTime() <= Date.now()) return 'vencido';
  if (c.usadas >= c.limite) return 'esgotado';
  return 'ativo';
}

function mensagemDoBanco(e: unknown): string {
  const causa = (e as { cause?: { message?: string } }).cause?.message ?? '';
  return `${(e as Error).message ?? ''} ${causa}`;
}

export function rotasImplantacao(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const gerenciar = exigir('cadastrar_maquinas');

  app.get(
    '/api/clientes/:id/implantacao',
    { config: gerenciar, schema: { params: idParamSchema } },
    async (req): Promise<CodigoImplantacaoDoCliente[]> => {
      const r = await req.comoUsuario(async (tx) => {
        const [cliente] = await tx
          .select({ id: clientes.id })
          .from(clientes)
          .where(eq(clientes.id, req.params.id));
        if (!cliente) return null;
        return tx
          .select({
            id: codigosImplantacao.id,
            unidadeNome: unidades.nome,
            criadoEm: codigosImplantacao.criadoEm,
            expiraEm: codigosImplantacao.expiraEm,
            limite: codigosImplantacao.limite,
            usadas: codigosImplantacao.usadas,
            revogadoEm: codigosImplantacao.revogadoEm,
          })
          .from(codigosImplantacao)
          .innerJoin(unidades, eq(unidades.id, codigosImplantacao.unidadeId))
          .where(eq(codigosImplantacao.clienteId, req.params.id))
          .orderBy(desc(codigosImplantacao.criadoEm))
          .limit(50);
      });
      if (!r) return naoEncontrado(req, 'clientes', req.params.id);
      return r.map((c) => ({
        id: c.id,
        unidadeNome: c.unidadeNome,
        criadoEm: c.criadoEm.toISOString(),
        expiraEm: c.expiraEm.toISOString(),
        limite: c.limite,
        usadas: c.usadas,
        estado: estadoDoCodigo(c),
      }));
    },
  );

  app.post(
    '/api/clientes/:id/implantacao',
    { config: gerenciar, schema: { params: idParamSchema, body: gerarCodigoImplantacaoSchema } },
    async (req, reply): Promise<CodigoImplantacaoGerado> => {
      const codigo = gerarCodigoImplantacao();
      let r: { expira: Date; unidade: string } | null;
      try {
        r = await req.comoUsuario(async (tx) => {
          const [cliente] = await tx
            .select({ id: clientes.id })
            .from(clientes)
            .where(eq(clientes.id, req.params.id));
          if (!cliente) return null;
          const x = await tx.execute<{ o_expira_em: Date; o_unidade_nome: string }>(
            sql`select * from implantacao_gerar_codigo(${req.params.id}::uuid, ${req.body.unidadeId}::uuid, ${hashToken(codigo)}, ${req.body.dias}, ${req.body.limite})`,
          );
          const linha = x.rows[0];
          return linha
            ? { expira: new Date(linha.o_expira_em), unidade: linha.o_unidade_nome }
            : null;
        });
      } catch (e) {
        if (/unidade_inexistente/.test(mensagemDoBanco(e)))
          throw new ErroHttp(404, 'Essa unidade não existe neste cliente.');
        throw e;
      }
      if (!r) return naoEncontrado(req, 'clientes', req.params.id);
      void reply.status(201);
      return {
        codigo: formatarCodigoImplantacao(codigo),
        expiraEm: r.expira.toISOString(),
        unidadeNome: r.unidade,
        limite: req.body.limite,
      };
    },
  );

  app.delete(
    '/api/implantacao/:id',
    { config: gerenciar, schema: { params: idParamSchema } },
    async (req): Promise<{ revogado: boolean }> => {
      try {
        const revogado = await req.comoUsuario(async (tx) => {
          const x = await tx.execute<{ r: boolean }>(
            sql`select implantacao_revogar_codigo(${req.params.id}::uuid) as r`,
          );
          return x.rows[0]?.r === true;
        });
        return { revogado };
      } catch (e) {
        if (/sem_permissao/.test(mensagemDoBanco(e)))
          throw new ErroHttp(404, MENSAGENS.naoEncontrado);
        throw e;
      }
    },
  );

  // The machines that came from an installer and wait for the team, inside the portfolio of who asks.
  app.get(
    '/api/maquinas-pendentes',
    { config: gerenciar },
    async (req): Promise<MaquinaPendente[]> => {
      const linhas = await req.comoUsuario((tx) =>
        tx
          .select({
            id: maquinas.id,
            nome: maquinas.nome,
            clienteId: maquinas.clienteId,
            clienteNome: clientes.razaoSocial,
            unidadeNome: unidades.nome,
            ultimoContatoEm: maquinas.ultimoContatoEm,
            ipInterno: maquinas.ipInterno,
            sistemaOperacional: maquinas.sistemaOperacional,
            criadaEm: sql<Date>`(select min(e.ocorrido_em) from eventos_maquina e where e.maquina_id = ${maquinas.id})`,
          })
          .from(maquinas)
          .innerJoin(clientes, eq(clientes.id, maquinas.clienteId))
          .innerJoin(unidades, eq(unidades.id, maquinas.unidadeId))
          .where(and(eq(maquinas.pendenteAprovacao, true), eq(maquinas.ativo, true)))
          .orderBy(asc(clientes.razaoSocial), asc(maquinas.nome))
          .limit(200),
      );
      return linhas.map((m) => ({
        id: m.id,
        nome: m.nome,
        clienteId: m.clienteId,
        clienteNome: m.clienteNome,
        unidadeNome: m.unidadeNome,
        criadaEm: new Date(m.criadaEm).toISOString(),
        ultimoContatoEm: m.ultimoContatoEm?.toISOString() ?? null,
        ipInterno: m.ipInterno,
        sistemaOperacional: m.sistemaOperacional,
      }));
    },
  );

  for (const [acao, funcao] of [
    ['aprovar', 'maquina_aprovar'],
    ['recusar', 'maquina_recusar'],
  ] as const) {
    app.post(
      `/api/maquinas/:id/${acao}`,
      { config: gerenciar, schema: { params: idParamSchema } },
      async (req): Promise<{ feito: boolean }> => {
        try {
          const feito = await req.comoUsuario(async (tx) => {
            const x = await tx.execute<{ r: boolean }>(
              sql`select ${sql.raw(funcao)}(${req.params.id}::uuid) as r`,
            );
            return x.rows[0]?.r === true;
          });
          return { feito };
        } catch (e) {
          if (/sem_permissao/.test(mensagemDoBanco(e)))
            return naoEncontrado(req, 'maquinas', req.params.id);
          throw e;
        }
      },
    );
  }
}
