import {
  DEFINICAO_PERFIS,
  PERFIS,
  PERMISSOES,
  alterarPerfisSchema,
  alterarPermissoesSchema,
  contemTodas,
  criarAcessoDaPessoaSchema,
  criarConviteSchema,
  idParamSchema,
  idPessoaParamSchema,
  permissoesEfetivas,
  type CriarConviteInput,
  type Perfil,
  type Permissao,
  type PermissaoIndividual,
} from '@glpi/shared';
import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { naoEncontrado } from '../acesso.js';
import { registrarAuditoria } from '../auditoria.js';
import { revogarSessoesDoUsuario, type UsuarioAtual } from '../auth/sessoes.js';
import { exigir, usuarioObrigatorio } from '../autorizacao.js';
import type { Tx } from '../db/cliente.js';
import {
  clientes,
  convites,
  maquinaPessoas,
  maquinas,
  perfis,
  permissoes,
  usuarioCliente,
  usuarioPerfis,
  usuarioPermissoes,
  usuarios,
} from '../db/schema.js';
import { emailConvite } from '../email/modelos.js';
import { avisarContaDesativada } from '../email/avisar-acesso.js';
import { ErroHttp, MENSAGENS } from '../erros.js';
import { gerarHashSenha } from '../seguranca/senha.js';
import { gerarToken, hashToken } from '../seguranca/tokens.js';

const MSG_PERFIL_NAO_PERMITIDO = 'Você não pode conceder este perfil.';
const MSG_PERMISSAO_NAO_PERMITIDA = 'Você não pode conceder uma permissão que não tem.';
// Nobody changes their own access: prevents an admin from locking everyone out by mistake.
const MSG_PROPRIO_ACESSO = 'Você não pode alterar o próprio acesso. Peça a outro administrador.';

/**
 * Team users are visible to user managers; customer users only when linked to a customer
 * the current user can see (the EXISTS runs under RLS).
 */
async function buscarUsuarioVisivel(tx: Tx, id: string) {
  const [u] = await tx
    .select()
    .from(usuarios)
    .where(
      and(
        eq(usuarios.id, id),
        isNull(usuarios.maquinaId),
        sql`(${usuarios.tipo} = 'equipe' or exists (select 1 from ${usuarioCliente} uc where uc.usuario_id = ${usuarios.id}))`,
      ),
    );
  if (!u) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
  return u;
}

async function perfisDoUsuario(tx: Tx, usuarioId: string): Promise<Perfil[]> {
  const ps = await tx
    .select({ codigo: perfis.codigo })
    .from(usuarioPerfis)
    .innerJoin(perfis, eq(perfis.id, usuarioPerfis.perfilId))
    .where(eq(usuarioPerfis.usuarioId, usuarioId));
  return ps.map((p) => p.codigo as Perfil).sort();
}

async function individuaisDoUsuario(tx: Tx, usuarioId: string): Promise<PermissaoIndividual[]> {
  const ps = await tx
    .select({ codigo: permissoes.codigo, concedida: usuarioPermissoes.concedida })
    .from(usuarioPermissoes)
    .innerJoin(permissoes, eq(permissoes.id, usuarioPermissoes.permissaoId))
    .where(eq(usuarioPermissoes.usuarioId, usuarioId));
  return ps.map((p) => ({ permissao: p.codigo as Permissao, concedida: p.concedida }));
}

async function contarAdminsAtivos(tx: Tx): Promise<number> {
  const [r] = await tx
    .select({ n: sql<number>`count(distinct ${usuarios.id})::int` })
    .from(usuarios)
    .innerJoin(usuarioPerfis, eq(usuarioPerfis.usuarioId, usuarios.id))
    .innerJoin(perfis, eq(perfis.id, usuarioPerfis.perfilId))
    .where(and(eq(usuarios.ativo, true), eq(perfis.codigo, 'admin')));
  return r?.n ?? 0;
}

