// Customer portal API (docs/etapa-4.md, step 7): home, ticket list and ticket detail.
//
// Authorization is the one tested in step 4, applied twice:
//  - the database (RLS) shows a customer user only: tickets of released units; the ones they
//    opened (common user) or all of those units (customer manager); never internal comments;
//  - this module filters again (requester or manager of that customer), as CLAUDE.md asks.
// Nothing here selects an internal column: the response is built field by field.
// Read-only on purpose: confirming and reopening arrive in step 9.
import {
  EVENTOS_VISIVEIS_CLIENTE,
  ROTULO_URGENCIA,
  ehStatus,
  formatarDataHoraCliente,
  idParamSchema,
  numeroExibido,
  precisaDeAcao,
  primeiroNome,
  statusParaCliente,
  type ChamadoPortalDetalhe,
  type ChamadoPortalResumo,
  type EventoPortal,
  type InicioPortal,
} from '@glpi/shared';
import { and, asc, desc, eq, inArray, ne, or, type SQL } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { naoEncontrado } from '../acesso.js';
import { exigirCliente, usuarioObrigatorio } from '../autorizacao.js';
import type { Tx } from '../db/cliente.js';
import {
  chamadoComentarios,
  chamadoEventos,
  chamados,
  clientes,
  maquinas,
  unidades,
  usuarioCliente,
  usuarios,
  visitas,
} from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';

const listarSchema = z.object({ encerrados: z.stringbool().default(false) });

/** The portal is for customer users. The team has its own screens and API. */
function soCliente(req: FastifyRequest) {
  const u = usuarioObrigatorio(req);
  if (u.tipo !== 'cliente') throw new ErroHttp(403, MENSAGENS.semPermissao);
  return u;
}

/** Application-level scope: tickets the user opened, plus every ticket of customers they manage. */
async function escopo(tx: Tx, usuarioId: string): Promise<SQL | undefined> {
  const gestor = (
    await tx
      .select({ id: usuarioCliente.clienteId })
      .from(usuarioCliente)
      .where(
        and(eq(usuarioCliente.usuarioId, usuarioId), eq(usuarioCliente.eGestorDoCliente, true)),
      )
  ).map((x) => x.id);
  return gestor.length
    ? or(eq(chamados.solicitanteId, usuarioId), inArray(chamados.clienteId, gestor))
    : eq(chamados.solicitanteId, usuarioId);
}

// Only these columns are read. Internal ones (confirmed urgency, SLA deadlines, assignee id,
// first-response data) are never selected.
const COLUNAS = {
  id: chamados.id,
  numero: chamados.numero,
  codigoCliente: clientes.codigoCliente,
  titulo: chamados.titulo,
  descricao: chamados.descricao,
  urgencia: chamados.urgenciaDeclarada,
  status: chamados.status,
  tecnico: usuarios.nome,
  unidade: unidades.nome,
  maquina: maquinas.nome,
  abertoEm: chamados.abertoEm,
  resumoSolucao: chamados.resumoSolucao,
  prazoConfirmacao: chamados.prazoConfirmacao,
};

function consulta(tx: Tx, onde: (SQL | undefined)[]) {
  return tx
    .select(COLUNAS)
    .from(chamados)
    .innerJoin(clientes, eq(clientes.id, chamados.clienteId))
    .leftJoin(unidades, eq(unidades.id, chamados.unidadeId))
    .leftJoin(maquinas, eq(maquinas.id, chamados.maquinaId))
    .leftJoin(usuarios, eq(usuarios.id, chamados.responsavelId))
    .where(and(...onde));
}

type Linha = Awaited<ReturnType<typeof consulta>>[number];

/** Latest scheduled visit per ticket, for "Visita marcada para ...". */
async function visitasMarcadas(tx: Tx, ids: string[]): Promise<Map<string, Date>> {
  const m = new Map<string, Date>();
  if (!ids.length) return m;
  const r = await tx
    .select({ chamadoId: visitas.chamadoId, em: visitas.agendadaPara })
    .from(visitas)
    .where(inArray(visitas.chamadoId, ids))
    .orderBy(asc(visitas.agendadaPara));
  // Ascending order: the last one wins, i.e. the latest scheduled visit.
  for (const v of r) if (v.em) m.set(v.chamadoId, v.em);
  return m;
}

function resumo(l: Linha, visita: Date | undefined): ChamadoPortalResumo {
  const tecnico = primeiroNome(l.tecnico);
  return {
    id: l.id,
    numero: numeroExibido(l.codigoCliente, l.numero),
    titulo: l.titulo,
    urgencia: ROTULO_URGENCIA[l.urgencia],
    statusTexto: statusParaCliente(l.status, {
      tecnico,
      visitaEm: visita ? formatarDataHoraCliente(visita) : null,
    }),
    precisaDeAcao: precisaDeAcao(l.status),
    encerrado: l.status === 'fechado',
    tecnico,
    unidade: l.unidade,
    maquina: l.maquina,
    abertoEm: l.abertoEm.toISOString(),
  };
}

async function resumos(tx: Tx, linhas: Linha[]): Promise<ChamadoPortalResumo[]> {
  const visita = await visitasMarcadas(
    tx,
    linhas.filter((l) => l.status === 'visita_agendada').map((l) => l.id),
  );
  return linhas.map((l) => resumo(l, visita.get(l.id)));
}

