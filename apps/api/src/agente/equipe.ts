// Stage 5, step 1: the team's side of the collection agent, on the machine record. Generate the
// installation code (shown once), revoke the code or the agent, see the agent's state and the
// latest inventory. Customer users never reach these routes (team-only access, and the tables
// are closed to them in the database).
import {
  ALFABETO_CODIGO,
  TAMANHO_CODIGO,
  analiseDeUpgrade,
  estadoDoAgente,
  formatarCodigo,
  idParamSchema,
  navegadoresInstalados,
  type AgenteDaMaquina,
  type CodigoInstalacaoGerado,
  type Inventario,
  notaDaMaquina,
  type NotaDaMaquina,
  type EspecificacoesDaMaquina,
  type InventarioDaMaquina,
  type PrecosDeReferencia,
  MINUTOS_SEM_CONTATO_OFFLINE,
  type ResumoDasMaquinas,
  type MaquinaComSerialDivergente,
} from '@glpi/shared';
import { and, desc, eq, gt, inArray, isNull } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { randomInt } from 'node:crypto';
import { auditarLeituraSensivel, naoEncontrado } from '../acesso.js';
import { exigir, usuarioObrigatorio } from '../autorizacao.js';
import type { Tx } from '../db/cliente.js';
import {
  agentes,
  clientes,
  codigosRegistro,
  inventarioSnapshot,
  maquinaMemoriaManual,
  maquinas,
  precosDeReferencia,
  usuarios,
} from '../db/schema.js';
import { hashToken } from '../seguranca/tokens.js';
import { registrarAuditoria } from '../auditoria.js';
import { ErroHttp } from '../erros.js';
import { montarLaudo, laudoParaPdf } from '../maquinas/laudo.js';
import { nomeSeguroDeArquivo } from './nfo.js';

/** A random installation code: 16 characters from an alphabet without 0/O and 1/I/L. */
export function gerarCodigoInstalacao(): string {
  let codigo = '';
  for (let i = 0; i < TAMANHO_CODIGO; i++)
    codigo += ALFABETO_CODIGO[randomInt(ALFABETO_CODIGO.length)];
  return codigo;
}

async function maquinaVisivel(tx: Tx, id: string) {
  const [m] = await tx
    .select({
      id: maquinas.id,
      clienteId: maquinas.clienteId,
      statusAgente: maquinas.statusAgente,
      ultimoContatoEm: maquinas.ultimoContatoEm,
      camposColetados: maquinas.camposColetados,
      serial: maquinas.serial,
      serialColetado: maquinas.serialColetado,
      serialConfirmadoEm: maquinas.serialConfirmadoEm,
      serialConfirmadoPorId: maquinas.serialConfirmadoPorId,
      // The ONE rule that says "divergent" lives in the database (serial_divergente, IMMUTABLE).
      serialDivergente: sql<boolean>`serial_divergente(${maquinas.serial}, ${maquinas.serialColetado}, ${maquinas.serialConfirmadoDigitado}, ${maquinas.serialConfirmadoColetado})`,
    })
    .from(maquinas)
    .where(eq(maquinas.id, id));
  return m ?? null;
}

/**
 * The latest inventory of the machine's valid agent. Only what a still-valid agent sent: after a revocation the team no longer
 * sees the inventory, and a new agent registered later does not inherit the one of the revoked agent (for example a cloned disk).
 */
export async function ultimoInventarioValido(tx: Tx, maquinaId: string) {
  const [ultimo] = await tx
    .select({
      dados: inventarioSnapshot.dados,
      coletadoEm: inventarioSnapshot.coletadoEm,
      recebidoEm: inventarioSnapshot.recebidoEm,
    })
    .from(inventarioSnapshot)
    .where(
      and(
        eq(inventarioSnapshot.maquinaId, maquinaId),
        inArray(
          inventarioSnapshot.agenteId,
          tx
            .select({ id: agentes.id })
            .from(agentes)
            .where(and(eq(agentes.maquinaId, maquinaId), isNull(agentes.revogadoEm))),
        ),
      ),
    )
    .orderBy(desc(inventarioSnapshot.recebidoEm), desc(inventarioSnapshot.id))
    .limit(1);
  return ultimo;
}

