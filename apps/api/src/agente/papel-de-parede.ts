// The wallpaper (David, 2026-11-06; docs/superpowers/specs/2026-11-06-papel-de-parede-design.md). Two routes:
//  - the team sends a picture for a customer: checked by its content (JPG or PNG only), decoded and encoded again (the metadata, GPS
//    included, is dropped), shrunk to 3840x2160 at most, scanned, and kept per customer through a database function;
//  - the agent of a machine downloads the picture of an action that was handed to it and is still open (never by a loose id).
// The request of the action itself (one machine or a batch) is in acoes.ts, through the same database function as every other action.
import {
  PAPEL_LIMITE_ENVIO_BYTES,
  PAPEL_LIMITE_GUARDADO_BYTES,
  PAPEL_MAX_ALTURA,
  PAPEL_MAX_LARGURA,
  idParamSchema,
  type PapelDeParede,
  type TipoDeImagemDoPapel,
} from '@glpi/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { naoEncontrado } from '../acesso.js';
import { detectarTipo } from '../anexos/tipo.js';
import { agente, exigir } from '../autorizacao.js';
import { ErroHttp, MENSAGENS } from '../erros.js';

/** The same ceiling as the attachments: a picture can decode into a huge bitmap. */
const MAX_PIXELS = 50_000_000;

export type MotivoRecusaDoPapel = 'vazio' | 'tipo' | 'imagem' | 'grande_depois';

const MENSAGEM_RECUSA: Record<MotivoRecusaDoPapel, string> = {
  vazio: 'O arquivo está vazio.',
  tipo: 'Envie uma imagem JPG ou PNG.',
  imagem: 'Não foi possível abrir a imagem. Tente salvar de novo e reenviar.',
  grande_depois: 'A imagem ficou grande demais mesmo depois de reduzida. Use uma imagem menor.',
};

export type PapelPreparado =
  | { ok: true; conteudo: Buffer; tipo: TipoDeImagemDoPapel }
  | { ok: false; motivo: MotivoRecusaDoPapel };

/** Checks the type by the content, decodes and encodes again without any metadata, and shrinks it (never enlarges). */
export async function prepararPapel(entrada: Buffer): Promise<PapelPreparado> {
  if (entrada.length === 0) return { ok: false, motivo: 'vazio' };
  const tipo = detectarTipo(entrada);
  if (tipo !== 'image/jpeg' && tipo !== 'image/png') return { ok: false, motivo: 'tipo' };
  let conteudo: Buffer;
  try {
    const img = sharp(entrada, { failOn: 'error', limitInputPixels: MAX_PIXELS, animated: false })
      .autoOrient()
      .resize({
        width: PAPEL_MAX_LARGURA,
        height: PAPEL_MAX_ALTURA,
        fit: 'inside',
        withoutEnlargement: true,
      });
    conteudo = await (tipo === 'image/jpeg'
      ? img.jpeg({ quality: 90, mozjpeg: true }).toBuffer()
      : img.png({ compressionLevel: 9 }).toBuffer());
  } catch {
    return { ok: false, motivo: 'imagem' };
  }
  if (conteudo.length > PAPEL_LIMITE_GUARDADO_BYTES) return { ok: false, motivo: 'grande_depois' };
  return { ok: true, conteudo, tipo };
}

