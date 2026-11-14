// The network map of a customer (David, 2026-11-14; docs/superpowers/specs/2026-11-14-mapa-de-rede-design.md): an ORGANIZED LIST by unit and
// sector with the machines (main IP, how they connect, online) and the network equipment of the customer sheet, plus the warnings that the
// shared rules work out. Read only, team only, inside the portfolio (row level security does the filtering); nothing here changes data.
import {
  avisosDeRede,
  idParamSchema,
  type EquipamentoDaRede,
  type EquipamentoNaRede,
  type MaquinaDaRede,
  type MaquinaNaRede,
  type RedeDoCliente,
  type SetorDaRede,
  type UnidadeDaRede,
} from '@glpi/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { naoEncontrado } from '../acesso.js';
import { conexoesDasMaquinas } from '../agente/notas.js';
import { exigir } from '../autorizacao.js';
import { clientes, fichaAtivos, maquinas, setores, unidades } from '../db/schema.js';

const leitura = exigir('ver_clientes_carteira', 'ver_todos_clientes');

const porNome = (a: { nome: string | null }, b: { nome: string | null }) =>
  (a.nome ?? '').localeCompare(b.nome ?? '', 'pt-BR');

export function rotasRede(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/api/clientes/:id/rede',
    { config: leitura, schema: { params: idParamSchema } },
    async (req): Promise<RedeDoCliente> => {
      const clienteId = req.params.id;
      const r = await req.comoUsuario(async (tx) => {
        const [c] = await tx
          .select({ id: clientes.id })
          .from(clientes)
          .where(eq(clientes.id, clienteId));
        if (!c) return null;
        const us = await tx.select().from(unidades).where(eq(unidades.clienteId, clienteId));
        const ss = await tx.select().from(setores).where(eq(setores.clienteId, clienteId));
        // Only machines that can answer: active and approved.
        const ms = await tx
          .select({
            id: maquinas.id,
            nome: maquinas.nome,
            unidadeId: maquinas.unidadeId,
            setorId: maquinas.setorId,
            ip: maquinas.ipInterno,
            statusAgente: maquinas.statusAgente,
            ultimoContatoEm: maquinas.ultimoContatoEm,
          })
          .from(maquinas)
          .where(
            and(
              eq(maquinas.clienteId, clienteId),
              eq(maquinas.ativo, true),
              eq(maquinas.pendenteAprovacao, false),
            ),
          );
        // Explicit columns: the encrypted password column is not selectable by the application role.
        const es = await tx
          .select({
            id: fichaAtivos.id,
            nome: fichaAtivos.nome,
            tipo: fichaAtivos.tipo,
            marcaModelo: fichaAtivos.marcaModelo,
            ipAcesso: fichaAtivos.ipAcesso,
            unidadeId: fichaAtivos.unidadeId,
            setorId: fichaAtivos.setorId,
          })
          .from(fichaAtivos)
          .where(eq(fichaAtivos.clienteId, clienteId))
          .orderBy(asc(fichaAtivos.posicao));
        const conexoes = await conexoesDasMaquinas(
          tx,
          ms.map((m) => m.id),
        );
        return { us, ss, ms, es, conexoes };
      });
      if (!r) return naoEncontrado(req, 'clientes', clienteId);

      const maquinaNaRede = (m: (typeof r.ms)[number]): MaquinaNaRede => ({
        id: m.id,
        nome: m.nome,
        ip: m.ip,
        conexao: r.conexoes.get(m.id) ?? null,
        statusAgente: m.statusAgente,
        ultimoContatoEm: m.ultimoContatoEm ? m.ultimoContatoEm.toISOString() : null,
      });
      const equipamentoNaRede = (e: (typeof r.es)[number]): EquipamentoNaRede => ({
        id: e.id,
        nome: e.nome,
        tipo: e.tipo,
        marcaModelo: e.marcaModelo,
        ipAcesso: e.ipAcesso,
      });

      const unidadesDaRede: UnidadeDaRede[] = [...r.us].sort(porNome).map((u) => {
        const daUnidade = r.ms.filter((m) => m.unidadeId === u.id);
        const equipDaUnidade = r.es.filter((e) => e.unidadeId === u.id);
        const montar = (id: string | null, nome: string): SetorDaRede => ({
          id,
          nome,
          maquinas: daUnidade
            .filter((m) => m.setorId === id)
            .sort(porNome)
            .map(maquinaNaRede),
          equipamentos: equipDaUnidade.filter((e) => e.setorId === id).map(equipamentoNaRede),
        });
        // "Sem setor" first (like the list of machines), then the sectors that have something in them.
        const lista = [
          montar(null, 'Sem setor'),
          ...r.ss
            .filter((s) => s.unidadeId === u.id)
            .sort(porNome)
            .map((s) => montar(s.id, s.nome)),
        ].filter((s) => s.maquinas.length > 0 || s.equipamentos.length > 0);
        return { id: u.id, nome: u.nome, ativa: u.ativo, setores: lista };
      });

      const paraAvisos: MaquinaDaRede[] = r.ms.map((m) => ({
        id: m.id,
        nome: m.nome,
        unidadeId: m.unidadeId,
        ip: m.ip,
        temAgente: m.statusAgente === 'com_agente',
      }));
      const equipParaAvisos: EquipamentoDaRede[] = r.es.map((e) => ({
        id: e.id,
        nome: e.nome ?? e.tipo,
        unidadeId: e.unidadeId,
        ipAcesso: e.ipAcesso,
      }));

      return {
        // A unit with nothing in it and already switched off is not worth a block.
        unidades: unidadesDaRede.filter((u) => u.ativa || u.setores.length > 0),
        semLocal: r.es.filter((e) => e.unidadeId === null).map(equipamentoNaRede),
        avisos: avisosDeRede(paraAvisos, equipParaAvisos),
      };
    },
  );
}
