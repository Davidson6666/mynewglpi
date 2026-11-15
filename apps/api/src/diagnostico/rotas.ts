// Diagnosis and logs (David, 2026-11-15; docs/superpowers/specs/2026-11-15-diagnostico-e-logs-design.md). The agent sends only a fixed code and a
// date (its own endpoint, never the inventory); the team reads the events with the recipe (cause and steps) of the catalog of the shared package.
// Team only, inside the portfolio (row level security); a customer user gets the 404 of a missing route. Reading the events of a customer is audited.
import {
  descreverErroDoWindows,
  enviarEventosSchema,
  idParamSchema,
  interpretarCodigoDeInstalacao,
  receitaDoCodigo,
  type EventoDeDiagnostico,
  type NivelDiagnostico,
  type Receita,
  type RespostaDoCodigoDeInstalacao,
} from '@glpi/shared';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { naoEncontrado } from '../acesso.js';
import { registrarAuditoria } from '../auditoria.js';
import { agente, exigir } from '../autorizacao.js';
import { agenteEventos, clientes, maquinas } from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';

const ver = exigir('ver_maquinas');

const consultaSchema = z
  .object({
    clienteId: z.uuid().optional(),
    codigo: z
      .string()
      .regex(/^[A-Z][A-Z_]{2,39}$/, 'Código inválido.')
      .optional(),
    dias: z.coerce.number().int().min(1).max(30).default(30),
  })
  .strict();
const codigoParamSchema = z.object({ codigo: z.string().max(60) }).strict();
const codigoDeInstalacaoSchema = z.object({ codigo: z.string().max(80) }).strict();

const LIMITE_DA_LISTA = 200;

function credencial(req: FastifyRequest): { tokenHash: string; impressao: string } {
  if (!req.credencialAgente) throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
  return req.credencialAgente;
}

/** The line of the screen: the recipe is not repeated in each event, only its level and title. */
function linha(e: {
  id: string;
  codigo: string;
  ocorridoEm: Date;
  maquinaId: string;
  maquina: string | null;
  clienteId: string;
  cliente: string | null;
}): EventoDeDiagnostico {
  const r = receitaDoCodigo(e.codigo);
  const nivel: NivelDiagnostico = r?.nivel ?? 'aviso';
  return {
    id: e.id,
    codigo: e.codigo,
    nivel,
    titulo: r?.titulo ?? 'Evento sem receita ainda',
    ocorridoEm: e.ocorridoEm.toISOString(),
    maquinaId: e.maquinaId,
    maquina: e.maquina,
    clienteId: e.clienteId,
    cliente: e.cliente,
    temReceita: r !== null,
  };
}

