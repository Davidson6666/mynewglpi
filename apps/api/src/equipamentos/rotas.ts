// Stage 6 (docs/etapa-6.md, "Entrada e saída de equipamento"; D8). The team registers a piece of customer equipment coming into the store
// and, later, going out; each piece is tied to a ticket. The rules (no exit without an entry, the exit once, nothing deleted, only the
// team) are repeated by the database in drizzle/0033_equipamentos_emprestimo.sql.
import {
  idParamSchema,
  registrarEntradaSchema,
  registrarSaidaSchema,
  type EquipamentoDoChamado,
} from '@glpi/shared';
import { asc, desc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { naoEncontrado } from '../acesso.js';
import { exigir, usuarioObrigatorio } from '../autorizacao.js';
import type { Tx } from '../db/cliente.js';
import { chamados, equipamentosEmprestimo, maquinas, usuarios } from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';

function mensagemDoBanco(e: unknown): string {
  const causa = (e as { cause?: { message?: string; constraint?: string } }).cause;
  return `${(e as Error).message ?? ''} ${causa?.message ?? ''} ${causa?.constraint ?? ''}`;
}

function recusa(e: unknown): ErroHttp | null {
  const m = mensagemDoBanco(e);
  if (m.includes('equipamento_chamado_fechado')) {
    return new ErroHttp(
      409,
      'Este chamado já está fechado. Reabra o chamado antes de registrar a entrada.',
    );
  }
  if (m.includes('equipamento_ja_devolvido')) {
    return new ErroHttp(409, 'Este equipamento já foi devolvido.');
  }
  if (m.includes('equipamentos_maquina_fk')) {
    return new ErroHttp(400, 'A máquina não pertence ao cliente deste chamado.');
  }
  if (m.includes('row-level security')) return new ErroHttp(404, MENSAGENS.naoEncontrado);
  return null;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function rotasEquipamentos(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const ver = exigir('ver_chamados');
  const atender = exigir('atender_chamados');
  const recebedor = alias(usuarios, 'recebedor');
  const devolvedor = alias(usuarios, 'devolvedor');

  function lista(tx: Tx, onde: ReturnType<typeof eq>) {
    return tx
      .select({
        id: equipamentosEmprestimo.id,
        descricao: equipamentosEmprestimo.descricao,
        identificacao: equipamentosEmprestimo.identificacao,
        maquina: maquinas.nome,
        entregouPor: equipamentosEmprestimo.entreguePor,
        recebidoPor: recebedor.nome,
        entradaEm: equipamentosEmprestimo.entradaEm,
        saidaEm: equipamentosEmprestimo.saidaEm,
        devolvidoA: equipamentosEmprestimo.devolvidoA,
        devolvidoPor: devolvedor.nome,
        motivoDaSaida: equipamentosEmprestimo.motivoDaSaida,
      })
      .from(equipamentosEmprestimo)
      .innerJoin(recebedor, eq(recebedor.id, equipamentosEmprestimo.recebidoPorId))
      .leftJoin(devolvedor, eq(devolvedor.id, equipamentosEmprestimo.devolvidoPorId))
      .leftJoin(maquinas, eq(maquinas.id, equipamentosEmprestimo.maquinaId))
      .where(onde)
      .orderBy(desc(equipamentosEmprestimo.entradaEm), asc(equipamentosEmprestimo.descricao));
  }

  const paraTela = (l: Awaited<ReturnType<typeof lista>>[number]): EquipamentoDoChamado => ({
    ...l,
    entradaEm: l.entradaEm.toISOString(),
    saidaEm: iso(l.saidaEm),
  });

  app.get(
    '/api/chamados/:id/equipamentos',
    { config: ver, schema: { params: idParamSchema } },
    async (req): Promise<EquipamentoDoChamado[]> => {
      if (usuarioObrigatorio(req).tipo !== 'equipe')
        throw new ErroHttp(403, MENSAGENS.semPermissao);
      const r = await req.comoUsuario(async (tx) => {
        const [c] = await tx
          .select({ id: chamados.id })
          .from(chamados)
          .where(eq(chamados.id, req.params.id));
        return c
          ? (await lista(tx, eq(equipamentosEmprestimo.chamadoId, c.id))).map(paraTela)
          : null;
      });
      if (!r) return naoEncontrado(req, 'chamados', req.params.id);
      return r;
    },
  );

  app.post(
    '/api/chamados/:id/equipamentos',
    { config: atender, schema: { params: idParamSchema, body: registrarEntradaSchema } },
    async (req, reply): Promise<EquipamentoDoChamado> => {
      const u = usuarioObrigatorio(req);
      try {
        const r = await req.comoUsuario(async (tx) => {
          const [c] = await tx
            .select({ id: chamados.id, clienteId: chamados.clienteId })
            .from(chamados)
            .where(eq(chamados.id, req.params.id));
          if (!c) return null;
          const [novo] = await tx
            .insert(equipamentosEmprestimo)
            .values({
              clienteId: c.clienteId,
              chamadoId: c.id,
              maquinaId: req.body.maquinaId ?? null,
              descricao: req.body.descricao,
              identificacao: req.body.identificacao ?? null,
              entreguePor: req.body.entreguePor,
              recebidoPorId: u.id,
            })
            .returning({ id: equipamentosEmprestimo.id });
          if (!novo) return null;
          const [l] = await lista(tx, eq(equipamentosEmprestimo.id, novo.id));
          return l ? paraTela(l) : null;
        });
        if (!r) return naoEncontrado(req, 'chamados', req.params.id);
        return reply.status(201).send(r);
      } catch (e) {
        throw recusa(e) ?? e;
      }
    },
  );

  app.post(
    '/api/equipamentos/:id/saida',
    { config: atender, schema: { params: idParamSchema, body: registrarSaidaSchema } },
    async (req): Promise<EquipamentoDoChamado> => {
      const u = usuarioObrigatorio(req);
      try {
        const r = await req.comoUsuario(async (tx) => {
          const [antes] = await tx
            .select({ id: equipamentosEmprestimo.id })
            .from(equipamentosEmprestimo)
            .where(eq(equipamentosEmprestimo.id, req.params.id));
          if (!antes) return null;
          await tx
            .update(equipamentosEmprestimo)
            .set({
              // The database puts its own clock on the exit; this value only marks "closed".
              saidaEm: new Date(),
              devolvidoA: req.body.devolvidoA,
              devolvidoPorId: u.id,
              motivoDaSaida: req.body.motivo,
            })
            .where(eq(equipamentosEmprestimo.id, req.params.id));
          const [l] = await lista(tx, eq(equipamentosEmprestimo.id, req.params.id));
          return l ? paraTela(l) : null;
        });
        if (!r) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
        return r;
      } catch (e) {
        throw recusa(e) ?? e;
      }
    },
  );
}
