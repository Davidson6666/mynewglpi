// Portal, step 10 (docs/etapa-4.md): "Minhas máquinas", "Minha unidade e contatos" and the
// WhatsApp consent. Everything here runs under RLS and answers a machine that is not visible
// (unit not released, another customer, unknown) with the same 404.
//
// What a customer never receives about a machine: IP, serial, patrimony, current user, AnyDesk
// ID, remote sessions or machine history. Only name, sector, unit, a plain status and tickets.
import {
  idParamSchema,
  estadoDoAgente,
  statusMaquinaParaCliente,
  type EmpresasPortal,
  type MaquinaPortalDetalhe,
  type MaquinaPortalResumo,
  type PessoaPortal,
  type WhatsappPortal,
} from '@glpi/shared';
import { and, asc, desc, eq, inArray, isNotNull, isNull, max, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { naoEncontrado } from '../acesso.js';
import { registrarAuditoria } from '../auditoria.js';
import { exigirCliente } from '../autorizacao.js';
import type { Tx } from '../db/cliente.js';
import {
  chamados,
  clientes,
  maquinaPessoas,
  maquinas,
  setores,
  unidades,
  usuarioCliente,
  usuarioClienteUnidades,
  usuarios,
} from '../db/schema.js';
import { ErroHttp } from '../erros.js';
import { consulta, escopo, resumos, soCliente } from './rotas.js';

const COLUNAS_MAQUINA = {
  id: maquinas.id,
  nome: maquinas.nome,
  setor: setores.nome,
  unidade: unidades.nome,
  statusAgente: maquinas.statusAgente,
  ultimoContatoEm: maquinas.ultimoContatoEm,
};

export function rotasPortalEmpresa(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const verMaquinas = exigirCliente('ver_maquinas');
  const ver = exigirCliente('ver_chamados');

  function maquinasVisiveis(tx: Tx) {
    return tx
      .select(COLUNAS_MAQUINA)
      .from(maquinas)
      .innerJoin(unidades, eq(unidades.id, maquinas.unidadeId))
      .leftJoin(setores, eq(setores.id, maquinas.setorId));
  }

  /** Ids of the machines the team linked to THIS account. RLS lets a customer read only their own rows, never the other names. */
  async function minhasMaquinas(tx: Tx, usuarioId: string): Promise<Set<string>> {
    const r = await tx
      .select({ maquinaId: maquinaPessoas.maquinaId })
      .from(maquinaPessoas)
      .where(eq(maquinaPessoas.usuarioId, usuarioId));
    return new Set(r.map((x) => x.maquinaId));
  }

  // ---------- My machines ----------
  app.get(
    '/api/portal/maquinas',
    { config: verMaquinas },
    async (req): Promise<MaquinaPortalResumo[]> => {
      const u = soCliente(req);
      return req.comoUsuario(async (tx) => {
        // RLS: only machines of the units released to this user.
        const ms = await maquinasVisiveis(tx)
          .where(eq(maquinas.ativo, true))
          .orderBy(asc(unidades.nome), asc(maquinas.nome));
        const ultimos = ms.length
          ? await tx
              .select({ maquinaId: chamados.maquinaId, em: max(chamados.abertoEm) })
              .from(chamados)
              .where(
                and(
                  await escopo(tx, u.id),
                  inArray(
                    chamados.maquinaId,
                    ms.map((m) => m.id),
                  ),
                ),
              )
              .groupBy(chamados.maquinaId)
          : [];
        const porMaquina = new Map(ultimos.map((x) => [x.maquinaId, x.em]));
        const minhas = await minhasMaquinas(tx, u.id);
        // The person's own computers come first; the order inside each group is the unit and the name, as before.
        return ms
          .map((m) => ({
            id: m.id,
            nome: m.nome,
            setor: m.setor,
            unidade: m.unidade,
            status: statusMaquinaParaCliente(estadoDoAgente(m.statusAgente, m.ultimoContatoEm)),
            ultimoChamadoEm: porMaquina.get(m.id)?.toISOString() ?? null,
            minha: minhas.has(m.id),
          }))
          .sort((a, b) => Number(b.minha) - Number(a.minha));
      });
    },
  );

  app.get(
    '/api/portal/maquinas/:id',
    { config: verMaquinas, schema: { params: idParamSchema } },
    async (req): Promise<MaquinaPortalDetalhe> => {
      const u = soCliente(req);
      const r = await req.comoUsuario(async (tx): Promise<MaquinaPortalDetalhe | null> => {
        const [m] = await maquinasVisiveis(tx).where(
          and(eq(maquinas.id, req.params.id), eq(maquinas.ativo, true)),
        );
        if (!m) return null;
        const linhas = await consulta(tx, [await escopo(tx, u.id), eq(chamados.maquinaId, m.id)])
          .orderBy(desc(chamados.abertoEm))
          .limit(50);
        return {
          id: m.id,
          nome: m.nome,
          setor: m.setor,
          unidade: m.unidade,
          status: statusMaquinaParaCliente(estadoDoAgente(m.statusAgente, m.ultimoContatoEm)),
          ultimoChamadoEm: linhas[0]?.abertoEm.toISOString() ?? null,
          minha: (await minhasMaquinas(tx, u.id)).has(m.id),
          chamados: await resumos(tx, linhas),
        };
      });
      // Unit not released, another customer or unknown: the same 404 (existing ones are audited).
      if (!r) return naoEncontrado(req, 'maquinas', req.params.id);
      return r;
    },
  );

  // ---------- My company, units and contacts ----------
  app.get('/api/portal/empresa', { config: ver }, async (req): Promise<EmpresasPortal> => {
    const u = soCliente(req);
    return req.comoUsuario(async (tx) => {
      const vinculos = await tx
        .select({ clienteId: usuarioCliente.clienteId, gestor: usuarioCliente.eGestorDoCliente })
        .from(usuarioCliente)
        .where(eq(usuarioCliente.usuarioId, u.id));

      const empresas: EmpresasPortal['empresas'] = [];
      for (const v of vinculos) {
        const [cli] = await tx
          .select({
            nome: clientes.razaoSocial,
            nomeFantasia: clientes.nomeFantasia,
            endereco: clientes.endereco,
          })
          .from(clientes)
          .where(eq(clientes.id, v.clienteId));
        if (!cli) continue;

        // RLS: only the units released to this user, and the sectors of those units.
        const uns = await tx
          .select({
            id: unidades.id,
            nome: unidades.nome,
            endereco: unidades.endereco,
            responsavelLocal: unidades.responsavelLocal,
          })
          .from(unidades)
          .where(and(eq(unidades.clienteId, v.clienteId), eq(unidades.ativo, true)))
          .orderBy(asc(unidades.nome));
        const ids = uns.map((x) => x.id);
        const sets = ids.length
          ? await tx
              .select({ unidadeId: setores.unidadeId, nome: setores.nome })
              .from(setores)
              .where(and(inArray(setores.unidadeId, ids), eq(setores.ativo, true)))
              .orderBy(asc(setores.nome))
          : [];

        // People who open tickets in these units. The e-mail is for the manager only.
        const ligados = ids.length
          ? await tx
              .selectDistinct({ usuarioId: usuarioClienteUnidades.usuarioId })
              .from(usuarioClienteUnidades)
              .where(
                and(
                  eq(usuarioClienteUnidades.clienteId, v.clienteId),
                  inArray(usuarioClienteUnidades.unidadeId, ids),
                ),
              )
          : [];
        const pessoasLinhas = ligados.length
          ? await tx
              .select({
                id: usuarios.id,
                nome: usuarios.nome,
                email: usuarios.email,
                gestor: usuarioCliente.eGestorDoCliente,
              })
              .from(usuarioCliente)
              .innerJoin(usuarios, eq(usuarios.id, usuarioCliente.usuarioId))
              .where(
                and(
                  eq(usuarioCliente.clienteId, v.clienteId),
                  inArray(
                    usuarios.id,
                    ligados.map((l) => l.usuarioId),
                  ),
                  eq(usuarios.ativo, true),
                  eq(usuarios.tipo, 'cliente'),
                  isNull(usuarios.maquinaId),
                ),
              )
              .orderBy(asc(usuarios.nome))
          : [];
        const pessoas: PessoaPortal[] = pessoasLinhas.map((p) => ({
          nome: p.nome,
          perfil: p.gestor ? 'Gestor do cliente' : 'Usuário',
          email: v.gestor ? p.email : null,
          voce: p.id === u.id,
        }));

        empresas.push({
          nome: cli.nome,
          nomeFantasia: cli.nomeFantasia,
          endereco: cli.endereco,
          unidades: uns.map((x) => ({
            id: x.id,
            nome: x.nome,
            endereco: x.endereco,
            responsavelLocal: x.responsavelLocal,
            setores: sets.filter((s) => s.unidadeId === x.id).map((s) => s.nome),
          })),
          pessoas,
          podeGerirEquipe: v.gestor,
        });
      }
      return { empresas };
    });
  });

  // ---------- WhatsApp consent: stored only, no message is ever sent ----------
  // Withdrawing never erases the consent date: it fills a separate column, so the store can
  // prove when the customer accepted and when they withdrew. A NEW consent after a withdrawal
  // starts over (new date, withdrawal cleared); every step stays in the audit trail.
  // Only the user's own row is touched (the id comes from the session, never from the request).
  async function estadoWhatsapp(tx: Tx, usuarioId: string): Promise<WhatsappPortal> {
    const [x] = await tx
      .select({
        em: usuarios.consentimentoWhatsappEm,
        retirado: usuarios.consentimentoWhatsappRetiradoEm,
      })
      .from(usuarios)
      .where(eq(usuarios.id, usuarioId));
    return {
      aceitoEm: x?.em?.toISOString() ?? null,
      retiradoEm: x?.retirado?.toISOString() ?? null,
      ativo: !!x?.em && !x.retirado,
    };
  }

  async function primeiroCliente(tx: Tx, usuarioId: string): Promise<string | null> {
    const [v] = await tx
      .select({ clienteId: usuarioCliente.clienteId })
      .from(usuarioCliente)
      .where(eq(usuarioCliente.usuarioId, usuarioId));
    return v?.clienteId ?? null;
  }

  app.get('/api/portal/whatsapp', { config: ver }, async (req): Promise<WhatsappPortal> => {
    const u = soCliente(req);
    return req.comoUsuario((tx) => estadoWhatsapp(tx, u.id));
  });

  app.post(
    '/api/portal/whatsapp/aceitar',
    { config: ver },
    async (req): Promise<WhatsappPortal> => {
      const u = soCliente(req);
      return req.comoUsuario(async (tx) => {
        // Only when there is no active consent: accepting again does not overwrite the date.
        const mudou = await tx
          .update(usuarios)
          .set({ consentimentoWhatsappEm: sql`now()`, consentimentoWhatsappRetiradoEm: null })
          .where(
            and(
              eq(usuarios.id, u.id),
              or(
                isNull(usuarios.consentimentoWhatsappEm),
                isNotNull(usuarios.consentimentoWhatsappRetiradoEm),
              ),
            ),
          )
          .returning({ id: usuarios.id });
        if (mudou.length > 0) {
          await registrarAuditoria(tx, {
            acao: 'consentimento_whatsapp_dado',
            usuarioId: u.id,
            entidade: 'usuarios',
            entidadeId: u.id,
            clienteId: await primeiroCliente(tx, u.id),
            ip: req.ip,
          });
        }
        return estadoWhatsapp(tx, u.id);
      });
    },
  );

  app.post(
    '/api/portal/whatsapp/retirar',
    { config: ver },
    async (req): Promise<WhatsappPortal> => {
      const u = soCliente(req);
      return req.comoUsuario(async (tx) => {
        const mudou = await tx
          .update(usuarios)
          .set({ consentimentoWhatsappRetiradoEm: sql`now()` })
          .where(
            and(
              eq(usuarios.id, u.id),
              isNotNull(usuarios.consentimentoWhatsappEm),
              isNull(usuarios.consentimentoWhatsappRetiradoEm),
            ),
          )
          .returning({ id: usuarios.id });
        if (mudou.length === 0)
          throw new ErroHttp(409, 'Você não tem um aceite de WhatsApp ativo.');
        await registrarAuditoria(tx, {
          acao: 'consentimento_whatsapp_retirado',
          usuarioId: u.id,
          entidade: 'usuarios',
          entidadeId: u.id,
          clienteId: await primeiroCliente(tx, u.id),
          ip: req.ip,
        });
        return estadoWhatsapp(tx, u.id);
      });
    },
  );
}
