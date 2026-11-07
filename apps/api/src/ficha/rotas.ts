// The customer sheet routes (David, 2026-11-07; docs/superpowers/specs/2026-11-07-ficha-do-cliente-design.md). Team only. Reading needs
// to see the customer (a technician only those of the carteira); saving needs editar_ficha_cliente; showing a password needs
// ver_senhas_da_ficha. The database repeats every rule (RLS by customer and carteira, no column privilege on the encrypted values).
import {
  TAMANHO_MAXIMO_IMPORTACAO,
  exportarFichaQuerySchema,
  fichaSchema,
  idParamSchema,
  verSenhaDaFichaSchema,
  type FichaCliente,
} from '@glpi/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { naoEncontrado } from '../acesso.js';
import { registrarAuditoria } from '../auditoria.js';
import { exigir, usuarioObrigatorio } from '../autorizacao.js';
import { ErroHttp } from '../erros.js';
import { decifrar } from '../seguranca/tokens.js';
import { fichaParaPdf } from './pdf.js';
import {
  fichaParaFolhas,
  folhasParaProposta,
  lerFolhasXlsx,
  type PropostaDaFicha,
  type SenhasDaFicha,
} from './planilha.js';
import { gravarFicha, lerFicha, type PermissoesDaFicha } from './servico.js';
import { montarXlsx } from './xlsx.js';

const leitura = exigir('ver_clientes_carteira', 'ver_todos_clientes');
const edicao = exigir('editar_ficha_cliente');
const senhas = exigir('ver_senhas_da_ficha');

function permissoesDe(req: FastifyRequest): PermissoesDaFicha {
  const u = usuarioObrigatorio(req);
  return {
    podeEditar: u.permissoes.includes('editar_ficha_cliente'),
    podeVerSenhas: u.permissoes.includes('ver_senhas_da_ficha'),
  };
}

const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** "ficha-hospital-a.xlsx": the customer name without accents or anything a file name should not carry. */
function nomeDoArquivo(nome: string, extensao: string): string {
  const slug = nome
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `ficha-${slug || 'cliente'}.${extensao}`;
}

