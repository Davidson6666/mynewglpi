// The packages and batches of Windows tweaks, the side of the manager (docs/superpowers/specs/2026-12-04-lote-de-ajustes-design.md).
// The writes go through database functions (they check the permission and the portfolio again and audit); here we validate the entry,
// turn what the database refuses into a sentence, check the confirmation phrase, and read the progress. The queue itself is
// lote_ajustes_avancar (see lote-ajustes.ts).
import {
  criarLoteSchema,
  criarPacoteSchema,
  fraseDoLoteConfere,
  loteExigeFrase,
  type AcaoDoLote,
  type EstadoMaquinaLote,
  type IdDeAjuste,
  type LoteDeAjustes,
  type MaquinaDoLote,
  type MotivoPulo,
  type PacoteDeAjustes,
} from '@glpi/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { exigir } from '../autorizacao.js';
import type { Tx } from '../db/cliente.js';
import { ErroHttp, MENSAGENS } from '../erros.js';

const ler = exigir('ver_maquinas');
const escrever = exigir('aplicar_ajustes');

const paramsSchema = z.object({ id: z.string().uuid() }).strict();
const refazerSchema = z.object({ frase: z.string().max(100).optional() }).strict();
const previaSchema = z.object({ clienteId: z.string().uuid(), maquinaIds: criarLoteSchema.shape.maquinaIds }).strict();

function mensagemDoBanco(e: unknown): string {
  const causa = (e as { cause?: { message?: string } }).cause?.message ?? '';
  return `${(e as Error).message ?? ''} ${causa}`;
}

/** What the database says when it refuses, as a sentence for the manager. A permission refusal is a 404, like every team route. */
const RECUSAS: [string, number, string][] = [
  ['sem_permissao', 404, MENSAGENS.naoEncontrado],
  ['lote_invalido', 422, 'Confira o lote: as máquinas, os ajustes e a ação.'],
  ['ajuste_fora_do_catalogo', 422, 'Um dos ajustes não existe na lista.'],
  ['pacote_invalido', 422, 'Confira o pacote: o nome, os ajustes e se algum se repete.'],
  ['pacote_inexistente', 404, 'Esse pacote não existe.'],
  ['lote_inexistente', 404, 'Esse lote não existe.'],
  ['lote_estado_invalido', 409, 'Esse lote já terminou ou foi cancelado.'],
  ['nada_a_refazer', 409, 'Não há o que refazer: nenhuma máquina foi pulada nem falhou.'],
];

function traduzir(e: unknown): never {
  if (e instanceof ErroHttp) throw e;
  const m = mensagemDoBanco(e);
  for (const [codigo, status, texto] of RECUSAS) {
    if (m.includes(codigo)) throw new ErroHttp(status, texto);
  }
  throw e;
}

/** Only fixed text and uuids reach these: the ids pass through zod (uuid, catalog) before. */
const matriz = (itens: readonly string[]): string => `{${itens.join(',')}}`;

const data = (v: Date | string): string => new Date(v).toISOString();

async function lerPacotes(tx: Tx, id: string | null): Promise<PacoteDeAjustes[]> {
  const r = await tx.execute<{ id: string; nome: string; cliente_id: string | null; cliente_nome: string | null; alterado_em: Date | string; ajustes: string[] | null }>(sql`
    select p.id, p.nome, p.cliente_id, c.razao_social as cliente_nome, p.alterado_em,
           array_agg(i.ajuste_id order by i.posicao) filter (where i.ajuste_id is not null) as ajustes
    from pacotes_de_ajustes p
    left join clientes c on c.id = p.cliente_id
    left join pacote_ajustes_itens i on i.pacote_id = p.id
    where ${id ? sql`p.id = ${id}::uuid` : sql`true`}
    group by p.id, c.razao_social
    order by p.nome, p.id`);
  return r.rows.map((x) => ({
    id: x.id,
    nome: x.nome,
    clienteId: x.cliente_id,
    clienteNome: x.cliente_nome,
    ajustes: (x.ajustes ?? []) as IdDeAjuste[],
    alteradoEm: data(x.alterado_em),
  }));
}

