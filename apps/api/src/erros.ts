import type { ErroApi } from '@glpi/shared';
import type { FastifyError, FastifyInstance } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';

/** Error with a status code and a pt-BR message that is safe to show to the user. */
export class ErroHttp extends Error {
  constructor(
    readonly status: number,
    readonly mensagem: string,
  ) {
    super(mensagem);
  }
}

export const MENSAGENS = {
  naoAutenticado: 'Sua sessão terminou. Entre de novo para continuar.',
  semPermissao: 'Você não tem permissão para fazer isso.',
  naoEncontrado: 'Não encontramos o que você procurou.',
  interno: 'Algo deu errado do nosso lado. Tente de novo em instantes.',
  camposInvalidos: 'Confira os campos destacados.',
  origemInvalida: 'Não foi possível confirmar a origem do pedido. Recarregue a página.',
} as const;

export function registrarTratamentoDeErros(app: FastifyInstance): void {
  app.setErrorHandler((erro: FastifyError, req, reply) => {
    if (erro instanceof ErroHttp) {
      return reply.status(erro.status).send({ mensagem: erro.mensagem } satisfies ErroApi);
    }
    if (hasZodFastifySchemaValidationErrors(erro)) {
      const campos: Record<string, string> = {};
      for (const v of erro.validation) {
        const campo = v.instancePath.replace(/^\//, '').split('/')[0] || 'geral';
        campos[campo] ??= v.message ?? MENSAGENS.camposInvalidos;
      }
      return reply
        .status(400)
        .send({ mensagem: MENSAGENS.camposInvalidos, campos } satisfies ErroApi);
    }
    if (erro.statusCode && erro.statusCode >= 400 && erro.statusCode < 500) {
      return reply
        .status(erro.statusCode)
        .send({ mensagem: MENSAGENS.camposInvalidos } satisfies ErroApi);
    }
    // Request body is never logged (it may contain passwords).
    req.log.error({ err: erro }, 'unhandled error');
    return reply.status(500).send({ mensagem: MENSAGENS.interno } satisfies ErroApi);
  });

  app.setNotFoundHandler((_req, reply) =>
    reply.status(404).send({ mensagem: MENSAGENS.naoEncontrado } satisfies ErroApi),
  );
}