export function rotasFicha(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  app.get(
    '/api/clientes/:id/ficha',
    { config: leitura, schema: { params: idParamSchema } },
    async (req): Promise<FichaCliente> => {
      const f = await req.comoUsuario((tx) => lerFicha(tx, req.params.id, permissoesDe(req)));
      return f ?? naoEncontrado(req, 'clientes', req.params.id);
    },
  );

  app.put(
    '/api/clientes/:id/ficha',
    { config: edicao, schema: { params: idParamSchema, body: fichaSchema } },
    async (req): Promise<FichaCliente> => {
      const u = usuarioObrigatorio(req);
      const permissoes = permissoesDe(req);
      const chave = app.deps.config.SEGREDOS_CHAVE ?? null;
      const f = await req.comoUsuario(async (tx) => {
        const partes = await gravarFicha(
          tx,
          req.params.id,
          req.body,
          { id: u.id, ...permissoes },
          chave,
        );
        if (partes.length > 0) {
          await registrarAuditoria(tx, {
            acao: 'ficha_alterada',
            usuarioId: u.id,
            entidade: 'clientes',
            entidadeId: req.params.id,
            clienteId: req.params.id,
            ip: req.ip,
            // Only the names of the parts, never a value.
            detalhes: { alteracoes: partes.map((campo) => ({ campo, alterado: true as const })) },
          });
        }
        return lerFicha(tx, req.params.id, permissoes);
      });
      return f ?? naoEncontrado(req, 'clientes', req.params.id);
    },
  );

  // "Mostrar" a password. Audited, never cached, and never the value in the audit.
  app.post(
    '/api/clientes/:id/ficha/senha',
    { config: senhas, schema: { params: idParamSchema, body: verSenhaDaFichaSchema } },
    async (req, reply): Promise<{ senha: string }> => {
      const chave = app.deps.config.SEGREDOS_CHAVE;
      if (!chave) throw new ErroHttp(503, 'O cofre de senhas não está configurado neste ambiente.');
      const u = usuarioObrigatorio(req);
      const { alvo, itemId } = req.body;
      const cifrado = await req.comoUsuario(async (tx) => {
        // The item must belong to THIS customer, one the person sees.
        const tabela = alvo === 'ativo' ? sql.raw('ficha_ativos') : sql.raw('ficha_campos_extras');
        const dono = await tx.execute<{ id: string }>(
          sql`select id from ${tabela} where id = ${itemId}::uuid and cliente_id = ${req.params.id}::uuid`,
        );
        if (dono.rows.length === 0) return null;
        const r = await tx.execute<{ r: string | null }>(
          sql`select ficha_senha_ler(${alvo}, ${itemId}::uuid) as r`,
        );
        const valor = r.rows[0]?.r ?? null;
        if (valor === null) return null;
        await registrarAuditoria(tx, {
          acao: 'ficha_senha_vista',
          usuarioId: u.id,
          entidade: alvo === 'ativo' ? 'ficha_ativos' : 'ficha_campos_extras',
          entidadeId: itemId,
          clienteId: req.params.id,
          ip: req.ip,
          detalhes: { campo: 'ficha_senha' },
        });
        return valor;
      });
      if (cifrado === null) throw new ErroHttp(404, 'Não há senha guardada aqui.');
      let senha: string;
      try {
        senha = decifrar(cifrado, chave);
      } catch {
        throw new ErroHttp(
          500,
          'Não foi possível abrir esta senha. A chave do cofre é diferente da usada ao guardá-la.',
        );
      }
      void reply.header('cache-control', 'no-store');
      return { senha };
    },
  );

  // ---------- Export (spreadsheet or PDF) ----------
  // Without passwords unless asked, and then only for who may see them. Audited either way (the format, and whether passwords went).
  app.get(
    '/api/clientes/:id/ficha/exportar',
    { config: leitura, schema: { params: idParamSchema, querystring: exportarFichaQuerySchema } },
    async (req, reply) => {
      const u = usuarioObrigatorio(req);
      const permissoes = permissoesDe(req);
      const { formato, senhas: comSenhas } = req.query;
      const chave = app.deps.config.SEGREDOS_CHAVE ?? null;
      if (comSenhas) {
        if (!permissoes.podeVerSenhas) {
          throw new ErroHttp(403, 'Só quem pode ver as senhas pode exportá-las.');
        }
        if (!chave)
          throw new ErroHttp(503, 'O cofre de senhas não está configurado neste ambiente.');
      }
      const pronto = await req.comoUsuario(async (tx) => {
        const ficha = await lerFicha(tx, req.params.id, permissoes);
        if (!ficha) return null;
        let senhas: SenhasDaFicha | null = null;
        if (comSenhas && chave) {
          const r = await tx.execute<{ alvo: string; id: string; cifrado: string }>(
            sql`select * from ficha_senhas_do_cliente(${req.params.id}::uuid)`,
          );
          senhas = { ativo: new Map(), extra: new Map() };
          for (const x of r.rows) {
            try {
              senhas[x.alvo === 'ativo' ? 'ativo' : 'extra'].set(x.id, decifrar(x.cifrado, chave));
            } catch {
              throw new ErroHttp(500, 'Não foi possível abrir as senhas. A chave do cofre mudou.');
            }
          }
        }
        await registrarAuditoria(tx, {
          acao: 'ficha_exportada',
          usuarioId: u.id,
          entidade: formato === 'pdf' ? 'ficha_pdf' : 'ficha_xlsx',
          entidadeId: req.params.id,
          clienteId: req.params.id,
          ip: req.ip,
          ...(comSenhas ? { detalhes: { campo: 'ficha_senha' as const } } : {}),
        });
        return { ficha, senhas };
      });
      if (!pronto) return naoEncontrado(req, 'clientes', req.params.id);
      const nome = pronto.ficha.cadastro.nomeFantasia ?? pronto.ficha.cadastro.razaoSocial;
      const arquivo =
        formato === 'pdf'
          ? await fichaParaPdf(pronto.ficha, pronto.senhas)
          : montarXlsx(fichaParaFolhas(pronto.ficha, pronto.senhas));
      return reply
        .header('content-type', formato === 'pdf' ? 'application/pdf' : TIPO_XLSX)
        .header('content-disposition', `attachment; filename="${nomeDoArquivo(nome, formato)}"`)
        .header('cache-control', 'no-store')
        .send(arquivo);
    },
  );

  // ---------- Import: only PROPOSES; the screen shows it and the person saves it through the normal save ----------
  app.post(
    '/api/clientes/:id/ficha/importar',
    { config: edicao, schema: { params: idParamSchema } },
    async (req): Promise<PropostaDaFicha> => {
      const u = usuarioObrigatorio(req);
      const permissoes = permissoesDe(req);
      // Visibility first: no file is read for a customer the person does not see.
      const atual = await req.comoUsuario((tx) => lerFicha(tx, req.params.id, permissoes));
      if (!atual) return naoEncontrado(req, 'clientes', req.params.id);
      const parte = await req.file();
      if (!parte) throw new ErroHttp(400, 'Escolha a planilha da ficha para importar.');
      if (!parte.filename.toLowerCase().endsWith('.xlsx')) {
        throw new ErroHttp(
          415,
          'Envie a planilha da ficha em .xlsx (a que o botão Exportar gera).',
        );
      }
      let bruto: Buffer;
      try {
        bruto = await parte.toBuffer();
      } catch (e) {
        if ((e as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') {
          throw new ErroHttp(413, 'O arquivo passa de 5 MB.');
        }
        throw e;
      }
      if (bruto.length > TAMANHO_MAXIMO_IMPORTACAO)
        throw new ErroHttp(413, 'O arquivo passa de 5 MB.');
      if (!bruto.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
        throw new ErroHttp(415, 'Este arquivo não é uma planilha do Excel (.xlsx).');
      }
      const proposta = folhasParaProposta(
        await lerFolhasXlsx(bruto),
        atual,
        permissoes.podeVerSenhas,
      );
      await req.comoUsuario((tx) =>
        registrarAuditoria(tx, {
          acao: 'ficha_importada',
          usuarioId: u.id,
          entidade: 'ficha_xlsx',
          entidadeId: req.params.id,
          clienteId: req.params.id,
          ip: req.ip,
        }),
      );
      return proposta;
    },
  );
}