async function lerLotes(tx: Tx, id: string | null): Promise<LoteDeAjustes[]> {
  const lotes = await tx.execute<{
    id: string;
    cliente_id: string;
    cliente_nome: string;
    acao: string;
    ajustes: string[];
    estado: string;
    criado_em: Date | string;
    encerrado_em: Date | string | null;
  }>(sql`
    select l.id, l.cliente_id, c.razao_social as cliente_nome, l.acao, l.ajustes, l.estado, l.criado_em, l.encerrado_em
    from lotes_de_ajustes l join clientes c on c.id = l.cliente_id
    where ${id ? sql`l.id = ${id}::uuid` : sql`true`}
    order by l.criado_em desc, l.id
    limit 50`);
  if (lotes.rows.length === 0) return [];
  const ids = matriz(lotes.rows.map((l) => l.id));
  const contagens = await tx.execute<{ lote_id: string; estado: string; n: number }>(
    sql`select lote_id, estado, count(*)::int as n from lote_ajustes_maquinas where lote_id = any (${ids}::uuid[]) group by lote_id, estado`,
  );
  const maquinas = id
    ? await tx.execute<{
        maquina_id: string;
        nome: string;
        estado: string;
        motivo_pulo: string | null;
        motivo_falha: string | null;
        ajuste_atual: string | null;
        posicao_atual: number;
      }>(sql`
        select lm.maquina_id, m.nome, lm.estado, lm.motivo_pulo, lm.motivo_falha, lm.ajuste_atual, lm.posicao_atual
        from lote_ajustes_maquinas lm join maquinas m on m.id = lm.maquina_id
        where lm.lote_id = ${id}::uuid order by m.nome, lm.maquina_id`)
    : null;
  return lotes.rows.map((l) => {
    const c: Record<EstadoMaquinaLote, number> = { na_fila: 0, em_andamento: 0, concluida: 0, falhou: 0, pulada: 0, cancelada: 0 };
    for (const x of contagens.rows) if (x.lote_id === l.id) c[x.estado as EstadoMaquinaLote] = x.n;
    const lote: LoteDeAjustes = {
      id: l.id,
      clienteId: l.cliente_id,
      clienteNome: l.cliente_nome,
      acao: l.acao as AcaoDoLote,
      ajustes: l.ajustes as IdDeAjuste[],
      estado: l.estado as LoteDeAjustes['estado'],
      criadoEm: data(l.criado_em),
      encerradoEm: l.encerrado_em ? data(l.encerrado_em) : null,
      contagens: c,
    };
    if (maquinas) {
      lote.maquinas = maquinas.rows.map(
        (m): MaquinaDoLote => ({
          maquinaId: m.maquina_id,
          maquinaNome: m.nome,
          estado: m.estado as EstadoMaquinaLote,
          motivoPulo: m.motivo_pulo as MotivoPulo | null,
          motivoFalha: m.motivo_falha,
          ajusteAtual: m.ajuste_atual as IdDeAjuste | null,
          posicaoAtual: m.posicao_atual,
        }),
      );
    }
    return lote;
  });
}

/** Launches the batch in the open transaction and returns its id, how many machines enter and who was skipped. */
async function lancarNaTransacao(
  tx: Tx,
  l: { clienteId: string; acao: AcaoDoLote; ajustes: string[]; maquinaIds: string[] },
): Promise<{ id: string; entram: number; puladas: { maquinaId: string; motivo: string }[] }> {
  const r = await tx.execute<{ id: string }>(
    sql`select lote_ajustes_lancar(${l.clienteId}::uuid, ${l.acao}, ${matriz(l.ajustes)}::text[], ${matriz(l.maquinaIds)}::uuid[]) as id`,
  );
  const id = r.rows[0]!.id;
  const linhas = await tx.execute<{ maquina_id: string; estado: string; motivo_pulo: string | null }>(
    sql`select maquina_id, estado, motivo_pulo from lote_ajustes_maquinas where lote_id = ${id}::uuid`,
  );
  return {
    id,
    entram: linhas.rows.filter((x) => x.estado === 'na_fila').length,
    puladas: linhas.rows.filter((x) => x.estado === 'pulada').map((x) => ({ maquinaId: x.maquina_id, motivo: x.motivo_pulo! })),
  };
}

/** The tweaks of a package, in order; the package must be general or of the customer of the batch. */
async function ajustesDoPacote(tx: Tx, pacoteId: string, clienteId: string): Promise<string[]> {
  const [p] = await lerPacotes(tx, pacoteId);
  if (!p) throw new ErroHttp(404, 'Esse pacote não existe.');
  if (p.clienteId && p.clienteId !== clienteId) throw new ErroHttp(422, 'Esse pacote é de outro cliente.');
  return p.ajustes;
}

function conferirFrase(ajustes: string[], acao: AcaoDoLote, entram: number, frase: string | undefined): void {
  if (entram > 0 && loteExigeFrase(ajustes as IdDeAjuste[], acao) && !fraseDoLoteConfere(frase ?? '', entram)) {
    throw new ErroHttp(422, 'Digite a frase de confirmação exatamente como aparece.');
  }
}

/** Thrown inside the transaction of the preview, only to roll it back. */
class PreviaPronta extends Error {
  constructor(readonly resultado: { entram: number; puladas: { maquinaId: string; motivo: string }[] }) {
    super('previa');
  }
}

