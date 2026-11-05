// Publishing a signed agent release from the administrator's screen (David, 2026-11-05; migration 0046). The release is signed on the
// David's computer (`pnpm agente:assinar`); here the server checks the Ed25519 signature against AGENTE_CHAVES_PUBLICAS, the size and
// the SHA-256, and only then stores it through a database function that repeats the permission and the hash. The private key never
// comes near the system, and every agent checks the signature again with the keys inside its own program. Publishing does NOT make the
// version the stable one: that stays a separate choice of the administrator, with a reason, in the audit.
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { exigir } from '../autorizacao.js';
import { ErroHttp } from '../erros.js';
import { verificarPublicacao, type ErroDeVerificacao } from './assinatura.js';

/** The largest program accepted: the same ceiling as the table (64 MiB). */
const TAMANHO_MAXIMO = 64 * 1024 * 1024;

const publicarVersaoSchema = z
  .object({
    manifesto: z.string().min(1).max(4096),
    assinatura: z.string().min(1).max(200),
    arquivoBase64: z
      .string()
      .min(4)
      .max(Math.ceil(TAMANHO_MAXIMO / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'O arquivo não veio no formato esperado.')
      .refine((s) => s.length % 4 === 0, 'O arquivo não veio no formato esperado.'),
  })
  .strict();

const MENSAGEM: Record<ErroDeVerificacao, string> = {
  manifesto_invalido:
    'O manifesto não é o que a ferramenta de assinar gerou (foi alterado ou é de outro arquivo).',
  assinatura_invalida:
    'A assinatura não confere com as chaves do sistema. Assine com a chave principal ou a de reserva.',
  tamanho_diferente:
    'O arquivo não tem o tamanho que o manifesto diz. Envie o mesmo agente.exe que foi assinado.',
  hash_diferente:
    'O arquivo não é o mesmo que foi assinado. Envie o mesmo agente.exe que foi assinado.',
};

function mensagemDoBanco(e: unknown): string {
  const causa = (e as { cause?: { message?: string } }).cause?.message ?? '';
  return `${(e as Error).message ?? ''} ${causa}`;
}

export function rotasPublicarVersaoAgente(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  app.post(
    '/api/agente/versoes',
    {
      config: exigir('gerenciar_configuracoes'),
      // The program travels as base64 inside JSON: a third bigger than the file, plus the small texts.
      bodyLimit: Math.ceil(TAMANHO_MAXIMO / 3) * 4 + 16 * 1024,
      schema: { body: publicarVersaoSchema },
    },
    async (req, reply): Promise<{ id: string; versao: string }> => {
      const publicas = (app.deps.config.AGENTE_CHAVES_PUBLICAS ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (publicas.length === 0) {
        throw new ErroHttp(
          503,
          'As chaves públicas do agente ainda não estão configuradas neste servidor (AGENTE_CHAVES_PUBLICAS).',
        );
      }
      const conteudo = Buffer.from(req.body.arquivoBase64, 'base64');
      const r = verificarPublicacao(
        { manifesto: req.body.manifesto, assinatura: req.body.assinatura.trim() },
        conteudo,
        publicas,
      );
      if (!r.ok) throw new ErroHttp(400, MENSAGEM[r.motivo]);
      const m = r.manifesto;
      try {
        const id = await req.comoUsuario(async (tx) => {
          const linhas = await tx.execute<{ id: string }>(
            sql`select agente_versao_publicar(${m.plataforma}, ${m.versao}, ${req.body.manifesto}, ${req.body.assinatura.trim()},
              ${m.tamanho}::integer, ${m.sha256}, ${m.emitidoEm}::timestamptz, ${conteudo}::bytea) as id`,
          );
          return linhas.rows[0]?.id;
        });
        if (!id) throw new Error('a versão não foi gravada');
        void reply.status(201);
        return { id, versao: m.versao };
      } catch (e) {
        if (e instanceof ErroHttp) throw e;
        const msg = mensagemDoBanco(e);
        if (msg.includes('versao_ja_publicada')) {
          throw new ErroHttp(
            409,
            `A versão ${m.versao} já foi publicada. Suba o número da versão e assine de novo.`,
          );
        }
        if (msg.includes('sem_permissao'))
          throw new ErroHttp(403, 'Só o administrador publica versões do agente.');
        if (msg.includes('arquivo_invalido')) throw new ErroHttp(400, MENSAGEM.hash_diferente);
        throw e;
      }
    },
  );
}
