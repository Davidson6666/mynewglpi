// The customer sheet routes (David, 2026-11-07; docs/superpowers/specs/2026-11-07-ficha-do-cliente-design.md). Team only. Reading needs
// to see the customer (a technician only those of the carteira); saving needs editar_ficha_cliente; showing a password needs
// ver_senhas_da_ficha. The database repeats every rule (RLS by customer and carteira, no column privilege on the encrypted values).
import { fichaSchema, idParamSchema, verSenhaDaFichaSchema, type FichaCliente } from '@glpi/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { naoEncontrado } from '../acesso.js';
import { registrarAuditoria } from '../auditoria.js';
import { exigir, usuarioObrigatorio } from '../autorizacao.js';
import { ErroHttp } from '../erros.js';
import { decifrar } from '../seguranca/tokens.js';
import { gravarFicha, lerFicha, type PermissoesDaFicha } from './servico.js';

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
}
