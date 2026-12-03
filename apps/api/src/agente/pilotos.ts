// The pilot release of the agent, the administrator's side (docs/superpowers/specs/2026-12-03-liberacao-em-etapas-design.md). The writes
// go through database functions (they check the permission again and audit); here we validate the entry, translate what the database
// refuses into a sentence, and read the pilots with their progress. Publishing a version is NOT done here (see distribuicao.ts).
import {
  MINUTOS_SEM_CONTATO_OFFLINE,
  criarPilotoSchema,
  motivoPilotoSchema,
  type EstadoPiloto,
  type PilotoDoAgente,
  type PlataformaAgente,
} from '@glpi/shared';
import { sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { exigir } from '../autorizacao.js';
import { ErroHttp } from '../erros.js';

const paramsSchema = z.object({ id: z.string().uuid() }).strict();

/** Silence that counts as "sem sinal": the same 20 minutes the automatic pause uses (migration 0071). */
const MINUTOS_SEM_SINAL = 20;

function mensagemDoBanco(e: unknown): string {
  const causa = (e as { cause?: { message?: string } }).cause?.message ?? '';
  return `${(e as Error).message ?? ''} ${causa}`;
}

/** What the database says when it refuses, turned into a sentence for the administrator. */
const RECUSAS: [string, number, string][] = [
  ['piloto_ja_existe', 409, 'Já existe um piloto nesta plataforma.'],
  ['piloto_versao_nao_maior', 422, 'A versão do piloto precisa ser mais nova que a estável.'],
  ['versao_inexistente', 404, 'Essa versão não existe.'],
  ['piloto_inexistente', 404, 'Esse piloto não existe.'],
  ['piloto_estado_invalido', 409, 'O piloto não está num estado em que essa ação possa ser feita.'],
  ['alvos_invalidos', 422, 'Escolha de 1 a 200 clientes e máquinas.'],
  ['agente_piloto_alvos_maquina_fk', 422, 'Uma das máquinas escolhidas não pertence ao cliente indicado.'],
  ['agente_piloto_alvos_cliente_fk', 422, 'Um dos clientes escolhidos não existe.'],
];

type Linha = {
  id: string;
  plataforma: string;
  versao_id: string;
  versao: string;
  estado: string;
  motivo: string | null;
  criado_em: Date | string;
  medir_desde: Date | string;
};

export function rotasPilotos(appBase: FastifyInstance): void {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const admin = exigir('gerenciar_configuracoes');

  async function montar(comoUsuario: FastifyRequest['comoUsuario'], ids: string[] | null): Promise<PilotoDoAgente[]> {
    return comoUsuario(async (tx) => {
      // The living pilots, plus the latest finished one of each platform (so the page can say how the last one ended).
      const linhas = await tx.execute<Linha>(sql`
        select p.id, p.plataforma, p.versao_id, av.versao, p.estado, p.motivo, p.criado_em, p.medir_desde
        from agente_pilotos p join agente_versoes av on av.id = p.versao_id
        where ${ids ? sql`p.id = any (${sql`ARRAY[${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}]`})` : sql`
          p.estado in ('ativo', 'pausado')
          or p.id in (select distinct on (plataforma) id from agente_pilotos where estado in ('encerrado', 'promovido') order by plataforma, criado_em desc)`}
        order by (p.estado in ('ativo', 'pausado')) desc, p.criado_em desc`);
      const saida: PilotoDoAgente[] = [];
      for (const l of linhas.rows) {
        const alvos = await tx.execute<{ cliente_id: string; cliente_nome: string; maquina_id: string | null; maquina_nome: string | null }>(sql`
          select t.cliente_id, c.razao_social as cliente_nome, t.maquina_id, m.nome as maquina_nome
          from agente_piloto_alvos t join clientes c on c.id = t.cliente_id left join maquinas m on m.id = t.maquina_id
          where t.piloto_id = ${l.id}::uuid order by c.razao_social, m.nome nulls first`);
        // The progress: machines of the targets with an active agent; "atualizaram" = already on the pilot version or a greater one.
        const [n] = (
          await tx.execute<{ maquinas: number; atualizaram: number; online: number; sem_sinal: number }>(sql`
          with alvo as (
            select distinct m.id, m.ultimo_contato_em, ag.versao
            from agente_piloto_alvos t
            join maquinas m on m.cliente_id = t.cliente_id and (t.maquina_id is null or t.maquina_id = m.id) and m.ativo and not m.pendente_aprovacao
            join agentes ag on ag.maquina_id = m.id and ag.revogado_em is null and ag.plataforma = ${l.plataforma}
            where t.piloto_id = ${l.id}::uuid
          ), pronto as (select * from alvo where versao = ${l.versao} or agente_versao_maior(versao, ${l.versao}))
          select (select count(*) from alvo)::int as maquinas,
                 (select count(*) from pronto)::int as atualizaram,
                 (select count(*) from pronto where ultimo_contato_em >= now() - make_interval(mins => ${MINUTOS_SEM_CONTATO_OFFLINE}))::int as online,
                 (select count(*) from pronto where ultimo_contato_em is null or ultimo_contato_em < now() - make_interval(mins => ${MINUTOS_SEM_SINAL}))::int as sem_sinal`)
        ).rows;
        saida.push({
          id: l.id,
          plataforma: l.plataforma as PlataformaAgente,
          versaoId: l.versao_id,
          versao: l.versao,
          estado: l.estado as EstadoPiloto,
          motivo: l.motivo,
          criadoEm: new Date(l.criado_em).toISOString(),
          medirDesde: new Date(l.medir_desde).toISOString(),
          alvos: alvos.rows.map((x) => ({ clienteId: x.cliente_id, clienteNome: x.cliente_nome, maquinaId: x.maquina_id, maquinaNome: x.maquina_nome })),
          andamento: { maquinas: n?.maquinas ?? 0, atualizaram: n?.atualizaram ?? 0, online: n?.online ?? 0, semSinal: n?.sem_sinal ?? 0 },
        });
      }
      return saida;
    });
  }

  function traduzir(e: unknown): never {
    if (e instanceof ErroHttp) throw e;
    const m = mensagemDoBanco(e);
    for (const [codigo, status, texto] of RECUSAS) {
      if (m.includes(codigo)) throw new ErroHttp(status, texto);
    }
    throw e;
  }

  app.get('/api/agente/pilotos', { config: admin }, async (req): Promise<PilotoDoAgente[]> => montar(req.comoUsuario.bind(req), null));

  app.post(
    '/api/agente/pilotos',
    { config: admin, schema: { body: criarPilotoSchema } },
    async (req, reply): Promise<PilotoDoAgente> => {
      let id: string | undefined;
      try {
        id = await req.comoUsuario(async (tx) => {
          const r = await tx.execute<{ id: string }>(
            sql`select agente_piloto_criar(${req.body.plataforma}, ${req.body.versaoId}::uuid, ${JSON.stringify(req.body.alvos)}::jsonb, ${req.body.motivo}) as id`,
          );
          return r.rows[0]?.id;
        });
      } catch (e) {
        traduzir(e);
      }
      if (!id) throw new ErroHttp(500, 'Não foi possível criar o piloto.');
      void reply.status(201);
      return (await montar(req.comoUsuario.bind(req), [id]))[0]!;
    },
  );

  for (const acao of ['retomar', 'promover', 'encerrar'] as const) {
    app.post(
      `/api/agente/pilotos/:id/${acao}`,
      { config: admin, schema: { params: paramsSchema, body: motivoPilotoSchema } },
      async (req): Promise<PilotoDoAgente> => {
        try {
          await req.comoUsuario(async (tx) => {
            await tx.execute(sql`select ${sql.raw(`agente_piloto_${acao}`)}(${req.params.id}::uuid, ${req.body.motivo})`);
          });
        } catch (e) {
          traduzir(e);
        }
        return (await montar(req.comoUsuario.bind(req), [req.params.id]))[0]!;
      },
    );
  }
}
