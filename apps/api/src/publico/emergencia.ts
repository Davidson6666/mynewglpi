// Step 12 (docs/etapa-4.md): the public emergency page, without login. It answers with how to
// reach the store, when it is open and the next closed days, and NOTHING else: no customer,
// ticket, machine or user data. The numbers come from the environment; the hours and holidays
// come from two narrow database functions that return only those columns.
//
// This is the ONLY /api answer the service worker may keep offline (exact path, no cookies):
// the page needs its own data to work without a network.
import type { EmergenciaPublica } from '@glpi/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { comoUsuario } from '../db/cliente.js';

/** Where the service worker is allowed to keep a copy (see apps/web/public/sw.js). */
export const CAMINHO_EMERGENCIA = '/api/publico/emergencia';

interface LinhaHorario extends Record<string, unknown> {
  dia_semana: number;
  inicio: string;
  fim: string;
  pausa_inicio: string | null;
  pausa_fim: string | null;
}
interface LinhaFeriado extends Record<string, unknown> {
  data: string;
  descricao: string;
}

const hora = (t: string | null) => (t ? t.slice(0, 5) : null);

export function rotasEmergencia(app: FastifyInstance): void {
  const { config, db } = app.deps;

  // 'publico' routes share the limit of the other public routes (30 per minute per IP).
  app.get(CAMINHO_EMERGENCIA, { config: { acesso: { tipo: 'publico' } } }, async (_req, reply) => {
    const { horarios, feriados } = await comoUsuario(db, null, async (tx) => {
      const h = await tx.execute<LinhaHorario>(sql`select * from publico_horarios_atendimento()`);
      const f = await tx.execute<LinhaFeriado>(sql`select * from publico_feriados_fechados()`);
      return { horarios: h.rows, feriados: f.rows };
    });
    const resposta: EmergenciaPublica = {
      telefone: config.CONTATO_TELEFONE ?? null,
      whatsapp: config.CONTATO_WHATSAPP ?? null,
      horarios: horarios.map((x) => ({
        diaSemana: x.dia_semana,
        inicio: hora(x.inicio) ?? '',
        fim: hora(x.fim) ?? '',
        pausaInicio: hora(x.pausa_inicio),
        pausaFim: hora(x.pausa_fim),
      })),
      feriados: feriados.map((x) => ({
        // `date` columns come back as 'YYYY-MM-DD' strings (no time zone shift).
        data: typeof x.data === 'string' ? x.data : new Date(x.data).toISOString().slice(0, 10),
        descricao: x.descricao,
      })),
      geradoEm: (app.deps.agora?.() ?? new Date()).toISOString(),
    };
    // Public data, safe to keep for a minute. Nothing here depends on who asks.
    return reply.header('cache-control', 'public, max-age=60').send(resposta);
  });
}