export function rotasDiagnostico(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  // ---------- The agent ----------
  app.post(
    '/api/agente/eventos',
    { config: agente, bodyLimit: 32 * 1024, schema: { body: enviarEventosSchema } },
    async (req): Promise<{ gravados: number; recusados: number }> => {
      const { tokenHash, impressao } = credencial(req);
      const r = await req.comoUsuario(async (tx) => {
        const x = await tx.execute<{ r: { gravados: number; recusados: number } | null }>(
          sql`select agente_eventos_registrar(${tokenHash}, ${impressao}, ${JSON.stringify(req.body.eventos)}::jsonb) as r`,
        );
        return x.rows[0]?.r ?? null;
      });
      if (!r) throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
      return r;
    },
  );

  // ---------- The team ----------
  app.get(
    '/api/maquinas/:id/diagnostico',
    { config: ver, schema: { params: idParamSchema } },
    async (req): Promise<EventoDeDiagnostico[]> => {
      const u = req.usuario;
      const r = await req.comoUsuario(async (tx) => {
        const [m] = await tx
          .select({ id: maquinas.id, clienteId: maquinas.clienteId })
          .from(maquinas)
          .where(eq(maquinas.id, req.params.id));
        if (!m) return null;
        const desde = new Date(Date.now() - 30 * 86_400_000);
        const eventos = await tx
          .select({
            id: agenteEventos.id,
            codigo: agenteEventos.codigo,
            ocorridoEm: agenteEventos.ocorridoEm,
            maquinaId: agenteEventos.maquinaId,
            maquina: maquinas.nome,
            clienteId: agenteEventos.clienteId,
            cliente: clientes.razaoSocial,
          })
          .from(agenteEventos)
          .innerJoin(maquinas, eq(maquinas.id, agenteEventos.maquinaId))
          .innerJoin(clientes, eq(clientes.id, agenteEventos.clienteId))
          .where(and(eq(agenteEventos.maquinaId, m.id), gte(agenteEventos.ocorridoEm, desde)))
          .orderBy(desc(agenteEventos.ocorridoEm))
          .limit(LIMITE_DA_LISTA);
        if (u) {
          await registrarAuditoria(tx, {
            acao: 'diagnostico_consultado',
            usuarioId: u.id,
            entidade: 'maquinas',
            entidadeId: m.id,
            clienteId: m.clienteId,
            ip: req.ip,
          });
        }
        return eventos;
      });
      if (!r) return naoEncontrado(req, 'maquinas', req.params.id);
      return r.map(linha);
    },
  );

  app.get(
    '/api/diagnostico/eventos',
    { config: ver, schema: { querystring: consultaSchema } },
    async (req): Promise<EventoDeDiagnostico[]> => {
      const u = req.usuario;
      const { clienteId, codigo, dias } = req.query;
      const desde = new Date(Date.now() - dias * 86_400_000);
      const r = await req.comoUsuario(async (tx) => {
        const eventos = await tx
          .select({
            id: agenteEventos.id,
            codigo: agenteEventos.codigo,
            ocorridoEm: agenteEventos.ocorridoEm,
            maquinaId: agenteEventos.maquinaId,
            maquina: maquinas.nome,
            clienteId: agenteEventos.clienteId,
            cliente: clientes.razaoSocial,
          })
          .from(agenteEventos)
          .innerJoin(maquinas, eq(maquinas.id, agenteEventos.maquinaId))
          .innerJoin(clientes, eq(clientes.id, agenteEventos.clienteId))
          .where(
            and(
              gte(agenteEventos.ocorridoEm, desde),
              clienteId ? eq(agenteEventos.clienteId, clienteId) : undefined,
              codigo ? eq(agenteEventos.codigo, codigo) : undefined,
            ),
          )
          .orderBy(desc(agenteEventos.ocorridoEm))
          .limit(LIMITE_DA_LISTA);
        if (u) {
          await registrarAuditoria(tx, {
            acao: 'diagnostico_consultado',
            usuarioId: u.id,
            entidade: 'agente_eventos',
            clienteId: clienteId ?? null,
            ip: req.ip,
          });
        }
        return eventos;
      });
      return r.map(linha);
    },
  );

  app.get(
    '/api/diagnostico/codigos/:codigo',
    { config: ver, schema: { params: codigoParamSchema } },
    async (req): Promise<Receita> => {
      const r = receitaDoCodigo(req.params.codigo);
      if (!r) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      return r;
    },
  );

  // The code the installer shows after a failure ("gravar_endereco-5"): no machine and no customer data are involved.
  app.post(
    '/api/diagnostico/codigo-de-instalacao',
    { config: ver, schema: { body: codigoDeInstalacaoSchema } },
    async (req): Promise<RespostaDoCodigoDeInstalacao> => {
      const c = interpretarCodigoDeInstalacao(req.body.codigo);
      const receita = c ? receitaDoCodigo(c.passo) : null;
      if (!c || !receita) {
        throw new ErroHttp(
          400,
          'Esse código não é de uma instalação. Digite o código como o instalador mostrou, por exemplo gravar_endereco-5.',
        );
      }
      return {
        receita,
        erroDoWindows: c.erro === null ? null : descreverErroDoWindows(c.erro),
      };
    },
  );
}