export function rotasPapelDeParede(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const executar = exigir('executar_acoes_remotas');

  // ---------- The team ----------
  app.post(
    '/api/clientes/:id/papeis-de-parede',
    { config: executar, schema: { params: idParamSchema } },
    async (req, reply): Promise<PapelDeParede> => {
      // Its own switch, not the attachments one (David, 2026-11-07): works without storage and without a scanner.
      if (app.deps.config.PAPEL_DE_PAREDE_ENVIO_ATIVO !== 'true') {
        throw new ErroHttp(503, 'O envio de arquivos está indisponível no momento.');
      }
      const scanner = app.deps.anexos?.scanner;
      // Visibility first: no CPU is spent for a customer the person does not see.
      const visivel = await req.comoUsuario(async (tx) => {
        const r = await tx.execute<{ id: string }>(
          sql`select id from clientes where id = ${req.params.id}::uuid`,
        );
        return r.rows.length > 0;
      });
      if (!visivel) return naoEncontrado(req, 'clientes', req.params.id);

      const parte = await req.file();
      if (!parte) throw new ErroHttp(400, 'Escolha uma imagem para enviar.');
      let bruto: Buffer;
      try {
        bruto = await parte.toBuffer();
      } catch (e) {
        if ((e as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') {
          throw new ErroHttp(413, 'A imagem passa de 10 MB.');
        }
        throw e;
      }
      if (bruto.length > PAPEL_LIMITE_ENVIO_BYTES)
        throw new ErroHttp(413, 'A imagem passa de 10 MB.');

      // The scanner sees what was sent (before the picture is decoded) when there is one; the picture is then rebuilt from its pixels.
      if (scanner) {
        const r = await scanner.verificar(bruto);
        if (!r.limpo) {
          throw new ErroHttp(422, 'Este arquivo foi recusado por segurança e não pode ser usado.');
        }
      }
      const preparado = await prepararPapel(bruto);
      if (!preparado.ok) {
        throw new ErroHttp(
          preparado.motivo === 'grande_depois' ? 422 : 400,
          MENSAGEM_RECUSA[preparado.motivo],
        );
      }
      const sha256 = createHash('sha256').update(preparado.conteudo).digest('hex');
      const criada = await req.comoUsuario(async (tx) => {
        const id = await tx.execute<{ r: string }>(
          sql`select papel_de_parede_guardar(${req.params.id}::uuid, ${sha256}, ${preparado.tipo}, ${preparado.conteudo}) as r`,
        );
        const novoId = id.rows[0]?.r;
        if (!novoId) throw new Error('papel_de_parede_guardar devolveu nada');
        const novo = await tx.execute<{
          id: string;
          cliente_id: string;
          sha256: string;
          tipo: TipoDeImagemDoPapel;
          tamanho: number;
          criado_em: Date;
        }>(
          sql`select id, cliente_id, sha256, tipo, tamanho, criado_em from papeis_de_parede where id = ${novoId}::uuid`,
        );
        const linha = novo.rows[0];
        if (!linha) throw new Error('papel de parede guardado não encontrado');
        return linha;
      });
      void reply.status(201);
      return {
        id: criada.id,
        clienteId: criada.cliente_id,
        sha256: criada.sha256,
        tipo: criada.tipo,
        tamanho: criada.tamanho,
        criadoEm: new Date(criada.criado_em).toISOString(),
      };
    },
  );

  // ---------- The agent ----------
  // Only the picture of an action of ITS machine that was handed to it and is still open. Anything else is "not found".
  app.get(
    '/api/agente/acoes/:id/imagem',
    { config: agente, exposeHeadRoute: false, schema: { params: idParamSchema } },
    async (req, reply) => {
      if (!req.credencialAgente) throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
      const { tokenHash, impressao } = req.credencialAgente;
      const r = await req.comoUsuario(async (tx) => {
        const x = await tx.execute<{
          estado: string;
          conteudo: Buffer | null;
          tipo: string | null;
        }>(
          sql`select * from agente_acao_imagem(${tokenHash}, ${impressao}, ${req.params.id}::uuid)`,
        );
        return x.rows[0];
      });
      // The transaction ended before the 401 is raised, so a clone revocation made by the function is kept.
      if (!r || r.estado === 'nao_autorizado')
        throw new ErroHttp(401, MENSAGENS.agenteNaoAutorizado);
      if (r.estado !== 'ok' || !r.conteudo || !r.tipo)
        throw new ErroHttp(404, 'Imagem não encontrada.');
      return reply
        .header('content-type', r.tipo)
        .header('content-length', String(r.conteudo.length))
        .header('cache-control', 'no-store')
        .send(r.conteudo);
    },
  );
}
