// Stage 5, step 9, parts 2 and 3 (docs/etapa-5.md "Passo 9"): who uses each computer. The installer tells the names while the machine
// waits for approval; the team adds, links a name to a portal account of the SAME customer, and removes. A customer user reads only the
// rows linked to their own account (the portal machine list says "minha"); no route here is open to a customer. The rules that matter are
// repeated in drizzle/0030_pessoas_da_maquina.sql (policies, trigger and the function the installer calls).
import {
  idParamSchema,
  idPessoaParamSchema,
  informarPessoasSchema,
  ligarPessoaSchema,
  pessoaDaMaquinaEntradaSchema,
  type PessoasDaMaquina,
} from '@glpi/shared';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { naoEncontrado } from '../acesso.js';
import { registrarAuditoria } from '../auditoria.js';
import { agente, exigir, usuarioObrigatorio } from '../autorizacao.js';
import type { Tx } from '../db/cliente.js';
import { maquinaPessoas, maquinas, usuarioCliente, usuarios } from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';

function mensagemDoBanco(e: unknown): string {
  const causa = (e as { cause?: { message?: string; code?: string } }).cause;
  return `${(e as Error).message ?? ''} ${causa?.message ?? ''} ${causa?.code ?? ''}`;
}

const RECUSAS: Record<string, { status: number; texto: string }> = {
  pessoas_limite: {
    status: 409,
    texto: 'Esta máquina já tem 10 pessoas na lista. Remova alguma antes.',
  },
  pessoa_conta_invalida: {
    status: 422,
    texto: 'Essa conta não é de um usuário ativo deste cliente.',
  },
  maquina_pessoas_conta_unica: {
    status: 409,
    texto: 'Essa conta já está ligada a outra pessoa desta máquina.',
  },
  maquina_ja_aprovada: {
    status: 409,
    texto: 'Esta máquina já foi aprovada. Peça à equipe para ajustar quem usa na ficha da máquina.',
  },
  pessoas_invalidas: { status: 422, texto: 'A lista de pessoas não é válida.' },
};

function recusa(e: unknown): ErroHttp | null {
  const m = mensagemDoBanco(e);
  for (const [chave, r] of Object.entries(RECUSAS)) {
    if (m.includes(chave)) return new ErroHttp(r.status, r.texto);
  }
  return null;
}

