// Stage 5, step 8: remote actions (docs/etapa-5.md "Passo 8"). The team asks for one action of a FIXED catalog on an online machine;
// the agent, over its own outbound connection (no port is opened on the machine), waits for work, receives at most one action,
// runs it through the executor service and reports how it ended. The API never sends a command: only the code of the action and,
// for the restart, the warning time. Every rule is repeated in the database functions of drizzle/0027_acoes_remotas.sql.
import {
  definirAcoesDoClienteSchema,
  estadoDaAcao,
  idParamSchema,
  pedirAcaoEmLoteSchema,
  pedirAcaoRemotaSchema,
  resultadoDaAcaoSchema,
  type AcaoRemotaDaMaquina,
  type ItemDoLote,
  type ResultadoDoLote,
  type RespostaAcoesDoAgente,
} from '@glpi/shared';
import { desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { naoEncontrado } from '../acesso.js';
import { agente, exigir, usuarioObrigatorio } from '../autorizacao.js';
import { acoesRemotas, usuarios } from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';

function mensagemDoBanco(e: unknown): string {
  const causa = (e as { cause?: { message?: string } }).cause?.message ?? '';
  return `${(e as Error).message ?? ''} ${causa}`;
}

/** What the database says when it refuses, turned into a sentence for the technician. */
const RECUSAS: Record<string, { status: number; texto: string }> = {
  acoes_desligadas: {
    status: 409,
    texto:
      'As ações remotas estão desligadas para este cliente. Peça a quem gerencia os clientes para ligar na página do cliente.',
  },
  maquina_indisponivel: {
    status: 409,
    texto: 'Esta máquina está desativada ou ainda aguarda aprovação.',
  },
  agente_legado: {
    status: 409,
    texto:
      'Esta máquina usa o agente legado, que só faz inventário. Ações remotas não existem nela.',
  },
  maquina_offline: {
    status: 409,
    texto:
      'A máquina está offline: o agente não fala com o sistema há mais de 15 minutos. Tente de novo quando ela estiver online.',
  },
  acao_em_andamento: {
    status: 409,
    texto: 'Já existe uma ação em andamento nesta máquina. Espere ela terminar.',
  },
  muitas_acoes: {
    status: 429,
    texto: 'Foram pedidas ações demais nesta máquina na última hora. Aguarde um pouco.',
  },
  acao_invalida: { status: 400, texto: 'Essa ação não existe ou o prazo está fora do permitido.' },
  imagem_de_outro_cliente: { status: 409, texto: 'Essa imagem não é deste cliente.' },
  alvo_fora_do_inventario: {
    status: 400,
    texto:
      'Esse serviço ou programa não está na última lista enviada pela máquina. Atualize a página e escolha na lista.',
  },
};

function credencial(req: FastifyRequest): { tokenHash: string; impressao: string } {
  if (!req.credencialAgente) throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
  return req.credencialAgente;
}

const esperaSchema = z
  .object({ espera: z.coerce.number().int().min(0).max(25).default(20) })
  .strict();
const idDaAcaoSchema = z.object({ id: z.uuid() }).strict();

/** How often the database is asked while a long wait is open. */
const PASSO_ESPERA_MS = 1000;

export function rotasAcoesRemotas(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const executar = exigir('executar_acoes_remotas');

  // ---------- The team ----------

  app.post(
    '/api/maquinas/:id/acoes',
    { config: executar, schema: { params: idParamSchema, body: pedirAcaoRemotaSchema } },
    async (req, reply): Promise<{ id: string }> => {
      // Applying or undoing a Windows tweak needs its own permission (2026-11-19: admin and manager). Checked here so the answer is a clear
      // 403; the database function checks it again.
      if (
        (req.body.acao === 'ajuste_aplicar' || req.body.acao === 'ajuste_desfazer') &&
        !usuarioObrigatorio(req).permissoes.includes('aplicar_ajustes')
      ) {
        throw new ErroHttp(403, MENSAGENS.semPermissao);
      }
      try {
        const id = await req.comoUsuario(async (tx) => {
          const r = await tx.execute<{ r: string }>(
            sql`select acao_remota_pedir(${req.params.id}::uuid, ${req.body.acao}, ${req.body.prazoSegundos ?? null}::integer,
              ${req.body.nomeNovo ?? null}, ${req.body.reiniciarDepois ?? false}::boolean, ${req.body.atualizarNomeSistema ?? false}::boolean,
              ${req.body.alvo?.trim() ?? null}, ${req.body.imagemId ?? null}::uuid, ${req.body.estilo ?? null}) as r`,
          );
          return r.rows[0]?.r;
        });
        if (!id) throw new ErroHttp(500, MENSAGENS.interno);
        void reply.status(201);
        return { id };
      } catch (e) {
        if (e instanceof ErroHttp) throw e;
        const m = mensagemDoBanco(e);
        if (/sem_permissao/.test(m)) return naoEncontrado(req, 'maquinas', req.params.id);
        for (const [codigo, r] of Object.entries(RECUSAS)) {
          if (m.includes(codigo)) throw new ErroHttp(r.status, r.texto);
        }
        throw e;
      }
    },
  );

  // The msinfo32 file of many machines at once (David, 2026-10-30): each machine goes through the SAME database function as a single
  // request, in its own transaction, so one refusal (offline, already busy, no permission) never stops the others. Only gerar_nfo.
  app.post(
    '/api/acoes-remotas/lote',
    { config: executar, schema: { body: pedirAcaoEmLoteSchema } },
    async (req): Promise<ResultadoDoLote> => {
      const itens: ItemDoLote[] = [];
      for (const maquinaId of req.body.maquinaIds) {
        try {
          const id = await req.comoUsuario(async (tx) => {
            const r = await tx.execute<{ r: string }>(
              sql`select acao_remota_pedir(${maquinaId}::uuid, ${req.body.acao}, null::integer, null, false, false, null,
                ${req.body.imagemId ?? null}::uuid, ${req.body.estilo ?? null}) as r`,
            );
            return r.rows[0]?.r;
          });
          if (!id) throw new Error('sem id');
          itens.push({ maquinaId, ok: true, acaoId: id });
        } catch (e) {
          const m = mensagemDoBanco(e);
          if (/sem_permissao/.test(m)) {
            itens.push({
              maquinaId,
              ok: false,
              motivo: 'sem_permissao',
              texto: 'Máquina não encontrada ou sem permissão para pedir ações nela.',
            });
            continue;
          }
          const achada = Object.entries(RECUSAS).find(([codigo]) => m.includes(codigo));
          itens.push({
            maquinaId,
            ok: false,
            motivo: achada?.[0] ?? 'erro',
            texto: achada?.[1].texto ?? MENSAGENS.interno,
          });
        }
      }
      return { itens };
    },
  );

  // The history of the actions of a machine (the last 30), team only (row level security shows a customer nothing).
  app.get(
    '/api/maquinas/:id/acoes',
    { config: exigir('ver_maquinas'), schema: { params: idParamSchema } },
    async (req): Promise<AcaoRemotaDaMaquina[]> => {
      const linhas = await req.comoUsuario((tx) =>
        tx
          .select({
            id: acoesRemotas.id,
            acao: acoesRemotas.acao,
            prazoSegundos: acoesRemotas.prazoSegundos,
            nomeNovo: acoesRemotas.nomeNovo,
            alvo: acoesRemotas.alvo,
            pedidaPor: usuarios.nome,
            pedidaEm: acoesRemotas.pedidaEm,
            expiraEm: acoesRemotas.expiraEm,
            entregueEm: acoesRemotas.entregueEm,
            concluidaEm: acoesRemotas.concluidaEm,
            resultado: acoesRemotas.resultado,
            codigoResultado: acoesRemotas.codigoResultado,
            numeros: acoesRemotas.numeros,
            detalhes: acoesRemotas.detalhes,
          })
          .from(acoesRemotas)
          .leftJoin(usuarios, eq(usuarios.id, acoesRemotas.pedidaPorId))
          .where(eq(acoesRemotas.maquinaId, req.params.id))
          .orderBy(desc(acoesRemotas.pedidaEm))
          .limit(30),
      );
      return linhas.map((a) => ({
        id: a.id,
        acao: a.acao,
        prazoSegundos: a.prazoSegundos,
        nomeNovo: a.nomeNovo,
        alvo: a.alvo,
        codigoResultado: a.codigoResultado,
        pedidaPor: a.pedidaPor,
        pedidaEm: a.pedidaEm.toISOString(),
        estado: estadoDaAcao(a),
        concluidaEm: a.concluidaEm?.toISOString() ?? null,
        numeros: (a.numeros as Record<string, number> | null) ?? null,
        ...(a.detalhes ? { detalhes: a.detalhes } : {}),
      }));
    },
  );

  // The switch of a customer: born OFF, turned on by who manages customers (and audited).
  app.put(
    '/api/clientes/:id/acoes-remotas',
    {
      config: exigir('cadastrar_clientes'),
      schema: { params: idParamSchema, body: definirAcoesDoClienteSchema },
    },
    async (req): Promise<{ ativas: boolean; alterado: boolean }> => {
      try {
        const alterado = await req.comoUsuario(async (tx) => {
          const r = await tx.execute<{ r: boolean }>(
            sql`select cliente_acoes_remotas_definir(${req.params.id}::uuid, ${req.body.ativas}) as r`,
          );
          return r.rows[0]?.r === true;
        });
        return { ativas: req.body.ativas, alterado };
      } catch (e) {
        if (/sem_permissao/.test(mensagemDoBanco(e)))
          return naoEncontrado(req, 'clientes', req.params.id);
        throw e;
      }
    },
  );

  // ---------- The agent ----------

  // Who am I: the id of the agent's OWN machine, for the desktop shortcut "Abrir chamado" (stage 5, step 9). Nothing else.
  app.get(
    '/api/agente/eu',
    { config: agente, exposeHeadRoute: false },
    async (req): Promise<{ maquinaId: string }> => {
      const { tokenHash, impressao } = credencial(req);
      const id = await req.comoUsuario(async (tx) => {
        const x = await tx.execute<{ r: string | null }>(
          sql`select agente_identidade(${tokenHash}, ${impressao}) as r`,
        );
        return x.rows[0]?.r ?? null;
      });
      // The transaction ended before the 401 is raised, so a clone revocation made by the function is kept.
      if (!id) throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
      return { maquinaId: id };
    },
  );

  // Waiting for work: the answer comes as soon as there is an action, or empty after `espera` seconds. A customer with the feature
  // off gets an immediate answer (the agent then waits a long time before asking again, and does not hold a connection).
  app.get(
    '/api/agente/acoes',
    { config: agente, exposeHeadRoute: false, schema: { querystring: esperaSchema } },
    async (req): Promise<RespostaAcoesDoAgente> => {
      const { tokenHash, impressao } = credencial(req);
      let aberta = true;
      req.raw.once('close', () => {
        aberta = false;
      });
      const fim = Date.now() + req.query.espera * 1000;
      for (;;) {
        const r = await req.comoUsuario(async (tx) => {
          const x = await tx.execute<{ r: RespostaAcoesDoAgente | null }>(
            sql`select agente_acoes_pendentes(${tokenHash}, ${impressao}) as r`,
          );
          return x.rows[0]?.r ?? null;
        });
        // The transaction ended before the 401 is raised, so a clone revocation made by the function is kept.
        if (!r) throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
        const restante = fim - Date.now();
        if (!r.ativas || r.acoes.length > 0 || !aberta || restante <= 0) return r;
        await new Promise((resolve) => setTimeout(resolve, Math.min(PASSO_ESPERA_MS, restante)));
      }
    },
  );

  app.post(
    '/api/agente/acoes/:id/resultado',
    { config: agente, schema: { params: idDaAcaoSchema, body: resultadoDaAcaoSchema } },
    async (req): Promise<{ ok: true }> => {
      const { tokenHash, impressao } = credencial(req);
      let r: string | undefined;
      try {
        r = await req.comoUsuario(async (tx) => {
          const x = await tx.execute<{ r: string }>(
            sql`select agente_acao_resultado(${tokenHash}, ${impressao}, ${req.params.id}::uuid, ${req.body.resultado}, ${req.body.codigo}, ${req.body.numeros ? JSON.stringify(req.body.numeros) : null}::jsonb, ${req.body.detalhes ? JSON.stringify(req.body.detalhes) : null}::jsonb) as r`,
          );
          return x.rows[0]?.r;
        });
      } catch (e) {
        // The list of texts is checked by action in the database (30 for every action but the reading of the tweaks): a bad one is a bad body.
        if (/resultado_invalido/.test(mensagemDoBanco(e))) throw new ErroHttp(400, 'Confira os campos destacados.');
        throw e;
      }
      if (r === 'nao_autorizado') throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
      // A result for something that is not this machine's (or already closed) is told apart from a bad body, and changes nothing.
      if (r === 'nao_encontrada') throw new ErroHttp(404, 'Ação não encontrada.');
      if (r === 'repetida') return { ok: true };
      return { ok: true };
    },
  );
}
