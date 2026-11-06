import {
  ROTULO_URGENCIA,
  numeroExibido,
  textoAvisoPortal,
  type TipoNotificacao,
  type Urgencia,
} from '@glpi/shared';
import { and, eq, inArray, isNull, lte, or } from 'drizzle-orm';
import type { Db, Tx } from '../db/cliente.js';
import type { Mailer } from '../email/email.js';
import { emailAvisoChamado } from '../email/modelos.js';
import {
  chamados,
  clientes,
  notificacaoEnvios,
  notificacoes,
  perfis,
  preferenciasAviso,
  usuarioPerfis,
  usuarios,
} from '../db/schema.js';
import { ErroTelegram, type Telegram } from './telegram.js';

type Conexao = Db | Tx;

/** Types that also go to the team's Telegram group. */
const PARA_O_GRUPO = new Set<TipoNotificacao>([
  'chamado_novo',
  'chamado_critico',
  'sla_alerta',
  'sla_estourado',
  'escalonamento',
]);

const TITULO: Record<TipoNotificacao, string> = {
  chamado_novo: 'Chamado novo',
  chamado_critico: '🔴 Chamado crítico',
  sla_alerta: '⚠️ Prazo perto de vencer',
  sla_estourado: '⛔ Prazo estourado',
  escalonamento: '⬆️ Escalonado ao gestor',
  comentario: 'Novo comentário',
  atribuido: 'Chamado atribuído a você',
  envio_falhou: 'Falha no envio de notificação',
  status_alterado: 'Status do chamado alterado',
  reaberto: 'Chamado reaberto pelo cliente',
  solicitacao_lgpd: 'Nova solicitação de dados (LGPD)',
  disco_falhando: '💽 HD/SSD prestes a falhar',
};

/** Active users with the gestor profile (escalation recipients). */
export async function gestores(db: Conexao): Promise<string[]> {
  const r = await db
    .selectDistinct({ id: usuarios.id })
    .from(usuarios)
    .innerJoin(usuarioPerfis, eq(usuarioPerfis.usuarioId, usuarios.id))
    .innerJoin(perfis, eq(perfis.id, usuarioPerfis.perfilId))
    .where(and(eq(usuarios.ativo, true), eq(perfis.codigo, 'gestor')));
  return r.map((x) => x.id);
}

/**
 * Recipients of a new LGPD request (David, 2026-10-16/17): the store's managers (gestor
 * profile), who answer for the company to customers, and the admins, who carry out the copy
 * or deletion. Never technicians, never the customer's own manager.
 */
export async function destinatariosSolicitacaoLgpd(db: Conexao): Promise<string[]> {
  const r = await db
    .selectDistinct({ id: usuarios.id })
    .from(usuarios)
    .innerJoin(usuarioPerfis, eq(usuarioPerfis.usuarioId, usuarios.id))
    .innerJoin(perfis, eq(perfis.id, usuarioPerfis.perfilId))
    .where(
      and(
        eq(usuarios.ativo, true),
        eq(usuarios.tipo, 'equipe'),
        inArray(perfis.codigo, ['gestor', 'admin']),
      ),
    );
  return r.map((x) => x.id);
}

/**
 * Queues notifications about a ticket: panel entries for `destinatarios` (delivered
 * immediately) and, for group-worthy types, one pending Telegram message.
 */
export async function notificar(
  db: Conexao,
  n: { tipo: TipoNotificacao; chamadoId: string; clienteId: string; destinatarios?: string[] },
): Promise<void> {
  const agora = new Date();
  const painel = [...new Set(n.destinatarios ?? [])].map((destinatarioId) => ({
    destinatarioId,
    clienteId: n.clienteId,
    canal: 'painel' as const,
    tipo: n.tipo,
    referenciaId: n.chamadoId,
    status: 'enviada' as const,
    enviadaEm: agora,
  }));
  const grupo = PARA_O_GRUPO.has(n.tipo)
    ? [
        {
          destinatarioId: null,
          clienteId: n.clienteId,
          canal: 'telegram' as const,
          tipo: n.tipo,
          referenciaId: n.chamadoId,
          status: 'pendente' as const,
          proximaTentativaEm: agora,
        },
      ]
    : [];
  if (painel.length + grupo.length) await db.insert(notificacoes).values([...painel, ...grupo]);
}

