// The backup status of the machines (David, 2026-11-14; docs/superpowers/specs/2026-11-14-status-de-backup-design.md). The team chooses what
// each customer and each machine must have (the Windows backup, a program of a fixed list, or none); the state of every machine is worked out
// here from its latest inventory (programs and services of the VALID agent). Only metadata leaves: the list never carries the programs or the
// services of the machine. Team only, inside the portfolio (row level security); the choice needs `editar_maquinas`.
import {
  DIAS_PADRAO_DO_BACKUP,
  ESTADOS_DO_BACKUP,
  definirBackupSchema,
  esperadoDaMaquina,
  estadoDoBackup,
  idParamSchema,
  type BackupDoCliente,
  type BackupDoWindows,
  type EsperadoDoBackup,
  type MaquinaNoBackup,
} from '@glpi/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { naoEncontrado } from '../acesso.js';
import { exigir } from '../autorizacao.js';
import type { Tx } from '../db/cliente.js';
import { backupEsperado, maquinas, unidades } from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';

function mensagemDoBanco(e: unknown): string {
  const causa = (e as { cause?: { message?: string } }).cause?.message ?? '';
  return `${(e as Error).message ?? ''} ${causa}`;
}

interface InventarioDeBackup {
  coletadoEm: string;
  software: { nome: string }[];
  servicos: { nome: string; estado: 'rodando' | 'parado' }[];
  /** What the agent 0.22.0 or later read of the Windows backup (absent before). */
  windows: BackupDoWindows | null;
}

/** The programs and services of the LATEST inventory of the valid agent of each machine. Team only. */
async function inventariosDeBackup(
  tx: Tx,
  ids: string[],
): Promise<Map<string, InventarioDeBackup>> {
  const mapa = new Map<string, InventarioDeBackup>();
  if (ids.length === 0) return mapa;
  const r = await tx.execute<{
    maquina_id: string;
    coletado_em: Date;
    software: string[] | null;
    servicos: { nome: string; estado: 'rodando' | 'parado' }[] | null;
    backup: BackupDoWindows | null;
  }>(sql`
    select distinct on (s.maquina_id) s.maquina_id, s.coletado_em,
      jsonb_path_query_array(s.dados, '$.software[*].nome') as software,
      s.dados->'servicos' as servicos,
      s.dados->'saude'->'backup' as backup
    from inventario_snapshot s
    join agentes a on a.id = s.agente_id and a.revogado_em is null
    where s.maquina_id in (${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
    order by s.maquina_id, s.coletado_em desc`);
  for (const x of r.rows) {
    mapa.set(x.maquina_id, {
      coletadoEm: new Date(x.coletado_em).toISOString(),
      software: (x.software ?? []).map((nome) => ({ nome })),
      servicos: x.servicos ?? [],
      windows: x.backup ?? null,
    });
  }
  return mapa;
}

