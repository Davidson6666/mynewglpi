// Attachment routes (docs/etapa-4.md, step 5): upload, list, temporary download link and
// download. Rules that hold for every route here:
//  - visibility is the ticket's: customer, unit and ticket are enforced by RLS in the
//    database on each request (a link never grants access by itself);
//  - a denied or unknown attachment always answers the same 404, so it never reveals whether
//    an attachment of another customer exists (existing ones are audited as acesso_negado);
//  - nobody downloads a file that is not `aprovado` (pending and blocked ones included);
//  - upload is off (503) unless ANEXOS_ENVIO_ATIVO=true, which config.ts only allows with a
//    scanner.
import { idParamSchema, LIMITES_ANEXO } from '@glpi/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { naoEncontrado } from '../acesso.js';
import { registrarAuditoria } from '../auditoria.js';
import { autenticadoCliente, exigirCliente, usuarioObrigatorio } from '../autorizacao.js';
import { chamadoAnexos, chamados } from '../db/schema.js';
import { ErroHttp, MENSAGENS } from '../erros.js';
import { gerarLink, lerLink } from './link.js';
import { MENSAGEM_RECUSA, prepararAnexo } from './preparar.js';

const MSG_INDISPONIVEL =
  'O envio de arquivos ainda não está disponível. Descreva o problema no chamado ou fale com a loja.';

