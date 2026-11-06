// Stage 5, step 1 (docs/etapa-5.md, D3 and D4): the routes the collection agent calls. The agent
// has no user and no session. It is known by its token (kept only as a hash) and a hash of the
// machine's fingerprint, and the database functions find the machine from those two: nothing the
// agent sends can name another machine or another customer. The agent only PUSHES data out; no
// route here returns anything it could be told to run.
import {
  INTERVALO_BATIMENTO_SEGUNDOS,
  arquivoAtualizacaoSchema,
  implantarAgenteSchema,
  type RespostaImplantacaoAgente,
  consultaAtualizacaoSchema,
  resultadoAtualizacaoSchema,
  type OfertaAtualizacao,
  INTERVALO_INVENTARIO_SEGUNDOS,
  LIMITE_INVENTARIO_BYTES,
  batimentoSchema,
  enviarInventarioSchema,
  registrarAgenteSchema,
  type Inventario,
  type RespostaInventario,
  type RespostaRegistroAgente,
} from '@glpi/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { agente, publico } from '../autorizacao.js';
import { ErroHttp, MENSAGENS } from '../erros.js';
import { gerarToken, hashToken } from '../seguranca/tokens.js';

/** Prefix of every agent token: easy to spot in a leak, and checked before any lookup. */
export const PREFIXO_TOKEN_AGENTE = 'cba_';

/** The collected time may not be in the future (clock skew allowed) nor older than the queue's life. */
const FUTURO_MAXIMO_MS = 5 * 60_000;
const PASSADO_MAXIMO_MS = 8 * 86_400_000;