export function rotasLotes(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();

  // ---------- Packages ----------
  app.get('/api/pacotes-ajustes', { config: ler }, async (req): Promise<PacoteDeAjustes[]> => req.comoUsuario((tx) => lerPacotes(tx, null)));

  app.post('/api/pacotes-ajustes', { config: escrever, schema: { body: criarPacoteSchema } }, async (req, reply): Promise<PacoteDeAjustes> => {
    try {
      const p = await req.comoUsuario(async (tx) => {
        const r = await tx.execute<{ id: string }>(
          sql`select pacote_ajustes_salvar(null::uuid, ${req.body.clienteId}::uuid, ${req.body.nome}, ${JSON.stringify(req.body.ajustes)}::jsonb) as id`,
        );
        return (await lerPacotes(tx, r.rows[0]!.id))[0]!;
      });
      void reply.status(201);
      return p;
    } catch (e) {
      return traduzir(e);
    }
  });

  app.put('/api/pacotes-ajustes/:id', { config: escrever, schema: { params: paramsSchema, body: criarPacoteSchema } }, async (req): Promise<PacoteDeAjustes> => {
    try {
      return await req.comoUsuario(async (tx) => {
        await tx.execute(
          sql`select pacote_ajustes_salvar(${req.params.id}::uuid, ${req.body.clienteId}::uuid, ${req.body.nome}, ${JSON.stringify(req.body.ajustes)}::jsonb)`,
        );
        return (await lerPacotes(tx, req.params.id))[0]!;
      });
    } catch (e) {
      return traduzir(e);
    }
  });

  app.delete('/api/pacotes-ajustes/:id', { config: escrever, schema: { params: paramsSchema } }, async (req, reply) => {
    try {
      await req.comoUsuario((tx) => tx.execute(sql`select pacote_ajustes_apagar(${req.params.id}::uuid)`));
    } catch (e) {
      traduzir(e);
    }
    return reply.status(204).send();
  });

  // ---------- Batches ----------
  app.get('/api/lotes-ajustes', { config: ler }, async (req): Promise<LoteDeAjustes[]> => req.comoUsuario((tx) => lerLotes(tx, null)));

  app.get('/api/lotes-ajustes/:id', { config: ler, schema: { params: paramsSchema } }, async (req): Promise<LoteDeAjustes> => {
    const [l] = await req.comoUsuario((tx) => lerLotes(tx, req.params.id));
    if (!l) throw new ErroHttp(404, MENSAGENS.naoEncontrado);
    return l;
  });

  // Who would enter and who would be skipped: the real launch, rolled back at the end, so the preview never disagrees with the launch.
  app.post('/api/lotes-ajustes/previa', { config: escrever, schema: { body: previaSchema } }, async (req) => {
    try {
      await req.comoUsuario(async (tx) => {
        const r = await lancarNaTransacao(tx, { clienteId: req.body.clienteId, acao: 'aplicar', ajustes: ['tema_escuro'], maquinaIds: req.body.maquinaIds });
        throw new PreviaPronta({ entram: r.entram, puladas: r.puladas });
      });
    } catch (e) {
      if (e instanceof PreviaPronta) return e.resultado;
      traduzir(e);
    }
    throw new ErroHttp(500, MENSAGENS.interno);
  });

  app.post('/api/lotes-ajustes', { config: escrever, schema: { body: criarLoteSchema } }, async (req, reply): Promise<LoteDeAjustes> => {
    try {
      const lote = await req.comoUsuario(async (tx) => {
        const ajustes = req.body.ajustes ?? (await ajustesDoPacote(tx, req.body.pacoteId!, req.body.clienteId));
        const r = await lancarNaTransacao(tx, { clienteId: req.body.clienteId, acao: req.body.acao, ajustes, maquinaIds: req.body.maquinaIds });
        // Thrown inside the transaction: nothing is created when the phrase is wrong.
        conferirFrase(ajustes, req.body.acao, r.entram, req.body.frase);
        return (await lerLotes(tx, r.id))[0]!;
      });
      void reply.status(201);
      return lote;
    } catch (e) {
      return traduzir(e);
    }
  });

  app.post('/api/lotes-ajustes/:id/cancelar', { config: escrever, schema: { params: paramsSchema, body: z.object({}).strict() } }, async (req): Promise<LoteDeAjustes> => {
    try {
      return await req.comoUsuario(async (tx) => {
        await tx.execute(sql`select lote_ajustes_cancelar(${req.params.id}::uuid)`);
        return (await lerLotes(tx, req.params.id))[0]!;
      });
    } catch (e) {
      return traduzir(e);
    }
  });

  app.post('/api/lotes-ajustes/:id/refazer', { config: escrever, schema: { params: paramsSchema, body: refazerSchema } }, async (req, reply): Promise<LoteDeAjustes> => {
    try {
      const lote = await req.comoUsuario(async (tx) => {
        const [antigo] = await lerLotes(tx, req.params.id);
        if (!antigo) throw new ErroHttp(404, 'Esse lote não existe.');
        const r = await tx.execute<{ id: string }>(sql`select lote_ajustes_refazer(${req.params.id}::uuid) as id`);
        const novoId = r.rows[0]!.id;
        const [novo] = await lerLotes(tx, novoId);
        conferirFrase(novo!.ajustes, novo!.acao, novo!.contagens.na_fila, req.body.frase);
        return novo!;
      });
      void reply.status(201);
      return lote;
    } catch (e) {
      return traduzir(e);
    }
  });
}
