import type { ErroApi } from '@glpi/shared';
import type { FastifyError, FastifyInstance } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';

/** Error with a status code and a pt-BR message that is safe to show to the user. */
export class ErroHttp extends Error {
  constructor(
    readonly status: number,
    readonly mensagem: string,
    /** Extra response fields (e.g. the machines blocking a deactivation). */
    readonly dados: Record<string, unknown> = {},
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
  // One answer for an unknown, revoked, cloned or deactivated agent: nothing to learn from it.
  agenteNaoAutorizado: 'Agente não autorizado.',
} as const;

interface ErroPg {
  code?: string;
  constraint?: string;
  table?: string;
  message?: string;
}

/** PostgreSQL error wrapped by Drizzle (or thrown directly by pg). */
export function erroPg(e: unknown): ErroPg | null {
  const c = (e as { cause?: ErroPg }).cause ?? (e as ErroPg);
  return typeof c?.code === 'string' ? c : null;
}

// Database constraint/trigger -> user message. Field names are API body keys.
const POR_RESTRICAO: Record<string, { status: number; mensagem: string; campo?: string }> = {
  clientes_codigo_cliente_unique: {
    status: 409,
    mensagem: 'Já existe um cliente com este código.',
    campo: 'codigoCliente',
  },
  clientes_cnpj_unique: {
    status: 409,
    mensagem: 'Já existe um cliente com este CNPJ.',
    campo: 'cnpj',
  },
  maquinas_patrimonio_cliente_unico: {
    status: 409,
    mensagem: 'Já existe uma máquina com este patrimônio neste cliente.',
    campo: 'patrimonio',
  },
  maquinas_serial_cliente_unico: {
    status: 409,
    mensagem: 'Já existe uma máquina com este serial neste cliente.',
    campo: 'serial',
  },
  maquinas_unidade_fk: {
    status: 400,
    mensagem: 'A unidade escolhida não pertence a este cliente.',
    campo: 'unidadeId',
  },
  maquinas_setor_fk: {
    status: 400,
    mensagem: 'O setor escolhido não pertence a esta unidade.',
    campo: 'setorId',
  },
  tags_nome_cliente_unico: { status: 409, mensagem: 'Já existe uma tag com este nome.' },
  chamados_unidade_fk: {
    status: 400,
    mensagem: 'A unidade escolhida não pertence a este cliente.',
    campo: 'unidadeId',
  },
  chamados_setor_fk: {
    status: 400,
    mensagem: 'O setor escolhido não pertence a esta unidade.',
    campo: 'setorId',
  },
  chamados_maquina_fk: {
    status: 400,
    mensagem: 'A máquina escolhida não pertence a este cliente.',
    campo: 'maquinaId',
  },
  chamados_setor_exige_unidade: {
    status: 400,
    mensagem: 'Para escolher o setor, escolha também a unidade.',
    campo: 'unidadeId',
  },
  feriados_data_unique: {
    status: 409,
    mensagem: 'Já existe um feriado nesta data.',
    campo: 'data',
  },
};

const POR_MENSAGEM: Record<string, { status: number; mensagem: string }> = {
  maquina_campo_de_gestao: {
    status: 403,
    mensagem: 'Você só pode alterar os dados operacionais da máquina.',
  },
  maquina_campo_somente_leitura: {
    status: 400,
    mensagem: 'O status do agente não pode ser alterado manualmente.',
  },
  maquina_cliente_imutavel: { status: 400, mensagem: 'Uma máquina não pode mudar de cliente.' },
  unidades_com_maquinas_ativas: {
    status: 409,
    mensagem: 'Esta unidade ainda tem máquinas ativas. Mova ou desative as máquinas antes.',
  },
  transicao_invalida: {
    status: 409,
    mensagem: 'Essa mudança de status não é permitida para este chamado.',
  },
  reabertura_expirada: {
    status: 409,
    mensagem: 'O prazo de 7 dias para reabrir este chamado passou.',
  },
  sessao_exige_chamado_aberto: {
    status: 400,
    mensagem: 'Só é possível conectar dentro de um chamado aberto.',
  },
  sessao_imutavel: { status: 400, mensagem: 'Uma sessão remota registrada não pode ser alterada.' },
  sessao_maquina_diferente_do_chamado: {
    status: 400,
    mensagem: 'A conexão precisa ser na máquina do chamado.',
  },
  chamado_identidade_imutavel: {
    status: 400,
    mensagem: 'O cliente e o número do chamado não podem ser alterados.',
  },
  anexo_grande_demais: { status: 413, mensagem: 'O arquivo passa de 10 MB.' },
  anexos_por_chamado: {
    status: 409,
    mensagem: 'Este chamado já tem 5 arquivos. Esse é o máximo.',
  },
  anexos_tamanho_chamado: {
    status: 413,
    mensagem: 'Os arquivos deste chamado passariam de 25 MB no total.',
  },
  chamado_cliente_campos: { status: 400, mensagem: 'Confira os campos do chamado.' },
  chamado_cliente_maquina: { status: 400, mensagem: 'Escolha uma máquina da lista.' },
  limite_comentarios_hora: {
    status: 429,
    mensagem: 'Você enviou muitas mensagens na última hora. Aguarde um pouco e tente de novo.',
  },
  comentario_chamado_fechado: {
    status: 409,
    mensagem: 'Este chamado está encerrado. Use "O problema continua" ou abra um novo chamado.',
  },
  comentario_invalido: { status: 400, mensagem: 'Escreva a mensagem (até 2.000 caracteres).' },
  limite_chamados_hora: {
    status: 429,
    mensagem: 'Você abriu muitos chamados na última hora. Aguarde um pouco e tente de novo.',
  },
  sem_permissao: { status: 403, mensagem: MENSAGENS.semPermissao },
  maquina_inativa: {
    status: 409,
    mensagem: 'Esta máquina está desativada. Reative a máquina para instalar o agente.',
  },
  setores_com_maquinas_ativas: {
    status: 409,
    mensagem: 'Este setor ainda tem máquinas ativas. Mova ou desative as máquinas antes.',
  },
};

/** Translates known database errors into user messages; null when unknown. */
export function traduzirErroDoBanco(e: unknown): { status: number; corpo: ErroApi } | null {
  const pg = erroPg(e);
  if (!pg) return null;
  const porRestricao = pg.constraint ? POR_RESTRICAO[pg.constraint] : undefined;
  if (porRestricao) {
    return {
      status: porRestricao.status,
      corpo: {
        mensagem: porRestricao.mensagem,
        ...(porRestricao.campo ? { campos: { [porRestricao.campo]: porRestricao.mensagem } } : {}),
      },
    };
  }
  const porMensagem = pg.message ? POR_MENSAGEM[pg.message] : undefined;
  if (porMensagem) return { status: porMensagem.status, corpo: { mensagem: porMensagem.mensagem } };
  // RLS rejected a write: the row is outside the user's visibility or permissions.
  if (pg.code === '42501' && pg.message?.includes('row-level security')) {
    return { status: 403, corpo: { mensagem: MENSAGENS.semPermissao } };
  }
  return null;
}

export function registrarTratamentoDeErros(app: FastifyInstance): void {
  app.setErrorHandler((erro: FastifyError, req, reply) => {
    if (erro instanceof ErroHttp) {
      return reply.status(erro.status).send({ ...erro.dados, mensagem: erro.mensagem });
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
    const traduzido = traduzirErroDoBanco(erro);
    if (traduzido) return reply.status(traduzido.status).send(traduzido.corpo);
    if (erro.statusCode && erro.statusCode >= 400 && erro.statusCode < 500) {
      return reply
        .status(erro.statusCode)
        .send({ mensagem: MENSAGENS.camposInvalidos } satisfies ErroApi);
    }
    // Never log query text or parameters: Drizzle puts them in the error message, and they
    // may hold password hashes or AnyDesk IDs. Database errors are logged by code only.
    const pg = erroPg(erro);
    if (pg) {
      req.log.error(
        { codigo: pg.code, tabela: pg.table, restricao: pg.constraint },
        'database error',
      );
    } else {
      req.log.error({ err: { tipo: erro.name, mensagem: erro.message } }, 'unhandled error');
    }
    return reply.status(500).send({ mensagem: MENSAGENS.interno } satisfies ErroApi);
  });

  app.setNotFoundHandler((_req, reply) =>
    reply.status(404).send({ mensagem: MENSAGENS.naoEncontrado } satisfies ErroApi),
  );
}