/**
 * Telegram text: number, customer, urgency, title and link only (docs/etapa-3.md).
 * The description is never read here.
 */
export function montarMensagem(
  tipo: TipoNotificacao,
  c: {
    id: string;
    numero: number;
    titulo: string;
    urgencia: Urgencia;
    codigoCliente: string;
    cliente: string;
  },
  appUrl: string,
): string {
  return [
    TITULO[tipo],
    `${numeroExibido(c.codigoCliente, c.numero)} · ${c.cliente}`,
    `Urgência: ${ROTULO_URGENCIA[c.urgencia]}`,
    `Título: ${c.titulo}`,
    `${appUrl}/chamados/${c.id}`,
  ].join('\n');
}

/** Retry delay: 1, 2, 4, 8... minutes. */
function proximaTentativa(agora: Date, tentativas: number): Date {
  return new Date(agora.getTime() + 2 ** Math.max(0, tentativas - 1) * 60_000);
}

/** Sends due Telegram notifications; failures are recorded and retried, never lost. */
export async function enviarPendentes(
  db: Db,
  telegram: Telegram,
  opcoes: { appUrl: string; maxTentativas: number; agora: Date },
): Promise<void> {
  const pendentes = await db
    .select()
    .from(notificacoes)
    .where(
      and(
        eq(notificacoes.canal, 'telegram'),
        eq(notificacoes.status, 'pendente'),
        or(
          isNull(notificacoes.proximaTentativaEm),
          lte(notificacoes.proximaTentativaEm, opcoes.agora),
        ),
      ),
    )
    .limit(100);
  if (!pendentes.length) return;

  const ids = [...new Set(pendentes.map((p) => p.referenciaId).filter((x): x is string => !!x))];
  const dados = ids.length
    ? await db
        .select({
          id: chamados.id,
          numero: chamados.numero,
          titulo: chamados.titulo,
          urgencia: chamados.urgenciaConfirmada,
          urgenciaDeclarada: chamados.urgenciaDeclarada,
          codigoCliente: clientes.codigoCliente,
          cliente: clientes.razaoSocial,
        })
        .from(chamados)
        .innerJoin(clientes, eq(clientes.id, chamados.clienteId))
        .where(inArray(chamados.id, ids))
    : [];

  for (const n of pendentes) {
    const c = dados.find((d) => d.id === n.referenciaId);
    const tentativa = n.tentativas + 1;
    let sucesso = false;
    let erro: string | null = null;
    if (!c) {
      erro = 'chamado_inexistente';
    } else {
      try {
        const r = await telegram.enviar(
          montarMensagem(
            n.tipo,
            { ...c, urgencia: c.urgencia ?? c.urgenciaDeclarada },
            opcoes.appUrl,
          ),
        );
        sucesso = true;
        if (r === 'simulado') erro = 'simulado';
      } catch (e) {
        erro = e instanceof ErroTelegram ? e.codigo : 'desconhecido';
      }
    }
    await db.insert(notificacaoEnvios).values({
      notificacaoId: n.id,
      tentativa,
      sucesso,
      erro,
      ocorridoEm: opcoes.agora,
    });
    const definitiva = !sucesso && tentativa >= opcoes.maxTentativas;
    await db
      .update(notificacoes)
      .set({
        tentativas: tentativa,
        status: sucesso ? 'enviada' : definitiva ? 'falhou' : 'pendente',
        enviadaEm: sucesso ? opcoes.agora : null,
        proximaTentativaEm:
          sucesso || definitiva ? null : proximaTentativa(opcoes.agora, tentativa),
      })
      .where(eq(notificacoes.id, n.id));
  }
}