/** RFC 5987 encoding for the download file name (display name only, never storage). */
function nomeParaCabecalho(nome: string): string {
  const ascii = nome.replace(/[^A-Za-z0-9._ -]/g, '_');
  const utf8 = encodeURIComponent(nome).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

export function rotasAnexos(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const ver = exigirCliente('ver_chamados');

  // ---------- Upload (one file per request; the client sends them one by one) ----------
  app.post(
    '/api/chamados/:id/anexos',
    { config: ver, schema: { params: idParamSchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      const anexos = app.deps.anexos;
      if (!anexos?.envioAtivo) throw new ErroHttp(503, MSG_INDISPONIVEL);
      if (u.tipo === 'equipe' && !u.permissoes.includes('atender_chamados')) {
        throw new ErroHttp(403, MENSAGENS.semPermissao);
      }

      // Visibility first: no CPU is spent on a ticket the user cannot see.
      const chamado = await req.comoUsuario(async (tx) => {
        const [c] = await tx
          .select({ id: chamados.id, clienteId: chamados.clienteId, status: chamados.status })
          .from(chamados)
          .where(eq(chamados.id, req.params.id));
        return c ?? null;
      });
      if (!chamado) return naoEncontrado(req, 'chamados', req.params.id);
      if (chamado.status === 'fechado') {
        throw new ErroHttp(409, 'Este chamado está encerrado. Abra um novo chamado.');
      }

      const parte = await req.file();
      if (!parte) throw new ErroHttp(400, 'Escolha um arquivo para enviar.');
      let bruto: Buffer;
      try {
        bruto = await parte.toBuffer();
      } catch (e) {
        if ((e as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') {
          throw new ErroHttp(413, MENSAGEM_RECUSA.anexo_grande_demais);
        }
        throw e;
      }

      const preparado = await prepararAnexo(bruto, parte.filename);
      if (!preparado.ok) {
        // The reason code is recorded; the file content never is.
        await req.comoUsuario((tx) =>
          registrarAuditoria(tx, {
            acao: 'anexo_recusado',
            usuarioId: u.id,
            entidade: 'chamados',
            entidadeId: chamado.id,
            clienteId: chamado.clienteId,
            ip: req.ip,
            detalhes: { motivo: preparado.motivo, chamado_id: chamado.id },
          }),
        );
        throw new ErroHttp(
          preparado.motivo === 'anexo_grande_demais' ? 413 : 400,
          MENSAGEM_RECUSA[preparado.motivo],
        );
      }

      // Row first (the database enforces the 5 files / 25 MB limits and RLS), then the
      // object, then commit: if storage fails, the row is rolled back with it.
      const criado = await req.comoUsuario(async (tx) => {
        const [a] = await tx
          .insert(chamadoAnexos)
          .values({
            chamadoId: chamado.id,
            clienteId: chamado.clienteId,
            enviadoPorId: u.id,
            nomeOriginal: preparado.nome,
            tipoMime: preparado.tipo,
            tamanho: preparado.conteudo.length,
            metadadosRemovidosEm: new Date(),
          })
          .returning();
        if (!a) throw new Error('attachment not created');
        await anexos.armazenamento.gravar(a.arquivoStorageKey, preparado.conteudo, a.tipoMime);
        await registrarAuditoria(tx, {
          acao: 'anexo_enviado',
          usuarioId: u.id,
          entidade: 'chamado_anexos',
          entidadeId: a.id,
          clienteId: chamado.clienteId,
          ip: req.ip,
          detalhes: { chamado_id: chamado.id },
        });
        return a;
      });
      return reply.status(201).send({
        id: criado.id,
        nome: criado.nomeOriginal,
        tipo: criado.tipoMime,
        tamanho: criado.tamanho,
        situacao: 'verificando',
      });
    },
  );

  // ---------- List ----------
  // Customers see "verificando" / "disponivel" / "indisponivel", never the block reason.
  // The team sees the real status and the reason.
  app.get(
    '/api/chamados/:id/anexos',
    { config: ver, schema: { params: idParamSchema } },
    async (req) => {
      const u = usuarioObrigatorio(req);
      const r = await req.comoUsuario(async (tx) => {
        const [c] = await tx
          .select({ id: chamados.id })
          .from(chamados)
          .where(eq(chamados.id, req.params.id));
        if (!c) return null;
        return tx
          .select()
          .from(chamadoAnexos)
          .where(eq(chamadoAnexos.chamadoId, c.id))
          .orderBy(asc(chamadoAnexos.criadoEm));
      });
      if (!r) return naoEncontrado(req, 'chamados', req.params.id);
      const equipe = u.tipo === 'equipe';
      return {
        limites: {
          arquivos: LIMITES_ANEXO.arquivosPorChamado,
          bytesPorArquivo: LIMITES_ANEXO.bytesPorArquivo,
          bytesTotal: LIMITES_ANEXO.bytesPorChamado,
        },
        envioAtivo: app.deps.anexos?.envioAtivo === true,
        anexos: r.map((a) => ({
          id: a.id,
          nome: a.nomeOriginal,
          tipo: a.tipoMime,
          tamanho: a.tamanho,
          criadoEm: a.criadoEm,
          situacao:
            a.statusVerificacao === 'aprovado'
              ? 'disponivel'
              : a.statusVerificacao === 'pendente'
                ? 'verificando'
                : 'indisponivel',
          ...(equipe
            ? { statusVerificacao: a.statusVerificacao, motivoBloqueio: a.motivoBloqueio }
            : {}),
        })),
      };
    },
  );

  // ---------- Temporary link (5 minutes, bound to this user and this login session) ----------
  app.post(
    '/api/anexos/:id/link',
    { config: ver, schema: { params: idParamSchema } },
    async (req) => {
      const u = usuarioObrigatorio(req);
      const anexos = app.deps.anexos;
      const a = await req.comoUsuario(async (tx) => {
        const [x] = await tx
          .select({ id: chamadoAnexos.id, status: chamadoAnexos.statusVerificacao })
          .from(chamadoAnexos)
          .where(eq(chamadoAnexos.id, req.params.id));
        return x ?? null;
      });
      if (!a) return naoEncontrado(req, 'chamado_anexos', req.params.id);
      // Pending or blocked: nobody downloads, not even who sent it. Same 404.
      if (!anexos || a.status !== 'aprovado') throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      const { token, expiraEm } = gerarLink(
        { anexoId: a.id, usuarioId: u.id, sessaoId: u.sessaoId },
        anexos.linkSecret,
      );
      return { url: `/api/anexos/baixar/${token}`, expiraEm: expiraEm.toISOString() };
    },
  );

  // ---------- Download ----------
  // The link is only a claim. Each request re-checks the session (must be the same user and
  // the same login session that asked for the link) and the database re-checks customer,
  // unit and ticket (RLS) and that the file is approved.
  app.get(
    '/api/anexos/baixar/:token',
    {
      config: autenticadoCliente,
      schema: { params: z.object({ token: z.string().min(10).max(600) }) },
    },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      const anexos = app.deps.anexos;
      const link = anexos ? lerLink(req.params.token, anexos.linkSecret) : null;
      if (!anexos || !link) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      if (link.usuarioId !== u.id || link.sessaoId !== u.sessaoId) {
        // A copied link used by someone else: audited, same 404.
        return naoEncontrado(req, 'chamado_anexos', link.anexoId);
      }

      const r = await req.comoUsuario(async (tx) => {
        const [a] = await tx
          .select()
          .from(chamadoAnexos)
          .where(and(eq(chamadoAnexos.id, link.anexoId)));
        if (!a) return { tipo: 'negado' as const };
        if (a.statusVerificacao !== 'aprovado') return { tipo: 'indisponivel' as const };
        let conteudo: Buffer;
        try {
          conteudo = await anexos.armazenamento.ler(a.arquivoStorageKey);
        } catch {
          return { tipo: 'armazenamento' as const };
        }
        await registrarAuditoria(tx, {
          acao: 'anexo_baixado',
          usuarioId: u.id,
          entidade: 'chamado_anexos',
          entidadeId: a.id,
          clienteId: a.clienteId,
          ip: req.ip,
          detalhes: { chamado_id: a.chamadoId },
        });
        return { tipo: 'ok' as const, a, conteudo };
      });
      if (r.tipo === 'negado') return naoEncontrado(req, 'chamado_anexos', link.anexoId);
      if (r.tipo === 'indisponivel') throw new ErroHttp(404, MENSAGENS.naoEncontrado);
      if (r.tipo === 'armazenamento') {
        req.log.error({ codigo: 'armazenamento_leitura' }, 'attachment read failed');
        throw new ErroHttp(
          503,
          'Não foi possível abrir o arquivo agora. Tente de novo em instantes.',
        );
      }
      return reply
        .header('content-type', r.a.tipoMime)
        .header('content-disposition', nomeParaCabecalho(r.a.nomeOriginal))
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', 'no-store, private')
        .header('content-security-policy', "default-src 'none'; sandbox")
        .send(r.conteudo);
    },
  );
}