/** JSON with sorted keys, so the same content always gives the same text. */
function jsonCanonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(jsonCanonico).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${jsonCanonico(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

/**
 * Fingerprint of the STABLE part of an inventory. Uptime and free disk space change all the time,
 * and the order of lists is not meaningful: without this, every day would store a new copy.
 */
export function hashDoInventario(dados: Inventario): string {
  const estavel = {
    ...dados,
    agente: { versao: dados.agente.versao },
    hardware: {
      ...dados.hardware,
      discos: dados.hardware.discos
        .map(({ livreBytes: _livre, ...disco }) => disco)
        .sort((a, b) => jsonCanonico(a).localeCompare(jsonCanonico(b))),
    },
    software: [...dados.software].sort((a, b) => jsonCanonico(a).localeCompare(jsonCanonico(b))),
    servicos: [...dados.servicos].sort((a, b) => a.nome.localeCompare(b.nome)),
    // Days on, memory in use, disk temperature and hours on change all the time and never make a new version.
    saude: dados.saude && {
      ...dados.saude,
      uso: dados.saude.uso && {
        inicializacao: [...dados.saude.uso.inicializacao].sort(),
      },
      discos: dados.saude.discos
        ?.map(({ temperaturaC: _t, horasLigado: _h, ...disco }) => disco)
        .sort((a, b) => a.nome.localeCompare(b.nome)),
    },
  };
  return hashToken(jsonCanonico(estavel));
}

/** The platform of the agents that exist today; the heartbeat does not carry one. */
const PLATAFORMA_DO_AGENTE = 'windows-amd64';

function credencial(req: FastifyRequest): { tokenHash: string; impressao: string } {
  // Set by the authorization hook for every 'agente' route.
  if (!req.credencialAgente) throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
  return req.credencialAgente;
}

export function rotasAgente(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  // Enrollment. Public (the machine has nothing yet), limited by address in the database: 5 wrong
  // codes in 15 minutes block the address, and every failure answers the same.
  app.post(
    '/api/agente/registrar',
    { config: publico, schema: { body: registrarAgenteSchema } },
    async (req, reply): Promise<RespostaRegistroAgente> => {
      const token = `${PREFIXO_TOKEN_AGENTE}${gerarToken()}`;
      const resultado = await req.comoUsuario(async (tx) => {
        const r = await tx.execute<{ r: string }>(
          sql`select agente_registrar(${hashToken(req.body.codigo)}, ${hashToken(token)}, ${req.body.impressao}, ${req.body.versao}, ${req.ip}::inet) as r`,
        );
        return r.rows[0]?.r;
      });
      if (resultado === 'bloqueado') {
        throw new ErroHttp(429, 'Muitas tentativas com código errado. Aguarde 15 minutos.');
      }
      if (resultado !== 'ok') {
        throw new ErroHttp(400, 'Código inválido ou vencido. Peça um código novo à equipe.');
      }
      void reply.status(201);
      return {
        token,
        intervaloBatimentoSegundos: INTERVALO_BATIMENTO_SEGUNDOS,
        intervaloInventarioSegundos: INTERVALO_INVENTARIO_SEGUNDOS,
      };
    },
  );

  // Deployment by customer code (stage 5, step 7). Public like the enrollment (the machine has nothing yet) and limited by address in
  // the database with the SAME counter of wrong codes. The installer sends the code, the name of the computer and the fingerprint;
  // the database function creates the machine in the customer and unit of the code, waiting for the team (or finds the machine of
  // the same computer). Every failure of a wrong code answers the same.
  app.post(
    '/api/agente/implantar',
    { config: publico, schema: { body: implantarAgenteSchema } },
    async (req, reply): Promise<RespostaImplantacaoAgente> => {
      const token = `${PREFIXO_TOKEN_AGENTE}${gerarToken()}`;
      const resultado = await req.comoUsuario(async (tx) => {
        const r = await tx.execute<{ r: string }>(
          sql`select agente_implantar(${hashToken(req.body.codigo)}, ${req.body.nome}, ${hashToken(token)}, ${req.body.impressao}, ${req.body.versao}, ${req.ip}::inet) as r`,
        );
        return r.rows[0]?.r;
      });
      if (resultado === 'bloqueado') {
        throw new ErroHttp(429, 'Muitas tentativas com código errado. Aguarde 15 minutos.');
      }
      if (resultado === 'limite') {
        throw new ErroHttp(
          409,
          'Esse código já cadastrou todas as máquinas que podia. Peça um código novo à equipe.',
        );
      }
      if (resultado !== 'pendente' && resultado !== 'aprovada') {
        throw new ErroHttp(400, 'Código inválido ou vencido. Peça um código novo à equipe.');
      }
      void reply.status(201);
      return {
        token,
        intervaloBatimentoSegundos: INTERVALO_BATIMENTO_SEGUNDOS,
        intervaloInventarioSegundos: INTERVALO_INVENTARIO_SEGUNDOS,
        pendente: resultado === 'pendente',
      };
    },
  );

  app.post(
    '/api/agente/batimento',
    { config: agente, schema: { body: batimentoSchema } },
    async (req) => {
      const { tokenHash, impressao } = credencial(req);
      // The transaction ends (and a clone revocation is kept) BEFORE the 401 is raised.
      const resposta = await req.comoUsuario(async (tx) => {
        const r = await tx.execute<{ ok: boolean }>(
          sql`select agente_batimento(${tokenHash}, ${impressao}, ${req.body.versao}) as ok`,
        );
        if (r.rows[0]?.ok !== true) return null;
        // The hint of the self-update: the number of the stable version when it is not the one the agent runs (2026-11-06).
        const d = await tx.execute<{ v: string | null }>(
          sql`select agente_dica_de_atualizacao(${tokenHash}, ${impressao}, ${PLATAFORMA_DO_AGENTE}, ${req.body.versao}) as v`,
        );
        return d.rows[0]?.v ?? '';
      });
      if (resposta === null) throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
      return resposta ? { ok: true, atualizacao: { versao: resposta } } : { ok: true };
    },
  );

  app.post(
    '/api/agente/inventario',
    {
      config: agente,
      bodyLimit: LIMITE_INVENTARIO_BYTES + 4096,
      schema: { body: enviarInventarioSchema },
    },
    async (req): Promise<RespostaInventario> => {
      const { tokenHash, impressao } = credencial(req);
      const { chaveEnvio, coletadoEm, dados } = req.body;
      const quando = Date.parse(coletadoEm);
      const agora = Date.now();
      if (quando > agora + FUTURO_MAXIMO_MS || quando < agora - PASSADO_MAXIMO_MS) {
        throw new ErroHttp(400, 'A data da coleta está fora do prazo aceito.');
      }
      const texto = JSON.stringify(dados);
      if (Buffer.byteLength(texto) > LIMITE_INVENTARIO_BYTES) {
        throw new ErroHttp(413, 'O inventário é grande demais.');
      }
      const resultado = await req.comoUsuario(async (tx) => {
        const r = await tx.execute<{ r: string }>(
          sql`select agente_inventario(${tokenHash}, ${impressao}, ${chaveEnvio}::uuid, ${texto}::jsonb, ${hashDoInventario(dados)}, ${new Date(quando).toISOString()}::timestamptz) as r`,
        );
        return r.rows[0]?.r;
      });
      if (resultado === 'nao_autorizado') throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
      return { gravado: resultado === 'gravado' };
    },
  );

  // ---------- Self-update (stage 5, step 6; docs/etapa-5.md, D7) ----------
  // The system only OFFERS what an administrator marked as stable and an offline tool signed. The agent decides (and the
  // privileged updater decides again) whether to take it. 204 = nothing to offer (distribution paused, or never set).
  app.get(
    '/api/agente/atualizacao',
    { config: agente, exposeHeadRoute: false, schema: { querystring: consultaAtualizacaoSchema } },
    async (req, reply): Promise<OfertaAtualizacao | undefined> => {
      const { tokenHash, impressao } = credencial(req);
      // The transaction ends (and a clone revocation is kept) BEFORE the 401 is raised.
      const r = await req.comoUsuario(async (tx) => {
        const x = await tx.execute<{
          estado: string;
          manifesto: string | null;
          assinatura: string | null;
        }>(
          sql`select * from agente_atualizacao_oferta(${tokenHash}, ${impressao}, ${req.query.plataforma})`,
        );
        return x.rows[0];
      });
      if (!r || r.estado === 'nao_autorizado')
        throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
      if (r.estado !== 'oferta' || !r.manifesto || !r.assinatura) {
        void reply.status(204);
        return undefined;
      }
      return { manifesto: r.manifesto, assinatura: r.assinatura };
    },
  );

  app.get(
    '/api/agente/atualizacao/arquivo',
    { config: agente, exposeHeadRoute: false, schema: { querystring: arquivoAtualizacaoSchema } },
    async (req, reply) => {
      const { tokenHash, impressao } = credencial(req);
      const r = await req.comoUsuario(async (tx) => {
        const x = await tx.execute<{ estado: string; conteudo: Buffer | null }>(
          sql`select * from agente_atualizacao_arquivo(${tokenHash}, ${impressao}, ${req.query.plataforma}, ${req.query.versao})`,
        );
        return x.rows[0];
      });
      if (!r || r.estado === 'nao_autorizado')
        throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
      if (r.estado !== 'ok' || !r.conteudo)
        throw new ErroHttp(404, 'Essa versão não está disponível.');
      return reply
        .header('content-type', 'application/octet-stream')
        .header('content-length', String(r.conteudo.length))
        .send(r.conteudo);
    },
  );

  app.post(
    '/api/agente/atualizacao/resultado',
    { config: agente, schema: { body: resultadoAtualizacaoSchema } },
    async (req) => {
      const { tokenHash, impressao } = credencial(req);
      const { versaoOrigem, versaoAlvo, resultado, motivo } = req.body;
      const ok = await req.comoUsuario(async (tx) => {
        const x = await tx.execute<{ ok: boolean }>(
          sql`select agente_atualizacao_resultado(${tokenHash}, ${impressao}, ${versaoOrigem}, ${versaoAlvo}, ${resultado}, ${motivo}) as ok`,
        );
        return x.rows[0]?.ok === true;
      });
      if (!ok) throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
      return { ok: true };
    },
  );
}