/**
 * Sends the due customer e-mail notices (step 11). The database wrote them (trigger
 * `chamado_avisar_cliente`); here, right before sending, the person's state is checked again:
 * deactivated or having turned that notice off since then means 'cancelada', never sent.
 * With `ativo` false (AVISOS_EMAIL_ATIVO) nothing leaves the server: the attempt is recorded
 * as 'simulado'. Failures are recorded by code and retried, like Telegram. The text has only the
 * ticket number, a fixed sentence and a login link (see emailAvisoChamado).
 */
export async function enviarEmailsPendentes(
  db: Db,
  mailer: Mailer,
  opcoes: { appUrl: string; maxTentativas: number; agora: Date; ativo: boolean },
): Promise<void> {
  const pendentes = await db
    .select()
    .from(notificacoes)
    .where(
      and(
        eq(notificacoes.canal, 'email'),
        eq(notificacoes.status, 'pendente'),
        or(
          isNull(notificacoes.proximaTentativaEm),
          lte(notificacoes.proximaTentativaEm, opcoes.agora),
        ),
      ),
    )
    .limit(100);

  for (const n of pendentes) {
    const tentativa = n.tentativas + 1;
    const [u] = n.destinatarioId
      ? await db
          .select({
            email: usuarios.email,
            ativo: usuarios.ativo,
            tipo: usuarios.tipo,
            maquinaId: usuarios.maquinaId,
          })
          .from(usuarios)
          .where(eq(usuarios.id, n.destinatarioId))
      : [];
    const [pref] = n.destinatarioId
      ? await db
          .select({
            status: preferenciasAviso.emailStatus,
            resposta: preferenciasAviso.emailResposta,
          })
          .from(preferenciasAviso)
          .where(eq(preferenciasAviso.usuarioId, n.destinatarioId))
      : [];
    const [c] = n.referenciaId
      ? await db
          .select({
            id: chamados.id,
            numero: chamados.numero,
            codigoCliente: clientes.codigoCliente,
          })
          .from(chamados)
          .innerJoin(clientes, eq(clientes.id, chamados.clienteId))
          .where(eq(chamados.id, n.referenciaId))
      : [];

    let estado: 'enviada' | 'cancelada' | 'tentar_de_novo' = 'enviada';
    let erro: string | null = null;
    const querEmail = n.tipo === 'comentario' ? (pref?.resposta ?? true) : (pref?.status ?? true);
    if (!u || !u.ativo || u.tipo !== 'cliente' || u.maquinaId || !c) {
      estado = 'cancelada';
      erro = 'destinatario_ou_chamado_indisponivel';
    } else if (!querEmail) {
      estado = 'cancelada';
      erro = 'preferencia_desligada';
    } else if (!opcoes.ativo) {
      erro = 'simulado';
    } else if (n.tipo !== 'status_alterado' && n.tipo !== 'comentario') {
      estado = 'cancelada';
      erro = 'tipo_sem_modelo';
    } else {
      try {
        await mailer.enviar(
          emailAvisoChamado(u.email, {
            numero: numeroExibido(c.codigoCliente, c.numero),
            frase: textoAvisoPortal(n.tipo, n.detalhe),
            link: `${opcoes.appUrl}/entrar?volta=${encodeURIComponent(`/meus-chamados/${c.id}`)}`,
          }),
        );
      } catch {
        // Only a code: SMTP errors can carry the address.
        estado = 'tentar_de_novo';
        erro = 'falha_smtp';
      }
    }

    await db.insert(notificacaoEnvios).values({
      notificacaoId: n.id,
      tentativa,
      sucesso: estado === 'enviada',
      erro,
      ocorridoEm: opcoes.agora,
    });
    const definitiva = estado === 'tentar_de_novo' && tentativa >= opcoes.maxTentativas;
    await db
      .update(notificacoes)
      .set({
        tentativas: tentativa,
        status:
          estado === 'enviada'
            ? 'enviada'
            : estado === 'cancelada'
              ? 'cancelada'
              : definitiva
                ? 'falhou'
                : 'pendente',
        enviadaEm: estado === 'enviada' ? opcoes.agora : null,
        proximaTentativaEm:
          estado === 'tentar_de_novo' && !definitiva
            ? proximaTentativa(opcoes.agora, tentativa)
            : null,
      })
      .where(eq(notificacoes.id, n.id));
  }
}