export function rotasBackup(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const ver = exigir('ver_maquinas');
  const editar = exigir('editar_maquinas');

  app.get(
    '/api/clientes/:id/backup',
    { config: ver, schema: { params: idParamSchema } },
    async (req): Promise<BackupDoCliente> => {
      const clienteId = req.params.id;
      const r = await req.comoUsuario(async (tx) => {
        const visivel = await tx.execute<{ ok: boolean }>(
          sql`select ${clienteId}::uuid in (select app_clientes_visiveis()) as ok`,
        );
        if (!visivel.rows[0]?.ok) return null;
        const escolhas = await tx
          .select()
          .from(backupEsperado)
          .where(eq(backupEsperado.clienteId, clienteId));
        const ms = await tx
          .select({ id: maquinas.id, nome: maquinas.nome, unidade: unidades.nome })
          .from(maquinas)
          .innerJoin(unidades, eq(unidades.id, maquinas.unidadeId))
          .where(
            and(
              eq(maquinas.clienteId, clienteId),
              eq(maquinas.ativo, true),
              eq(maquinas.pendenteAprovacao, false),
            ),
          )
          .orderBy(asc(maquinas.nome));
        const inventarios = await inventariosDeBackup(
          tx,
          ms.map((m) => m.id),
        );
        return { escolhas, ms, inventarios };
      });
      if (!r) return naoEncontrado(req, 'clientes', clienteId);

      const esperado = (e: { programa: EsperadoDoBackup['programa']; diasMaximos: number }) => ({
        programa: e.programa,
        diasMaximos: e.diasMaximos,
      });
      const padraoLinha = r.escolhas.find((e) => e.maquinaId === null);
      const padrao = padraoLinha ? esperado(padraoLinha) : null;
      const agora = new Date();
      const resumo = Object.fromEntries(
        ESTADOS_DO_BACKUP.map((e) => [e, 0]),
      ) as BackupDoCliente['resumo'];
      const lista = r.ms.map((m): MaquinaNoBackup => {
        const propriaLinha = r.escolhas.find((e) => e.maquinaId === m.id);
        const proprio = propriaLinha ? esperado(propriaLinha) : null;
        const escolhido = esperadoDaMaquina(proprio, padrao);
        const inv = r.inventarios.get(m.id) ?? null;
        const s = estadoDoBackup({
          esperado: escolhido ? esperado(escolhido) : null,
          inventario: inv,
          coletadoEm: inv?.coletadoEm ?? null,
          agora,
          windows: inv?.windows ?? null,
        });
        resumo[s.estado] += 1;
        return {
          id: m.id,
          nome: m.nome,
          unidade: m.unidade,
          esperado: escolhido,
          proprio,
          estado: s.estado,
          motivo: s.motivo,
          programa: s.programa,
          coletadoEm: inv?.coletadoEm ?? null,
          ultimoBackupEm: inv?.windows?.ultimoSucessoEm ?? null,
        };
      });
      return { padrao, resumo, maquinas: lista };
    },
  );

  /** Calls the database function and turns what it says into an answer. */
  async function gravar(
    req: FastifyRequest,
    clienteId: string,
    maquinaId: string | null,
    corpo: { programa: EsperadoDoBackup['programa'] | null; diasMaximos: number },
  ): Promise<void> {
    try {
      await req.comoUsuario((tx) =>
        tx.execute(
          sql`select backup_esperado_definir(${clienteId}::uuid, ${maquinaId}::uuid, ${corpo.programa}::text, ${corpo.diasMaximos}::integer)`,
        ),
      );
    } catch (e) {
      const m = mensagemDoBanco(e);
      if (/sem_permissao|nao_encontrado/.test(m)) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      if (/acao_invalida/.test(m)) {
        throw new ErroHttp(400, 'Escolha um programa da lista e um prazo de 1 a 30 dias.');
      }
      throw e;
    }
  }

  app.put(
    '/api/clientes/:id/backup',
    { config: editar, schema: { params: idParamSchema, body: definirBackupSchema } },
    async (req, reply) => {
      await gravar(req, req.params.id, null, {
        programa: req.body.programa,
        diasMaximos: req.body.diasMaximos ?? DIAS_PADRAO_DO_BACKUP,
      });
      return reply.status(204).send();
    },
  );

  app.put(
    '/api/maquinas/:id/backup',
    { config: editar, schema: { params: idParamSchema, body: definirBackupSchema } },
    async (req, reply) => {
      const [m] = await req.comoUsuario((tx) =>
        tx
          .select({ clienteId: maquinas.clienteId })
          .from(maquinas)
          .where(eq(maquinas.id, req.params.id)),
      );
      if (!m) return naoEncontrado(req, 'maquinas', req.params.id);
      await gravar(req, m.clienteId, req.params.id, {
        programa: req.body.programa,
        diasMaximos: req.body.diasMaximos ?? DIAS_PADRAO_DO_BACKUP,
      });
      return reply.status(204).send();
    },
  );
}