export function rotasAgenteEquipe(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const ver = exigir('ver_maquinas');
  const instalar = exigir('editar_maquinas');

  app.get(
    '/api/maquinas/:id/agente',
    { config: ver, schema: { params: idParamSchema } },
    async (req): Promise<AgenteDaMaquina> => {
      const r = await req.comoUsuario(async (tx) => {
        const m = await maquinaVisivel(tx, req.params.id);
        if (!m) return null;
        // Explicit columns: the hashes are not selectable by the application role.
        const [ativo] = await tx
          .select({ versao: agentes.versao, registradoEm: agentes.registradoEm })
          .from(agentes)
          .where(and(eq(agentes.maquinaId, m.id), isNull(agentes.revogadoEm)));
        const [codigo] = await tx
          .select({ criadoEm: codigosRegistro.criadoEm, expiraEm: codigosRegistro.expiraEm })
          .from(codigosRegistro)
          .where(
            and(
              eq(codigosRegistro.maquinaId, m.id),
              isNull(codigosRegistro.usadoEm),
              isNull(codigosRegistro.revogadoEm),
              gt(codigosRegistro.expiraEm, sql`now()`),
            ),
          );
        const [quem] = m.serialConfirmadoPorId
          ? await tx
              .select({ nome: usuarios.nome })
              .from(usuarios)
              .where(eq(usuarios.id, m.serialConfirmadoPorId))
          : [];
        return { m, ativo, codigo, quem };
      });
      if (!r) return naoEncontrado(req, 'maquinas', req.params.id);
      return {
        estado: estadoDoAgente(r.m.statusAgente, r.m.ultimoContatoEm),
        versao: r.ativo?.versao ?? null,
        registradoEm: r.ativo?.registradoEm.toISOString() ?? null,
        ultimoContatoEm: r.m.ultimoContatoEm?.toISOString() ?? null,
        codigoAberto: r.codigo
          ? { criadoEm: r.codigo.criadoEm.toISOString(), expiraEm: r.codigo.expiraEm.toISOString() }
          : null,
        camposColetados: r.m.camposColetados,
        serialDivergente:
          r.m.serialDivergente && r.m.serial && r.m.serialColetado
            ? { digitado: r.m.serial, coletado: r.m.serialColetado }
            : null,
        serialConfirmado: r.m.serialConfirmadoEm
          ? { em: r.m.serialConfirmadoEm.toISOString(), por: r.quem?.nome ?? null }
          : null,
      };
    },
  );

  // The numbers at the top of the panel (and the machines silent for the longest time). The database limits the rows to what the
  // user may see, so the counts are those of the portfolio.
  app.get('/api/maquinas/resumo', { config: ver }, async (req): Promise<ResumoDasMaquinas> => {
    const r = await req.comoUsuario(async (tx) => {
      const janela = sql`now() - ${MINUTOS_SEM_CONTATO_OFFLINE} * interval '1 minute'`;
      const [n] = await tx
        .select({
          total: sql<number>`count(*) filter (where ${maquinas.ativo} and not ${maquinas.pendenteAprovacao})::int`,
          online: sql<number>`count(*) filter (where ${maquinas.ativo} and not ${maquinas.pendenteAprovacao} and ${maquinas.statusAgente} = 'com_agente' and ${maquinas.ultimoContatoEm} > ${janela})::int`,
          offline: sql<number>`count(*) filter (where ${maquinas.ativo} and not ${maquinas.pendenteAprovacao} and ${maquinas.statusAgente} = 'com_agente' and (${maquinas.ultimoContatoEm} is null or ${maquinas.ultimoContatoEm} <= ${janela}))::int`,
          semAgente: sql<number>`count(*) filter (where ${maquinas.ativo} and not ${maquinas.pendenteAprovacao} and ${maquinas.statusAgente} <> 'com_agente')::int`,
          aguardando: sql<number>`count(*) filter (where ${maquinas.ativo} and ${maquinas.pendenteAprovacao})::int`,
        })
        .from(maquinas);
      const silenciosas = await tx
        .select({
          id: maquinas.id,
          nome: maquinas.nome,
          clienteId: maquinas.clienteId,
          clienteNome: clientes.razaoSocial,
          ultimoContatoEm: maquinas.ultimoContatoEm,
        })
        .from(maquinas)
        .innerJoin(clientes, eq(clientes.id, maquinas.clienteId))
        .where(
          and(
            eq(maquinas.ativo, true),
            eq(maquinas.pendenteAprovacao, false),
            eq(maquinas.statusAgente, 'com_agente'),
            sql`${maquinas.ultimoContatoEm} <= ${janela}`,
          ),
        )
        .orderBy(maquinas.ultimoContatoEm)
        .limit(8);
      return { n, silenciosas };
    });
    return {
      total: r.n?.total ?? 0,
      online: r.n?.online ?? 0,
      offline: r.n?.offline ?? 0,
      semAgente: r.n?.semAgente ?? 0,
      aguardandoAprovacao: r.n?.aguardando ?? 0,
      semContatoHaMaisTempo: r.silenciosas.flatMap((m) =>
        m.ultimoContatoEm ? [{ ...m, ultimoContatoEm: m.ultimoContatoEm.toISOString() }] : [],
      ),
    };
  });

  // Card of the panel: the machines of the user's portfolio whose typed serial and collected serial
  // differ. The database already limits the rows to the portfolio.
  app.get(
    '/api/maquinas/serial-divergente',
    { config: ver },
    async (req): Promise<MaquinaComSerialDivergente[]> => {
      const linhas = await req.comoUsuario((tx) =>
        tx
          .select({
            id: maquinas.id,
            nome: maquinas.nome,
            clienteId: maquinas.clienteId,
            clienteNome: clientes.razaoSocial,
            serial: maquinas.serial,
            serialColetado: maquinas.serialColetado,
          })
          .from(maquinas)
          .innerJoin(clientes, eq(clientes.id, maquinas.clienteId))
          .where(
            and(
              eq(maquinas.ativo, true),
              sql`serial_divergente(${maquinas.serial}, ${maquinas.serialColetado}, ${maquinas.serialConfirmadoDigitado}, ${maquinas.serialConfirmadoColetado})`,
            ),
          )
          .orderBy(clientes.razaoSocial, maquinas.nome)
          .limit(200),
      );
      return linhas.flatMap((l) =>
        l.serial && l.serialColetado
          ? [
              {
                id: l.id,
                nome: l.nome,
                clienteId: l.clienteId,
                clienteNome: l.clienteNome,
                digitado: l.serial,
                coletado: l.serialColetado,
              },
            ]
          : [],
      );
    },
  );

  // Latest inventory (software, services, hardware, MAC...) of the machine's valid agent. Team only, and opening it is a
  // sensitive read: recorded in the audit with the machine, never with the content. No valid agent: 200 with `null`.
  app.get(
    '/api/maquinas/:id/inventario',
    { config: ver, schema: { params: idParamSchema } },
    async (req): Promise<{ inventario: InventarioDaMaquina | null }> => {
      const r = await req.comoUsuario(async (tx) => {
        const m = await maquinaVisivel(tx, req.params.id);
        if (!m) return null;
        const ultimo = await ultimoInventarioValido(tx, m.id);
        return { m, ultimo };
      });
      if (!r) return naoEncontrado(req, 'maquinas', req.params.id);
      await auditarLeituraSensivel(req, {
        campo: 'inventario_maquina',
        maquinaId: r.m.id,
        clienteId: r.m.clienteId,
      });
      return {
        inventario: r.ultimo
          ? {
              coletadoEm: r.ultimo.coletadoEm.toISOString(),
              recebidoEm: r.ultimo.recebidoEm.toISOString(),
              dados: r.ultimo.dados as Inventario,
            }
          : null,
      };
    },
  );

  // The score of the machine (2026-11-05): the reasons and the suggestions, from the same latest inventory. Team only.
  app.get(
    '/api/maquinas/:id/nota',
    { config: ver, schema: { params: idParamSchema } },
    async (req): Promise<{ nota: NotaDaMaquina | null; coletadoEm: string | null }> => {
      if (usuarioObrigatorio(req).tipo !== 'equipe')
        return naoEncontrado(req, 'maquinas', req.params.id);
      const r = await req.comoUsuario(async (tx) => {
        const m = await maquinaVisivel(tx, req.params.id);
        if (!m) return null;
        return { ultimo: await ultimoInventarioValido(tx, m.id) };
      });
      if (!r) return naoEncontrado(req, 'maquinas', req.params.id);
      if (!r.ultimo) return { nota: null, coletadoEm: null };
      return {
        nota: notaDaMaquina(r.ultimo.dados as Inventario),
        coletadoEm: r.ultimo.coletadoEm.toISOString(),
      };
    },
  );

  // The machine report (2026-11-05): a PDF of the score, the summary, the health and the suggestions, for the team to hand to the
  // customer. Team only. It carries nothing internal (see maquinas/laudo.ts). Generating it is audited BEFORE the file leaves.
  app.get(
    '/api/maquinas/:id/laudo',
    { config: ver, schema: { params: idParamSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      if (u.tipo !== 'equipe') return naoEncontrado(req, 'maquinas', req.params.id);
      const r = await req.comoUsuario(async (tx) => {
        const m = await maquinaVisivel(tx, req.params.id);
        if (!m) return null;
        const [c] = await tx
          .select({
            nome: sql<string>`coalesce(${clientes.nomeFantasia}, ${clientes.razaoSocial})`,
          })
          .from(clientes)
          .where(eq(clientes.id, m.clienteId));
        const [nomeDaMaquina] = await tx
          .select({ nome: maquinas.nome })
          .from(maquinas)
          .where(eq(maquinas.id, m.id));
        const ultimo = await ultimoInventarioValido(tx, m.id);
        const [manual] = await tx
          .select({ tipo: maquinaMemoriaManual.tipo })
          .from(maquinaMemoriaManual)
          .where(eq(maquinaMemoriaManual.maquinaId, m.id));
        const linhasDePreco = await tx.select().from(precosDeReferencia);
        if (ultimo) {
          await registrarAuditoria(tx, {
            acao: 'laudo_gerado',
            usuarioId: u.id,
            entidade: 'maquinas',
            entidadeId: m.id,
            clienteId: m.clienteId,
            ip: req.ip,
          });
        }
        return {
          m,
          nomeDaMaquina: nomeDaMaquina?.nome ?? '',
          cliente: c?.nome ?? '',
          ultimo,
          manual: manual?.tipo ?? null,
          linhasDePreco,
        };
      });
      if (!r) return naoEncontrado(req, 'maquinas', req.params.id);
      if (!r.ultimo) {
        throw new ErroHttp(
          409,
          'Esta máquina ainda não enviou o inventário: não há dados para o laudo.',
        );
      }
      const precos: PrecosDeReferencia = {};
      for (const l of r.linhasDePreco) {
        precos[l.chave] = {
          minimoCentavos: l.minimoCentavos,
          medianoCentavos: l.medianoCentavos,
          maximoCentavos: l.maximoCentavos,
          lojas: l.lojas,
          atualizadoEm: l.atualizadoEm.toISOString(),
          fonte: l.fonte,
        };
      }
      const inventario = r.ultimo.dados as Inventario;
      const laudo = montarLaudo({
        maquinaNome: r.nomeDaMaquina,
        clienteNome: r.cliente,
        inventario,
        coletadoEm: r.ultimo.coletadoEm,
        geradoEm: new Date(),
        analise: analiseDeUpgrade(inventario, precos, { memoriaManual: r.manual }),
      });
      const nome = `laudo-${nomeSeguroDeArquivo(r.nomeDaMaquina)}-${new Date().toISOString().slice(0, 10)}.pdf`;
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${nome}"`)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', 'no-store')
        .send(await laudoParaPdf(laudo));
    },
  );

  // The technical data of the machine (hardware, system, antivirus) for the "Dados técnicos" tab: the same latest inventory, but
  // WITHOUT software, services and AnyDesk ID. Team only. It is not a sensitive read (no list of programs, nothing that
  // identifies a person), so it is not audited each time the tab opens; "Ver inventário" and "Mostrar ID" still are.
  app.get(
    '/api/maquinas/:id/especificacoes',
    { config: ver, schema: { params: idParamSchema } },
    async (req): Promise<{ especificacoes: EspecificacoesDaMaquina | null }> => {
      const r = await req.comoUsuario(async (tx) => {
        const m = await maquinaVisivel(tx, req.params.id);
        if (!m) return null;
        return { ultimo: await ultimoInventarioValido(tx, m.id) };
      });
      if (!r) return naoEncontrado(req, 'maquinas', req.params.id);
      if (!r.ultimo) return { especificacoes: null };
      const d = r.ultimo.dados as Inventario;
      return {
        especificacoes: {
          coletadoEm: r.ultimo.coletadoEm.toISOString(),
          maquina: {
            fabricante: d.maquina.fabricante,
            modelo: d.maquina.modelo,
            tipoEquipamento: d.maquina.tipoEquipamento ?? null,
          },
          sistema: d.sistema,
          hardware: d.hardware,
          rede: { macPrincipal: d.rede.macPrincipal, conexao: d.rede.conexao ?? null },
          // Only the recognised browsers, by name: the list of programs stays on the server.
          navegadores: navegadoresInstalados(d.software),
          ...(d.saude ? { saude: d.saude } : {}),
        },
      };
    },
  );

  // The code appears in this answer and nowhere else, ever: only its hash is kept.
  app.post(
    '/api/maquinas/:id/agente/codigo',
    { config: instalar, schema: { params: idParamSchema } },
    async (req, reply): Promise<CodigoInstalacaoGerado> => {
      const codigo = gerarCodigoInstalacao();
      const expiraEm = await req.comoUsuario(async (tx) => {
        if (!(await maquinaVisivel(tx, req.params.id))) return null;
        const r = await tx.execute<{ expira: Date }>(
          sql`select agente_gerar_codigo(${req.params.id}::uuid, ${hashToken(codigo)}) as expira`,
        );
        return new Date(r.rows[0]?.expira ?? Date.now());
      });
      if (!expiraEm) return naoEncontrado(req, 'maquinas', req.params.id);
      void reply.status(201);
      return { codigo: formatarCodigo(codigo), expiraEm: expiraEm.toISOString() };
    },
  );

  app.delete(
    '/api/maquinas/:id/agente/codigo',
    { config: instalar, schema: { params: idParamSchema } },
    async (req) => {
      const revogado = await req.comoUsuario(async (tx) => {
        if (!(await maquinaVisivel(tx, req.params.id))) return null;
        const r = await tx.execute<{ r: boolean }>(
          sql`select agente_revogar_codigo(${req.params.id}::uuid) as r`,
        );
        return r.rows[0]?.r === true;
      });
      if (revogado === null) return naoEncontrado(req, 'maquinas', req.params.id);
      return { revogado };
    },
  );

  // "The typed serial is the right one": confirms this pair of serials, and the alert goes away. (To adopt the
  // collected serial the team edits the serial of the machine as usual.) Nothing is replaced here.
  app.post(
    '/api/maquinas/:id/agente/serial-confirmar',
    { config: instalar, schema: { params: idParamSchema } },
    async (req) => {
      const confirmado = await req.comoUsuario(async (tx) => {
        if (!(await maquinaVisivel(tx, req.params.id))) return null;
        const r = await tx.execute<{ r: boolean }>(
          sql`select maquina_confirmar_serial(${req.params.id}::uuid) as r`,
        );
        return r.rows[0]?.r === true;
      });
      if (confirmado === null) return naoEncontrado(req, 'maquinas', req.params.id);
      return { confirmado };
    },
  );

  app.post(
    '/api/maquinas/:id/agente/revogar',
    { config: instalar, schema: { params: idParamSchema } },
    async (req) => {
      const revogado = await req.comoUsuario(async (tx) => {
        if (!(await maquinaVisivel(tx, req.params.id))) return null;
        const r = await tx.execute<{ r: boolean }>(
          sql`select agente_revogar(${req.params.id}::uuid) as r`,
        );
        return r.rows[0]?.r === true;
      });
      if (revogado === null) return naoEncontrado(req, 'maquinas', req.params.id);
      return { revogado };
    },
  );
}
