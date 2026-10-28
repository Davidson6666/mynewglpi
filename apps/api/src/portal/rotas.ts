// Customer portal API (docs/etapa-4.md, step 7): home, ticket list and ticket detail.
//
// Authorization is the one tested in step 4, applied twice:
//  - the database (RLS) shows a customer user only: tickets of released units; the ones they
//    opened (common user) or all of those units (customer manager); never internal comments;
//  - this module filters again (requester or manager of that customer), as CLAUDE.md asks.
// Nothing here selects an internal column: the response is built field by field.
// Read-only on purpose: confirming and reopening arrive in step 9.
import {
  DIAS_REABERTURA,
  EVENTOS_VISIVEIS_CLIENTE,
  LIMITES_ANEXO,
  MINUTOS_POR_DIA_UTIL,
  ROTULO_URGENCIA,
  abrirChamadoPortalSchema,
  buscaPortalSchema,
  ehStatus,
  formatarDataHoraCliente,
  idParamSchema,
  minutosDeExpedienteEntre,
  numeroExibido,
  prazoDaUrgencia,
  precisaDeAcao,
  primeiroNome,
  statusParaCliente,
  textoPrazoConfirmacao,
  type ChamadoPortalDetalhe,
  type AcoesChamadoPortal,
  type BuscaPortal,
  type ChamadoLigadoPortal,
  type ChamadoPortalResumo,
  type EventoPortal,
  type FormularioChamadoPortal,
  type InicioPortal,
  type NovoChamadoPortalResposta,
} from '@glpi/shared';
import { and, asc, desc, eq, ilike, inArray, ne, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { naoEncontrado } from '../acesso.js';
import { registrarAuditoria } from '../auditoria.js';
import { exigirCliente, usuarioObrigatorio } from '../autorizacao.js';
import { contem } from '../cadastros/comum.js';
import {
  carregarCalendarioPortal,
  politicaParaPortal,
  prazoDePrimeiroAtendimento,
  prazoDeResolucao,
} from '../chamados/sla.js';
import { notificar } from '../chamados/notificacoes.js';
import type { Tx } from '../db/cliente.js';
import {
  categorias,
  chamadoComentarios,
  chamadoEventos,
  chamados,
  clientes,
  maquinaPessoas,
  maquinas,
  setores,
  unidades,
  usuarioCliente,
  usuarios,
  visitas,
} from '../db/schema.js';
import { ErroHttp, MENSAGENS, erroPg } from '../erros.js';

/** Same send key, different content (step 12). */
const MENSAGEM_CHAVE_REUSADA =
  'Este envio já foi usado com outro conteúdo. Recarregue a página e tente de novo.';

const listarSchema = z.object({ encerrados: z.stringbool().default(false) });

/** The portal is for customer users. The team has its own screens and API. */
export function soCliente(req: FastifyRequest) {
  const u = usuarioObrigatorio(req);
  if (u.tipo !== 'cliente') throw new ErroHttp(403, MENSAGENS.semPermissao);
  return u;
}

/** Application-level scope: tickets the user opened, plus every ticket of customers they manage. */
export async function escopo(tx: Tx, usuarioId: string): Promise<SQL | undefined> {
  const gestor = (
    await tx
      .select({ id: usuarioCliente.clienteId })
      .from(usuarioCliente)
      .where(
        and(eq(usuarioCliente.usuarioId, usuarioId), eq(usuarioCliente.eGestorDoCliente, true)),
      )
  ).map((x) => x.id);
  // The requester of the ticket, the requester of any ticket it continues (a ticket opened by
  // "O problema continua" after 7 days belongs to whoever clicked, but the original requester
  // keeps following the problem), and the customer manager. The database applies the same rule.
  const daCadeia = sql`exists (select 1 from app_solicitantes_da_cadeia(${chamados.chamadoOrigemId}) as s(id) where s.id = ${usuarioId}::uuid)`;
  return gestor.length
    ? or(eq(chamados.solicitanteId, usuarioId), daCadeia, inArray(chamados.clienteId, gestor))
    : or(eq(chamados.solicitanteId, usuarioId), daCadeia);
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
  fechadoEm: chamados.fechadoEm,
  unidadeId: chamados.unidadeId,
  origemId: chamados.chamadoOrigemId,
};

export function consulta(tx: Tx, onde: (SQL | undefined)[]) {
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

export async function resumos(tx: Tx, linhas: Linha[]): Promise<ChamadoPortalResumo[]> {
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

/**
 * What the customer may do right now (the screen only draws the buttons).
 * Reopening: a resolved ticket goes back to work; a closed one does too within 7 calendar
 * days (the database enforces the same limit); after that a new linked ticket is created,
 * which needs a unit (the new ticket must belong to a unit released to the user).
 */
export function acoesDoChamado(
  l: { status: string; fechadoEm: Date | null; unidadeId: string | null },
  agora: Date,
): AcoesChamadoPortal {
  let reabrir: AcoesChamadoPortal['reabrir'] = null;
  if (l.status === 'resolvido') reabrir = 'mesmo';
  else if (l.status === 'fechado') {
    const dentro =
      l.fechadoEm !== null &&
      agora.getTime() - l.fechadoEm.getTime() < DIAS_REABERTURA * 86_400_000;
    reabrir = dentro ? 'mesmo' : l.unidadeId ? 'novo' : null;
  }
  return { comentar: l.status !== 'fechado', confirmar: l.status === 'resolvido', reabrir };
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

        // The deadline sentence uses the SAME calendar as every SLA deadline (business hours,
        // lunch break, holidays): it is computed here and the screen only shows it.
        const agora = req.server.deps.agora?.() ?? new Date();
        let diasUteis: number | null = null;
        let textoPrazo: string | null = null;
        if (l.status === 'resolvido' && l.prazoConfirmacao) {
          const minutos = minutosDeExpedienteEntre(
            agora,
            l.prazoConfirmacao,
            await carregarCalendarioPortal(tx),
          );
          diasUteis = Math.ceil(minutos / MINUTOS_POR_DIA_UTIL);
          textoPrazo = textoPrazoConfirmacao(minutos);
        }
        const ligado = async (onde: SQL): Promise<ChamadoLigadoPortal[]> =>
          (await consulta(tx, [await escopo(tx, u.id), onde]).orderBy(asc(chamados.abertoEm))).map(
            (x) => ({ id: x.id, numero: numeroExibido(x.codigoCliente, x.numero) }),
          );
        const origem = l.origemId ? ((await ligado(eq(chamados.id, l.origemId)))[0] ?? null) : null;
        const continuacoes = await ligado(eq(chamados.chamadoOrigemId, l.id));

        const concluido = l.status === 'resolvido' || l.status === 'fechado';
        const detalhe: ChamadoPortalDetalhe = {
          ...base,
          descricao: l.descricao,
          resumoSolucao: concluido ? l.resumoSolucao : null,
          prazoConfirmacaoEm:
            l.status === 'resolvido' && l.prazoConfirmacao
              ? l.prazoConfirmacao.toISOString()
              : null,
          diasUteisRestantes: diasUteis,
          prazoConfirmacaoTexto: textoPrazo,
          acoes: acoesDoChamado(l, agora),
          origem,
          continuacoes,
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

  // ---------- Search (the portal's own; the top-bar search is the team's) ----------
  // Only the user's own tickets (by number or title) and the machines of the units released
  // to them (by name or sector). It never reads comments, AnyDesk IDs, IPs, serials or
  // sessions, and a ticket of another customer is simply not there, like one that does not exist.
  app.get(
    '/api/portal/busca',
    { config: ver, schema: { querystring: buscaPortalSchema } },
    async (req): Promise<BuscaPortal> => {
      const u = soCliente(req);
      const q = req.query.q;
      const padrao = contem(q);
      const numero = /^(?:(.+)-)?(\d{1,9})$/.exec(q.trim());
      const porNumero = numero
        ? and(
            eq(chamados.numero, Number(numero[2])),
            numero[1] ? eq(clientes.codigoCliente, numero[1].toUpperCase()) : undefined,
          )
        : undefined;
      return req.comoUsuario(async (tx) => {
        const linhas = await consulta(tx, [
          await escopo(tx, u.id),
          or(ilike(chamados.titulo, padrao), porNumero),
        ])
          .orderBy(desc(chamados.abertoEm))
          .limit(10);
        const achadas = await tx
          .select({
            id: maquinas.id,
            nome: maquinas.nome,
            unidade: unidades.nome,
            setor: setores.nome,
          })
          .from(maquinas)
          .innerJoin(unidades, eq(unidades.id, maquinas.unidadeId))
          .leftJoin(setores, eq(setores.id, maquinas.setorId))
          .where(
            and(
              eq(maquinas.ativo, true),
              or(ilike(maquinas.nome, padrao), ilike(setores.nome, padrao)),
            ),
          )
          .orderBy(asc(maquinas.nome))
          .limit(10);
        return { chamados: await resumos(tx, linhas), maquinas: achadas };
      });
    },
  );

  // ---------- Data for the "Abrir chamado" form ----------
  app.get(
    '/api/portal/formulario-chamado',
    { config: ver },
    async (req): Promise<FormularioChamadoPortal> => {
      const u = soCliente(req);
      return req.comoUsuario(async (tx) => {
        // All under RLS: only released units, the machines of those units, global categories.
        const unids = await tx
          .select({ id: unidades.id, nome: unidades.nome })
          .from(unidades)
          .where(eq(unidades.ativo, true))
          .orderBy(asc(unidades.nome));
        const maqs = await tx
          .select({
            id: maquinas.id,
            nome: maquinas.nome,
            setor: setores.nome,
            unidadeId: maquinas.unidadeId,
          })
          .from(maquinas)
          .leftJoin(setores, eq(setores.id, maquinas.setorId))
          .where(eq(maquinas.ativo, true))
          .orderBy(asc(maquinas.nome));
        const cats = await tx
          .select({ id: categorias.id, nome: categorias.nome })
          .from(categorias)
          .orderBy(asc(categorias.nome));
        // RLS lets a customer read only the rows linked to their own account, so this never reveals who uses the others.
        const minhas = new Set(
          (
            await tx
              .select({ maquinaId: maquinaPessoas.maquinaId })
              .from(maquinaPessoas)
              .where(eq(maquinaPessoas.usuarioId, u.id))
          ).map((x) => x.maquinaId),
        );
        return {
          unidades: unids,
          maquinas: maqs
            .map((m) => ({ ...m, minha: minhas.has(m.id) }))
            .sort((x, y) => Number(y.minha) - Number(x.minha)),
          categorias: cats,
          conta: { nome: u.nome, email: u.email },
          anexos: {
            ativo: app.deps.anexos?.envioAtivo === true,
            arquivos: LIMITES_ANEXO.arquivosPorChamado,
            bytesPorArquivo: LIMITES_ANEXO.bytesPorArquivo,
            bytesTotal: LIMITES_ANEXO.bytesPorChamado,
          },
        };
      });
    },
  );

  // ---------- Open a ticket ----------
  // Every field is validated here (the form only helps). The database repeats the rules that
  // protect it: own user as requester, released unit, visible machine of that unit, no
  // internal field, text limits, and at most 20 tickets per user per hour.
  app.post(
    '/api/portal/chamados',
    { config: ver, schema: { body: abrirChamadoPortalSchema } },
    async (req, reply) => {
      const u = soCliente(req);
      if (!u.permissoes.includes('abrir_chamados')) {
        throw new ErroHttp(403, MENSAGENS.semPermissao);
      }
      // Who is opening it: a computer must say which person (told, not proven); nobody else may use the field.
      if (u.maquina && !req.body.pessoaInformada) {
        throw new ErroHttp(400, 'Escolha quem está abrindo o chamado.', {
          campos: { pessoaInformada: 'Escolha quem está abrindo o chamado.' },
        });
      }
      if (!u.maquina && req.body.pessoaInformada) {
        throw new ErroHttp(400, MENSAGENS.camposInvalidos);
      }
      // The session of a COMPUTER opens tickets about that computer, whatever the request says (the database also refuses any other).
      const b = u.maquina ? { ...req.body, maquinaId: u.maquina.id } : req.body;
      const chave = b.chaveEnvio ?? null;

      // Send key (step 12): the same key from the same user is the same attempt. The ticket made
      // by the first attempt is returned again (same answer, nothing created, nothing announced);
      // the same key with other content is refused so one send is never reused for another text.
      const jaCriado = async (tx: Tx) => {
        if (!chave) return null;
        const [l] = await tx
          .select({ c: chamados, codigo: clientes.codigoCliente })
          .from(chamados)
          .innerJoin(clientes, eq(clientes.id, chamados.clienteId))
          .where(and(eq(chamados.solicitanteId, u.id), eq(chamados.chaveEnvio, chave)));
        if (!l) return null;
        const igual =
          l.c.titulo === b.titulo &&
          l.c.descricao === b.descricao &&
          l.c.urgenciaDeclarada === b.urgencia &&
          (l.c.categoriaId ?? null) === (b.categoriaId ?? null) &&
          (l.c.contatoRetorno ?? null) === (b.contatoRetorno ?? null) &&
          (l.c.maquinaId ?? null) === (b.maquinaId ?? null) &&
          (!b.unidadeId || l.c.unidadeId === b.unidadeId);
        if (!igual) throw new ErroHttp(409, MENSAGEM_CHAVE_REUSADA);
        return { c: l.c, codigo: l.codigo };
      };

      let novo: { c: typeof chamados.$inferSelect; codigo: string };
      try {
        novo = await abrirNovo();
      } catch (err) {
        // Two sends with the same key at the same time: the database let only one in (unique
        // index); the other one answers with the ticket that won.
        const pg = erroPg(err);
        if (!chave || pg?.constraint !== 'chamados_chave_envio_unica') throw err;
        const existente = await req.comoUsuario(jaCriado);
        if (!existente) throw err;
        novo = existente;
      }
      const resposta: NovoChamadoPortalResposta = {
        id: novo.c.id,
        numero: numeroExibido(novo.codigo, novo.c.numero),
        urgencia: ROTULO_URGENCIA[novo.c.urgenciaDeclarada],
        prazoPrimeiroAtendimento: prazoDaUrgencia(novo.c.urgenciaDeclarada),
      };
      return reply.status(201).send(resposta);

      function abrirNovo() {
        return req.comoUsuario(async (tx) => {
          const repetido = await jaCriado(tx);
          if (repetido) return repetido;
          // The unit: a machine implies its unit; otherwise the one chosen, or the only one.
          let unidadeId = b.unidadeId ?? null;
          let setorId: string | null = null;
          if (b.maquinaId) {
            const [m] = await tx
              .select({ unidadeId: maquinas.unidadeId, setorId: maquinas.setorId })
              .from(maquinas)
              .where(and(eq(maquinas.id, b.maquinaId), eq(maquinas.ativo, true)));
            // Not visible (other unit not released, other customer) or unknown: same message.
            if (!m || (unidadeId && unidadeId !== m.unidadeId)) {
              throw new ErroHttp(400, 'Escolha uma máquina da lista.', {
                campos: { maquinaId: 'Escolha uma máquina da lista.' },
              });
            }
            unidadeId = m.unidadeId;
            setorId = m.setorId;
          }
          const liberadas = await tx
            .select({ id: unidades.id, clienteId: unidades.clienteId })
            .from(unidades)
            .where(eq(unidades.ativo, true));
          if (!liberadas.length) {
            throw new ErroHttp(
              403,
              'Seu acesso ainda não tem unidades liberadas. Fale com a loja.',
            );
          }
          if (!unidadeId && liberadas.length === 1) unidadeId = liberadas[0]?.id ?? null;
          const unidade = liberadas.find((x) => x.id === unidadeId);
          if (!unidade) {
            throw new ErroHttp(400, 'Escolha uma unidade da lista.', {
              campos: { unidadeId: 'Escolha uma unidade da lista.' },
            });
          }
          if (b.categoriaId) {
            const [c] = await tx
              .select({ id: categorias.id })
              .from(categorias)
              .where(eq(categorias.id, b.categoriaId));
            if (!c) {
              throw new ErroHttp(400, 'Escolha uma categoria da lista.', {
                campos: { categoriaId: 'Escolha uma categoria da lista.' },
              });
            }
          }

          const abertoEm = new Date();
          const politica = await politicaParaPortal(tx, unidade.clienteId, b.urgencia);
          const cal = await carregarCalendarioPortal(tx);
          const [c] = await tx
            .insert(chamados)
            .values({
              clienteId: unidade.clienteId,
              unidadeId: unidade.id,
              setorId,
              maquinaId: b.maquinaId ?? null,
              solicitanteId: u.id,
              solicitanteNome: u.maquina
                ? `${b.pessoaInformada} (informado no ${u.maquina.nome})`.slice(0, 120)
                : u.nome,
              titulo: b.titulo,
              descricao: b.descricao,
              urgenciaDeclarada: b.urgencia,
              categoriaId: b.categoriaId ?? null,
              contatoRetorno: b.contatoRetorno ?? null,
              chaveEnvio: chave,
              abertoEm,
              prazoPrimeiroAtendimento: prazoDePrimeiroAtendimento(abertoEm, politica),
              prazoResolucao: prazoDeResolucao(abertoEm, politica, cal, []),
            })
            .returning();
          if (!c) throw new Error('chamado not created');
          await registrarAuditoria(tx, {
            acao: 'chamado_aberto',
            usuarioId: u.id,
            entidade: 'chamados',
            entidadeId: c.id,
            clienteId: c.clienteId,
            ip: req.ip,
            detalhes: { chamado_id: c.id },
          });
          // The team group gets number, customer, urgency, title and link; never the description.
          await notificar(tx, {
            tipo: b.urgencia === 'critica' ? 'chamado_critico' : 'chamado_novo',
            chamadoId: c.id,
            clienteId: c.clienteId,
          });
          const [cli] = await tx
            .select({ codigo: clientes.codigoCliente })
            .from(clientes)
            .where(eq(clientes.id, c.clienteId));
          return { c, codigo: cli?.codigo ?? '' };
        });
      }
    },
  );
}