export function rotasUsuarios(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { config, mailer } = app.deps;

  async function criarConvite(
    req: FastifyRequest,
    atual: UsuarioAtual,
    dados: CriarConviteInput,
    unidadeIds: string[] = [],
  ) {
    const def = DEFINICAO_PERFIS[dados.perfil];
    if ((def.tipo === 'cliente') !== (dados.clienteId !== null)) {
      throw new ErroHttp(
        400,
        def.tipo === 'cliente'
          ? 'Escolha o cliente deste usuário.'
          : 'Usuários da equipe não são vinculados a um cliente.',
      );
    }
    // No privilege escalation: you can only hand out what you already have.
    if (!contemTodas(atual.permissoes, def.permissoes)) {
      throw new ErroHttp(403, MSG_PERFIL_NAO_PERMITIDO);
    }

    const token = gerarToken();
    const convite = await req.comoUsuario(async (tx) => {
      if (dados.clienteId) {
        // Application-level check; RLS on convites enforces the same rule.
        const [c] = await tx
          .select({ id: clientes.id })
          .from(clientes)
          .where(eq(clientes.id, dados.clienteId));
        if (!c) throw new ErroHttp(404, 'Cliente não encontrado.');
      }
      const [existente] = await tx
        .select({ id: usuarios.id })
        .from(usuarios)
        .where(eq(usuarios.email, dados.email));
      if (existente) throw new ErroHttp(409, 'Já existe um usuário com este e-mail.');

      const [perfil] = await tx.select().from(perfis).where(eq(perfis.codigo, dados.perfil));
      if (!perfil) throw new ErroHttp(400, MENSAGENS.camposInvalidos);
      // Pending invitations for the same e-mail are cancelled; only the newest is valid.
      await tx
        .update(convites)
        .set({ usadoEm: new Date() })
        .where(and(eq(convites.email, dados.email), isNull(convites.usadoEm)));
      const [c] = await tx
        .insert(convites)
        .values({
          email: dados.email,
          clienteId: dados.clienteId,
          perfilId: perfil.id,
          criadoPorId: atual.id,
          tokenHash: hashToken(token),
          expiraEm: new Date(Date.now() + config.CONVITE_HORAS * 3600_000),
          unidadeIds,
        })
        .returning();
      if (!c) throw new Error('invitation not created');
      await registrarAuditoria(tx, {
        acao: 'convite_criado',
        usuarioId: atual.id,
        entidade: 'convites',
        entidadeId: c.id,
        clienteId: c.clienteId,
        ip: req.ip,
        detalhes: { perfis_depois: [dados.perfil] },
      });
      return c;
    });

    const link = `${config.APP_URL}/convite#token=${token}`;
    const resposta = { id: convite.id, email: convite.email, expiraEm: convite.expiraEm };
    // Stopgap without a mail provider: nothing is e-mailed and the link goes back ONCE, to the person who invited (the token itself is
    // kept only as a hash, so it cannot be shown again: to get another link, invite again, which cancels this one).
    if (config.CONVITE_LINK_NA_TELA === 'true') return { ...resposta, link };
    await mailer.enviar(emailConvite(dados.email, link, config.CONVITE_HORAS));
    return resposta;
  }

  // Admin "create user": the account is created when the person accepts the invitation
  // and sets a password. The admin never chooses or sees a password.
  app.post(
    '/api/usuarios',
    { config: exigir('gerenciar_usuarios'), schema: { body: criarConviteSchema } },
    async (req, reply) =>
      reply.status(201).send(await criarConvite(req, usuarioObrigatorio(req), req.body)),
  );

  app.post(
    '/api/convites',
    { config: exigir('convidar_usuarios'), schema: { body: criarConviteSchema } },
    async (req, reply) =>
      reply.status(201).send(await criarConvite(req, usuarioObrigatorio(req), req.body)),
  );

  // "Criar acesso ao portal" on a name of a machine ("Quem usa este computador"): an invitation of a customer user of THE machine's customer,
  // already released to THE machine's unit, so the person sees this computer as soon as they accept. Same rules as any invitation (who may
  // invite, link on screen or e-mail, audit). The name stays unlinked: the team links it to the account once it exists.
  app.post(
    '/api/maquinas/:id/pessoas/:pessoaId/acesso',
    {
      config: exigir('convidar_usuarios'),
      schema: { params: idPessoaParamSchema, body: criarAcessoDaPessoaSchema },
    },
    async (req, reply) => {
      const alvo = await req.comoUsuario(async (tx) => {
        const [m] = await tx
          .select({ clienteId: maquinas.clienteId, unidadeId: maquinas.unidadeId })
          .from(maquinas)
          .where(eq(maquinas.id, req.params.id));
        if (!m) return null;
        const [p] = await tx
          .select({ usuarioId: maquinaPessoas.usuarioId })
          .from(maquinaPessoas)
          .where(
            and(
              eq(maquinaPessoas.id, req.params.pessoaId),
              eq(maquinaPessoas.maquinaId, req.params.id),
            ),
          );
        return p ? { ...m, ligada: p.usuarioId !== null } : null;
      });
      if (!alvo) return naoEncontrado(req, 'maquinas', req.params.id);
      if (alvo.ligada) {
        throw new ErroHttp(409, 'Esta pessoa já tem uma conta ligada. Não precisa de convite.');
      }
      const r = await criarConvite(
        req,
        usuarioObrigatorio(req),
        { email: req.body.email, perfil: 'cliente', clienteId: alvo.clienteId },
        [alvo.unidadeId],
      );
      return reply.status(201).send(r);
    },
  );

  app.get(
    '/api/convites',
    { config: exigir('convidar_usuarios', 'gerenciar_usuarios') },
    async (req) =>
      req.comoUsuario((tx) =>
        tx
          .select({
            id: convites.id,
            email: convites.email,
            perfil: perfis.codigo,
            cliente: clientes.razaoSocial,
            criadoEm: convites.criadoEm,
            expiraEm: convites.expiraEm,
          })
          .from(convites)
          .innerJoin(perfis, eq(perfis.id, convites.perfilId))
          .leftJoin(clientes, eq(clientes.id, convites.clienteId))
          .where(and(isNull(convites.usadoEm), gt(convites.expiraEm, sql`now()`)))
          .orderBy(desc(convites.criadoEm)),
      ),
  );

  // Profiles a user may hand out (used by the invitation form).
  app.get(
    '/api/perfis',
    { config: exigir('convidar_usuarios', 'gerenciar_usuarios') },
    async (req) => {
      const atual = usuarioObrigatorio(req);
      return PERFIS.map((codigo) => ({
        codigo,
        nome: DEFINICAO_PERFIS[codigo].nome,
        tipo: DEFINICAO_PERFIS[codigo].tipo,
        permissoes: DEFINICAO_PERFIS[codigo].permissoes,
        podeConceder: contemTodas(atual.permissoes, DEFINICAO_PERFIS[codigo].permissoes),
      }));
    },
  );

  app.get('/api/usuarios', { config: exigir('gerenciar_usuarios') }, async (req) =>
    req.comoUsuario(async (tx) => {
      const lista = await tx
        .select({
          id: usuarios.id,
          nome: usuarios.nome,
          email: usuarios.email,
          tipo: usuarios.tipo,
          ativo: usuarios.ativo,
          mfaAtivo: usuarios.mfaAtivo,
          ultimoLoginEm: usuarios.ultimoLoginEm,
        })
        .from(usuarios)
        .where(
          and(
            isNull(usuarios.maquinaId),
            sql`(${usuarios.tipo} = 'equipe' or exists (select 1 from ${usuarioCliente} uc where uc.usuario_id = ${usuarios.id}))`,
          ),
        )
        .orderBy(usuarios.nome);
      if (lista.length === 0) return [];
      const ids = lista.map((u) => u.id);
      const ps = await tx
        .select({ usuarioId: usuarioPerfis.usuarioId, codigo: perfis.codigo })
        .from(usuarioPerfis)
        .innerJoin(perfis, eq(perfis.id, usuarioPerfis.perfilId))
        .where(inArray(usuarioPerfis.usuarioId, ids));
      const cs = await tx
        .select({ usuarioId: usuarioCliente.usuarioId, nome: clientes.razaoSocial })
        .from(usuarioCliente)
        .innerJoin(clientes, eq(clientes.id, usuarioCliente.clienteId))
        .where(inArray(usuarioCliente.usuarioId, ids));
      return lista.map((u) => ({
        ...u,
        perfis: ps.filter((p) => p.usuarioId === u.id).map((p) => p.codigo),
        clientes: cs.filter((c) => c.usuarioId === u.id).map((c) => c.nome),
      }));
    }),
  );

  app.get(
    '/api/usuarios/:id',
    { config: exigir('gerenciar_usuarios'), schema: { params: idParamSchema } },
    async (req) =>
      req.comoUsuario(async (tx) => {
        const u = await buscarUsuarioVisivel(tx, req.params.id);
        const ps = await perfisDoUsuario(tx, u.id);
        const individuais = await individuaisDoUsuario(tx, u.id);
        return {
          id: u.id,
          nome: u.nome,
          email: u.email,
          tipo: u.tipo,
          ativo: u.ativo,
          mfaAtivo: u.mfaAtivo,
          ultimoLoginEm: u.ultimoLoginEm,
          perfis: ps,
          individuais,
          efetivas: permissoesEfetivas(ps, individuais),
        };
      }),
  );

  async function alterarAtivo(req: FastifyRequest, id: string, ativo: boolean): Promise<void> {
    const atual = usuarioObrigatorio(req);
    if (id === atual.id)
      throw new ErroHttp(400, 'Você não pode desativar ou reativar o próprio acesso.');
    let avisar: string | null = null;
    await req.comoUsuario(async (tx) => {
      const u = await buscarUsuarioVisivel(tx, id);
      // Only when the account really goes from active to inactive.
      if (!ativo && u.ativo) avisar = u.email;
      if (
        !ativo &&
        (await perfisDoUsuario(tx, u.id)).includes('admin') &&
        (await contarAdminsAtivos(tx)) <= 1
      ) {
        throw new ErroHttp(
          400,
          'Este é o único admin ativo. Crie outro admin antes de desativá-lo.',
        );
      }
      await tx.update(usuarios).set({ ativo }).where(eq(usuarios.id, u.id));
      // Deactivation revokes every session in the same transaction (criterion 3).
      if (!ativo) await revogarSessoesDoUsuario(tx, u.id);
      await registrarAuditoria(tx, {
        acao: ativo ? 'usuario_reativado' : 'usuario_desativado',
        usuarioId: atual.id,
        entidade: 'usuarios',
        entidadeId: u.id,
        ip: req.ip,
      });
    });
    if (avisar) await avisarContaDesativada(req, avisar);
  }

  app.post(
    '/api/usuarios/:id/desativar',
    { config: exigir('gerenciar_usuarios'), schema: { params: idParamSchema } },
    async (req, reply) => {
      await alterarAtivo(req, req.params.id, false);
      return reply.status(204).send();
    },
  );

  app.post(
    '/api/usuarios/:id/reativar',
    { config: exigir('gerenciar_usuarios'), schema: { params: idParamSchema } },
    async (req, reply) => {
      await alterarAtivo(req, req.params.id, true);
      return reply.status(204).send();
    },
  );

  app.put(
    '/api/usuarios/:id/perfis',
    {
      config: exigir('gerenciar_usuarios'),
      schema: { params: idParamSchema, body: alterarPerfisSchema },
    },
    async (req, reply) => {
      const atual = usuarioObrigatorio(req);
      if (req.params.id === atual.id) throw new ErroHttp(400, MSG_PROPRIO_ACESSO);
      const novos = [...new Set(req.body.perfis)].sort();
      await req.comoUsuario(async (tx) => {
        const u = await buscarUsuarioVisivel(tx, req.params.id);
        if (novos.some((p) => DEFINICAO_PERFIS[p].tipo !== u.tipo)) {
          throw new ErroHttp(
            400,
            u.tipo === 'cliente'
              ? 'Usuários de cliente só podem ter o perfil Cliente.'
              : 'Usuários da equipe não podem ter o perfil Cliente.',
          );
        }
        if (novos.some((p) => !contemTodas(atual.permissoes, DEFINICAO_PERFIS[p].permissoes))) {
          throw new ErroHttp(403, MSG_PERFIL_NAO_PERMITIDO);
        }
        const antes = await perfisDoUsuario(tx, u.id);
        if (
          antes.includes('admin') &&
          !novos.includes('admin') &&
          u.ativo &&
          (await contarAdminsAtivos(tx)) <= 1
        ) {
          throw new ErroHttp(
            400,
            'Este é o único admin ativo. Crie outro admin antes de remover o perfil.',
          );
        }
        const linhas = await tx.select().from(perfis).where(inArray(perfis.codigo, novos));
        await tx.delete(usuarioPerfis).where(eq(usuarioPerfis.usuarioId, u.id));
        await tx
          .insert(usuarioPerfis)
          .values(linhas.map((p) => ({ usuarioId: u.id, perfilId: p.id })));
        await registrarAuditoria(tx, {
          acao: 'perfis_alterados',
          usuarioId: atual.id,
          entidade: 'usuarios',
          entidadeId: u.id,
          ip: req.ip,
          detalhes: { perfis_antes: antes, perfis_depois: novos },
        });
      });
      return reply.status(204).send();
    },
  );

  app.put(
    '/api/usuarios/:id/permissoes',
    {
      config: exigir('gerenciar_usuarios'),
      schema: { params: idParamSchema, body: alterarPermissoesSchema },
    },
    async (req, reply) => {
      const atual = usuarioObrigatorio(req);
      if (req.params.id === atual.id) throw new ErroHttp(400, MSG_PROPRIO_ACESSO);
      // One entry per permission; the last one wins if repeated.
      const porCodigo = new Map(req.body.individuais.map((i) => [i.permissao, i.concedida]));
      const individuais = PERMISSOES.filter((p) => porCodigo.has(p)).map((p) => ({
        permissao: p,
        concedida: porCodigo.get(p) === true,
      }));
      const concedidas = individuais.filter((i) => i.concedida).map((i) => i.permissao);
      if (!contemTodas(atual.permissoes, concedidas)) {
        throw new ErroHttp(403, MSG_PERMISSAO_NAO_PERMITIDA);
      }
      await req.comoUsuario(async (tx) => {
        const u = await buscarUsuarioVisivel(tx, req.params.id);
        const ps = await perfisDoUsuario(tx, u.id);
        const antes = permissoesEfetivas(ps, await individuaisDoUsuario(tx, u.id));
        const linhas = await tx.select().from(permissoes);
        const idDe = new Map(linhas.map((l) => [l.codigo, l.id]));
        await tx.delete(usuarioPermissoes).where(eq(usuarioPermissoes.usuarioId, u.id));
        if (individuais.length > 0) {
          await tx.insert(usuarioPermissoes).values(
            individuais.map((i) => {
              const permissaoId = idDe.get(i.permissao);
              if (!permissaoId) throw new Error(`unknown permission ${i.permissao}`);
              return { usuarioId: u.id, permissaoId, concedida: i.concedida };
            }),
          );
        }
        // Only permission codes before and after (approved rule for auditoria.detalhes).
        await registrarAuditoria(tx, {
          acao: 'permissoes_alteradas',
          usuarioId: atual.id,
          entidade: 'usuarios',
          entidadeId: u.id,
          ip: req.ip,
          detalhes: {
            permissoes_antes: antes,
            permissoes_depois: permissoesEfetivas(ps, individuais),
          },
        });
      });
      return reply.status(204).send();
    },
  );

  // Resets access: ends all sessions, clears MFA, replaces the password with an unusable
  // random one (so the old password cannot be used to enrol a new authenticator) and
  // e-mails a password link.
  app.post(
    '/api/usuarios/:id/redefinir-acesso',
    { config: exigir('gerenciar_usuarios'), schema: { params: idParamSchema } },
    async (req, reply) => {
      const atual = usuarioObrigatorio(req);
      if (req.params.id === atual.id) throw new ErroHttp(400, MSG_PROPRIO_ACESSO);
      const senhaInutilizavel = await gerarHashSenha(gerarToken());
      const u = await req.comoUsuario(async (tx) => {
        const alvo = await buscarUsuarioVisivel(tx, req.params.id);
        if (!alvo.ativo) throw new ErroHttp(400, 'Reative o usuário antes de redefinir o acesso.');
        await tx
          .update(usuarios)
          .set({ mfaAtivo: false, mfaSegredo: null, senhaHash: senhaInutilizavel })
          .where(eq(usuarios.id, alvo.id));
        await revogarSessoesDoUsuario(tx, alvo.id);
        await registrarAuditoria(tx, {
          acao: 'acesso_redefinido',
          usuarioId: atual.id,
          entidade: 'usuarios',
          entidadeId: alvo.id,
          ip: req.ip,
        });
        return alvo;
      });
      await app.enviarLinkRedefinicao(u.id, u.email);
      return reply.status(204).send();
    },
  );
}
