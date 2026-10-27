// Stage 6 (docs/etapa-6.md "Relatórios"): see a report on the screen and export it to CSV. A report of customers, SLA or reopenings is for
// who may see reports ("ver_relatorios"); the productivity report is also open to a technician, but only with their OWN numbers (D10).
// Every export goes to the audit with the kind, the period and the format, never a value of the report (D4).
import {
  DESLOCAMENTO_BRASILIA_MIN,
  consultaRelatorioSchema,
  exportarRelatorioSchema,
  tipoRelatorioParamSchema,
  type RelatorioGerado,
  type TipoRelatorio,
} from '@glpi/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { naoEncontrado } from '../acesso.js';
import { registrarAuditoria } from '../auditoria.js';
import { exigir, usuarioObrigatorio } from '../autorizacao.js';
import { clientes } from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';
import { relatorioParaCsv } from './csv.js';
import { relatorioDeInventario } from './inventario.js';
import { relatorioParaPdf } from './pdf.js';
import {
  relatorioDeReaberturas,
  relatorioDeSla,
  relatorioDeTecnicos,
  relatorioMensalDoCliente,
} from './gerar.js';

export function rotasRelatorios(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  // Two kinds of people reach these routes; what each one gets is decided inside (see montar).
  const acesso = exigir('ver_relatorios', 'atender_chamados');

  async function montar(
    req: FastifyRequest,
    tipo: TipoRelatorio,
    q: {
      de: string;
      ate: string;
      clienteId?: string | undefined;
      unidadeId?: string | undefined;
      etiqueta?: string | undefined;
    },
    recomendacoes?: string,
  ): Promise<RelatorioGerado> {
    const u = usuarioObrigatorio(req);
    const veTudo = u.permissoes.includes('ver_relatorios');
    // A technician has no general report: only their own productivity.
    if (tipo !== 'tecnicos' && !veTudo) throw new ErroHttp(403, MENSAGENS.semPermissao);
    if (tipo === 'mensal_cliente' && !q.clienteId) {
      throw new ErroHttp(400, 'Escolha o cliente do relatório mensal.');
    }
    if (tipo === 'inventario' && !q.clienteId) {
      throw new ErroHttp(400, 'Escolha o cliente do inventário.');
    }
    const r = await req.comoUsuario(async (tx) => {
      let cliente: { id: string; razaoSocial: string } | null = null;
      if (q.clienteId) {
        const [c] = await tx
          .select({ id: clientes.id, razaoSocial: clientes.razaoSocial })
          .from(clientes)
          .where(eq(clientes.id, q.clienteId));
        if (!c) return null;
        cliente = c;
      }
      const periodo = { de: q.de, ate: q.ate };
      if (tipo === 'mensal_cliente' && cliente) {
        return relatorioMensalDoCliente(tx, cliente, periodo, recomendacoes);
      }
      if (tipo === 'inventario' && cliente) {
        // The state of today (Brasília): the period of the form is not used.
        const hoje = new Date(Date.now() + DESLOCAMENTO_BRASILIA_MIN * 60_000)
          .toISOString()
          .slice(0, 10);
        return relatorioDeInventario(tx, cliente, hoje, {
          unidadeId: q.unidadeId,
          etiqueta: q.etiqueta,
        });
      }
      if (tipo === 'tecnicos') {
        return relatorioDeTecnicos(tx, periodo, { id: u.id, veTodos: veTudo }, q.clienteId);
      }
      if (tipo === 'sla') return relatorioDeSla(tx, periodo, q.clienteId);
      return relatorioDeReaberturas(tx, periodo, q.clienteId);
    });
    // A customer outside the portfolio, or one that does not exist: the same answer (and the attempt is audited when it exists).
    if (!r) return naoEncontrado(req, 'clientes', q.clienteId ?? '');
    return r;
  }

  app.get(
    '/api/relatorios/:tipo',
    {
      config: acesso,
      schema: { params: tipoRelatorioParamSchema, querystring: consultaRelatorioSchema },
    },
    async (req): Promise<RelatorioGerado> => montar(req, req.params.tipo, req.query),
  );

  app.post(
    '/api/relatorios/:tipo/exportar',
    {
      config: acesso,
      schema: { params: tipoRelatorioParamSchema, body: exportarRelatorioSchema },
    },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      const { tipo } = req.params;
      const { formato, recomendacoes, ...consulta } = req.body;
      const rel = await montar(req, tipo, consulta, recomendacoes);
      // Recorded BEFORE the file leaves: if the audit fails, nothing is delivered.
      await req.comoUsuario((tx) =>
        registrarAuditoria(tx, {
          acao: 'relatorio_exportado',
          usuarioId: u.id,
          entidade: 'relatorios',
          clienteId: consulta.clienteId ?? null,
          ip: req.ip,
          detalhes: { relatorio: { tipo, de: consulta.de, ate: consulta.ate, formato } },
        }),
      );
      const nome = `relatorio-${tipo}-${consulta.de}-a-${consulta.ate}.${formato}`;
      const anexo = `attachment; filename="${nome}"`;
      if (formato === 'pdf') {
        return reply
          .header('content-type', 'application/pdf')
          .header('content-disposition', anexo)
          .send(await relatorioParaPdf(rel));
      }
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', anexo)
        .send(relatorioParaCsv(rel));
    },
  );
}