/** Timeline in customer language. Built from a whitelist: `dados` never goes out as it is. */
function textoDoEvento(tipo: string, dados: unknown): string | null {
  switch (tipo) {
    case 'aberto':
      return 'Chamado aberto';
    case 'status_alterado': {
      const para = (dados as { para?: unknown } | null)?.para;
      return ehStatus(para) ? statusParaCliente(para) : null;
    }
    case 'resolvido':
      return 'Marcado como resolvido';
    case 'confirmado':
      return 'Solução confirmada';
    case 'fechado_automaticamente':
      return 'Encerrado automaticamente por falta de resposta';
    case 'reaberto':
      return 'Chamado reaberto';
    case 'reaberto_como_novo':
      return 'Um novo chamado foi aberto para continuar este';
    default:
      return null;
  }
}

export function rotasPortal(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const ver = exigirCliente('ver_chamados');
  const naoEncerrado = ne(chamados.status, 'fechado');

  // ---------- Home: what needs the customer, and what is going on ----------
  app.get('/api/portal/inicio', { config: ver }, async (req): Promise<InicioPortal> => {
    const u = soCliente(req);
    return req.comoUsuario(async (tx) => {
      const linhas = await consulta(tx, [await escopo(tx, u.id), naoEncerrado]).orderBy(
        desc(chamados.abertoEm),
      );
      const todos = await resumos(tx, linhas);
      return {
        precisaDeAcao: todos.filter((c) => c.precisaDeAcao),
        emAndamento: todos.filter((c) => !c.precisaDeAcao),
        vazio: todos.length === 0,
      };
    });
  });

  // ---------- List ----------
  app.get(
    '/api/portal/chamados',
    { config: ver, schema: { querystring: listarSchema } },
    async (req): Promise<ChamadoPortalResumo[]> => {
      const u = soCliente(req);
      return req.comoUsuario(async (tx) => {
        const linhas = await consulta(tx, [
          await escopo(tx, u.id),
          req.query.encerrados ? undefined : naoEncerrado,
        ])
          .orderBy(desc(chamados.abertoEm))
          .limit(100);
        return resumos(tx, linhas);
      });
    },
  );

  // ---------- Detail ----------
  app.get(
    '/api/portal/chamados/:id',
    { config: ver, schema: { params: idParamSchema } },
    async (req): Promise<ChamadoPortalDetalhe> => {
      const u = soCliente(req);
      const r = await req.comoUsuario(async (tx) => {
        const [l] = await consulta(tx, [await escopo(tx, u.id), eq(chamados.id, req.params.id)]);
        if (!l) return null;
        const [base] = await resumos(tx, [l]);
        if (!base) return null;

        const eventos = await tx
          .select({
            tipo: chamadoEventos.tipo,
            dados: chamadoEventos.dados,
            em: chamadoEventos.criadoEm,
          })
          .from(chamadoEventos)
          .where(eq(chamadoEventos.chamadoId, l.id))
          .orderBy(asc(chamadoEventos.criadoEm));
        const linhaDoTempo: EventoPortal[] = [];
        for (const e of eventos) {
          if (!(EVENTOS_VISIVEIS_CLIENTE as readonly string[]).includes(e.tipo)) continue;
          const texto = textoDoEvento(e.tipo, e.dados);
          if (texto) linhaDoTempo.push({ texto, em: e.em.toISOString() });
        }

        // Public comments only: `interno = false` is asked for explicitly, on top of RLS, and
        // the column itself is never selected.
        const cs = await tx
          .select({
            id: chamadoComentarios.id,
            texto: chamadoComentarios.texto,
            criadoEm: chamadoComentarios.criadoEm,
            autorId: chamadoComentarios.autorId,
            autor: usuarios.nome,
            tipo: usuarios.tipo,
          })
          .from(chamadoComentarios)
          .innerJoin(usuarios, eq(usuarios.id, chamadoComentarios.autorId))
          .where(and(eq(chamadoComentarios.chamadoId, l.id), eq(chamadoComentarios.interno, false)))
          .orderBy(asc(chamadoComentarios.criadoEm));

        const concluido = l.status === 'resolvido' || l.status === 'fechado';
        const detalhe: ChamadoPortalDetalhe = {
          ...base,
          descricao: l.descricao,
          resumoSolucao: concluido ? l.resumoSolucao : null,
          prazoConfirmacaoEm:
            l.status === 'resolvido' && l.prazoConfirmacao
              ? l.prazoConfirmacao.toISOString()
              : null,
          linhaDoTempo,
          comentarios: cs.map((c) => ({
            id: c.id,
            autor: c.autorId === u.id ? 'Você' : (primeiroNome(c.autor) ?? 'Equipe'),
            daEquipe: c.tipo === 'equipe',
            texto: c.texto,
            criadoEm: c.criadoEm.toISOString(),
          })),
        };
        return detalhe;
      });
      // Not visible (other customer, unit not released, a colleague's ticket for a common
      // user) or unknown: the same 404; existing ones are audited as acesso_negado.
      if (!r) return naoEncontrado(req, 'chamados', req.params.id);
      return r;
    },
  );
}
