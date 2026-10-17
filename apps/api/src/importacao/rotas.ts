import {
  importacaoSchema,
  tipoImportacaoParamSchema,
  type ImportacaoInput,
  type TipoImportacao,
} from '@glpi/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { registrarAuditoria } from '../auditoria.js';
import { exigir, usuarioObrigatorio } from '../autorizacao.js';
import { ErroHttp, MENSAGENS } from '../erros.js';
import { lerPlanilha } from './leitura.js';
import { modeloCsv } from './modelos.js';
import { gravar, validar, type LinhaValidada } from './validacao.js';

const LIMITE_CORPO = 8 * 1024 * 1024; // 5 MB file in base64 plus JSON
const AMOSTRA = 50;

/** Importing also needs the permission to register that kind of record. */
function exigirCadastro(req: FastifyRequest, tipo: TipoImportacao): void {
  const necessaria = tipo === 'maquinas' ? 'cadastrar_maquinas' : 'cadastrar_clientes';
  if (!usuarioObrigatorio(req).permissoes.includes(necessaria)) {
    throw new ErroHttp(403, MENSAGENS.semPermissao);
  }
}

function resumir(tipo: TipoImportacao, linhas: LinhaValidada[]) {
  const validas = linhas.filter((l) => l.erros.length === 0);
  return {
    tipo,
    total: linhas.length,
    validas: validas.length,
    comErro: linhas.length - validas.length,
    erros: linhas
      .filter((l) => l.erros.length)
      .map((l) => ({ linha: l.numero, resumo: l.resumo, mensagens: l.erros })),
    amostra: validas.slice(0, AMOSTRA).map((l) => ({ linha: l.numero, resumo: l.resumo })),
  };
}

export function rotasImportacao(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const importar = exigir('importar_cadastros');

  app.get(
    '/api/importacao/modelos/:tipo',
    { config: importar, schema: { params: tipoImportacaoParamSchema } },
    async (req, reply) =>
      reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="modelo-${req.params.tipo}.csv"`)
        .send(modeloCsv(req.params.tipo)),
  );

  // Step 2: preview. Validates every row and writes nothing (criterion 10).
  app.post(
    '/api/importacao/previa',
    { config: importar, bodyLimit: LIMITE_CORPO, schema: { body: importacaoSchema } },
    async (req) => {
      const { tipo, nomeArquivo, conteudoBase64 } = req.body;
      exigirCadastro(req, tipo);
      const planilha = await lerPlanilha(nomeArquivo, conteudoBase64);
      // Read-only, but inside a user transaction so RLS limits the referenced customers.
      const linhas = await req.comoUsuario((tx) => validar(tx, tipo, planilha));
      return resumir(tipo, linhas);
    },
  );

  // Step 3: confirmation. The file is sent again and re-validated in the same transaction
  // that writes, so nothing stale is imported; rows with errors are skipped.
  app.post(
    '/api/importacao/confirmar',
    { config: importar, bodyLimit: LIMITE_CORPO, schema: { body: importacaoSchema } },
    async (req) => {
      const { tipo, nomeArquivo, conteudoBase64 }: ImportacaoInput = req.body;
      exigirCadastro(req, tipo);
      const planilha = await lerPlanilha(nomeArquivo, conteudoBase64);
      return req.comoUsuario(async (tx) => {
        const linhas = await validar(tx, tipo, planilha);
        const importadas = await gravar(tx, tipo, linhas);
        await registrarAuditoria(tx, {
          acao: 'importacao_realizada',
          usuarioId: usuarioObrigatorio(req).id,
          entidade: tipo,
          ip: req.ip,
          detalhes: {
            importacao: {
              tipo,
              arquivo: nomeArquivo.slice(0, 255),
              linhas_importadas: importadas,
              linhas_com_erro: linhas.length - importadas,
            },
          },
        });
        return { importadas, comErro: linhas.length - importadas };
      });
    },
  );
}