export function rotasPessoasDaMaquina(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const ver = exigir('ver_maquinas');
  const gerenciar = exigir('cadastrar_maquinas');

  async function carregar(tx: Tx, maquinaId: string): Promise<PessoasDaMaquina | null> {
    const [m] = await tx
      .select({ id: maquinas.id, clienteId: maquinas.clienteId })
      .from(maquinas)
      .where(eq(maquinas.id, maquinaId));
    if (!m) return null;
    const pessoas = await tx
      .select({
        id: maquinaPessoas.id,
        nome: maquinaPessoas.nome,
        setor: maquinaPessoas.setor,
        email: maquinaPessoas.email,
        informadoPor: maquinaPessoas.informadoPor,
        usuarioId: maquinaPessoas.usuarioId,
        usuarioNome: usuarios.nome,
      })
      .from(maquinaPessoas)
      .leftJoin(usuarios, eq(usuarios.id, maquinaPessoas.usuarioId))
      .where(eq(maquinaPessoas.maquinaId, m.id))
      .orderBy(asc(maquinaPessoas.criadoEm), asc(maquinaPessoas.nome));
    const contas = await tx
      .select({ id: usuarios.id, nome: usuarios.nome, email: usuarios.email })
      .from(usuarioCliente)
      .innerJoin(usuarios, eq(usuarios.id, usuarioCliente.usuarioId))
      .where(
        and(
          eq(usuarioCliente.clienteId, m.clienteId),
          eq(usuarios.tipo, 'cliente'),
          eq(usuarios.ativo, true),
          isNull(usuarios.maquinaId),
        ),
      )
      .orderBy(asc(usuarios.nome));
    return {
      pessoas: pessoas.map((p) => ({
        ...p,
        informadoPor: p.informadoPor === 'instalador' ? 'instalador' : 'equipe',
      })),
      contas,
    };
  }

  /** Every change of the list goes to the audit, with the name of the field and never a value. */
  async function auditar(
    tx: Tx,
    req: FastifyRequest,
    maquinaId: string,
    clienteId: string,
  ): Promise<void> {
    await registrarAuditoria(tx, {
      acao: 'maquina_alterada',
      usuarioId: usuarioObrigatorio(req).id,
      entidade: 'maquinas',
      entidadeId: maquinaId,
      clienteId,
      ip: req.ip,
      detalhes: { alteracoes: [{ campo: 'pessoas_da_maquina', alterado: true }] },
    });
  }

  app.get(
    '/api/maquinas/:id/pessoas',
    { config: ver, schema: { params: idParamSchema } },
    async (req): Promise<PessoasDaMaquina> => {
      const r = await req.comoUsuario((tx) => carregar(tx, req.params.id));
      if (!r) return naoEncontrado(req, 'maquinas', req.params.id);
      return r;
    },
  );

  app.post(
    '/api/maquinas/:id/pessoas',
    { config: gerenciar, schema: { params: idParamSchema, body: pessoaDaMaquinaEntradaSchema } },
    async (req, reply): Promise<PessoasDaMaquina> => {
      try {
        const r = await req.comoUsuario(async (tx) => {
          const [m] = await tx
            .select({ clienteId: maquinas.clienteId })
            .from(maquinas)
            .where(eq(maquinas.id, req.params.id));
          if (!m) return null;
          await tx.insert(maquinaPessoas).values({
            clienteId: m.clienteId,
            maquinaId: req.params.id,
            nome: req.body.nome,
            setor: req.body.setor ?? null,
            email: req.body.email ?? null,
            informadoPor: 'equipe',
          });
          await auditar(tx, req, req.params.id, m.clienteId);
          return carregar(tx, req.params.id);
        });
        if (!r) return naoEncontrado(req, 'maquinas', req.params.id);
        return reply.status(201).send(r);
      } catch (e) {
        throw recusa(e) ?? e;
      }
    },
  );

  // Link a name to a portal account of the same customer (or unlink with null).
  app.patch(
    '/api/maquinas/:id/pessoas/:pessoaId',
    { config: gerenciar, schema: { params: idPessoaParamSchema, body: ligarPessoaSchema } },
    async (req): Promise<PessoasDaMaquina> => {
      try {
        const r = await req.comoUsuario(async (tx) => {
          const [m] = await tx
            .select({ clienteId: maquinas.clienteId })
            .from(maquinas)
            .where(eq(maquinas.id, req.params.id));
          if (!m) return null;
          const ligar = req.body.usuarioId !== null;
          const alteradas = await tx
            .update(maquinaPessoas)
            .set({
              usuarioId: req.body.usuarioId,
              ligadoPorId: ligar ? usuarioObrigatorio(req).id : null,
              ligadoEm: ligar ? sql`now()` : null,
            })
            .where(
              and(
                eq(maquinaPessoas.id, req.params.pessoaId),
                eq(maquinaPessoas.maquinaId, req.params.id),
              ),
            )
            .returning({ id: maquinaPessoas.id });
          if (alteradas.length === 0) return null;
          await auditar(tx, req, req.params.id, m.clienteId);
          return carregar(tx, req.params.id);
        });
        if (!r) return naoEncontrado(req, 'maquinas', req.params.id);
        return r;
      } catch (e) {
        throw recusa(e) ?? e;
      }
    },
  );

  app.delete(
    '/api/maquinas/:id/pessoas/:pessoaId',
    { config: gerenciar, schema: { params: idPessoaParamSchema } },
    async (req, reply) => {
      const achou = await req.comoUsuario(async (tx) => {
        const [m] = await tx
          .select({ clienteId: maquinas.clienteId })
          .from(maquinas)
          .where(eq(maquinas.id, req.params.id));
        if (!m) return false;
        const apagadas = await tx
          .delete(maquinaPessoas)
          .where(
            and(
              eq(maquinaPessoas.id, req.params.pessoaId),
              eq(maquinaPessoas.maquinaId, req.params.id),
            ),
          )
          .returning({ id: maquinaPessoas.id });
        if (apagadas.length === 0) return false;
        await auditar(tx, req, req.params.id, m.clienteId);
        return true;
      });
      if (!achou) return naoEncontrado(req, 'maquinas', req.params.id);
      return reply.status(204).send();
    },
  );

  // ---------- The installer ----------
  app.post(
    '/api/agente/pessoas',
    { config: agente, schema: { body: informarPessoasSchema } },
    async (req): Promise<{ total: number }> => {
      if (!req.credencialAgente) throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
      const { tokenHash, impressao } = req.credencialAgente;
      let total: number | null;
      try {
        total = await req.comoUsuario(async (tx) => {
          const x = await tx.execute<{ r: number | null }>(
            sql`select agente_informar_pessoas(${tokenHash}, ${impressao}, ${JSON.stringify(req.body.pessoas)}::jsonb) as r`,
          );
          return x.rows[0]?.r ?? null;
        });
      } catch (e) {
        throw recusa(e) ?? e;
      }
      // The transaction ended before the 401 is raised, so a clone revocation made by the function is kept.
      if (total === null) throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
      return { total };
    },
  );
}
