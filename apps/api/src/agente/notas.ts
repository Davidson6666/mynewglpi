// The score of many machines at once (2026-11-05): the latest inventory of each machine's VALID agent, in ONE query, reading only the
// parts the rules need (system, kind of equipment and connection, processor, memory, video, disks, BIOS and the health), never the list
// of programs, the services or the AnyDesk ID. EVERY part a rule uses must be read here, or the badge of the list would disagree with the
// record (test in test/nota-maquina.test.ts). Used by the machine list and by the quotes.
import {
  analiseDeUpgrade,
  notaDaMaquina,
  type Inventario,
  type NotaDaMaquina,
  type VereditoDeUpgrade,
} from '@glpi/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/cliente.js';

export async function notasDasMaquinas(
  tx: Tx,
  ids: string[],
): Promise<Map<string, NotaDaMaquina | null>> {
  const notas = new Map<string, NotaDaMaquina | null>(ids.map((id) => [id, null]));
  for (const [id, dados] of await inventariosResumidos(tx, ids))
    notas.set(id, notaDaMaquina(dados));
  return notas;
}

export interface UpgradeNaLista {
  veredito: VereditoDeUpgrade;
  memoriaSoldada: boolean | null;
  slotsLivres: number | null;
}

/** The upgrade verdict of many machines (2026-11-16), from the same reading of the score (no prices: the list shows no money). */
export async function upgradesDasMaquinas(
  tx: Tx,
  ids: string[],
): Promise<Map<string, UpgradeNaLista>> {
  const r = new Map<string, UpgradeNaLista>();
  for (const [id, dados] of await inventariosResumidos(tx, ids)) {
    const a = analiseDeUpgrade(dados, {});
    if (!a) continue;
    r.set(id, {
      veredito: a.veredito,
      memoriaSoldada: a.arranjo?.soldada ?? null,
      slotsLivres: a.arranjo?.livres ?? null,
    });
  }
  return r;
}

/** The parts of the latest inventory of each machine that the score and the upgrade analysis read (never programs, services or AnyDesk). */
async function inventariosResumidos(tx: Tx, ids: string[]): Promise<Map<string, Inventario>> {
  const mapa = new Map<string, Inventario>();
  if (ids.length === 0) return mapa;
  const ultimos = await tx.execute<{ maquina_id: string; dados: Inventario }>(sql`
    select distinct on (s.maquina_id) s.maquina_id,
      jsonb_build_object(
        'sistema', s.dados->'sistema',
        'maquina', jsonb_build_object('tipoEquipamento', s.dados->'maquina'->'tipoEquipamento'),
        'rede', jsonb_build_object('conexao', s.dados->'rede'->'conexao'),
        'hardware', jsonb_build_object(
          'processador', s.dados->'hardware'->'processador',
          'memoriaTotalBytes', s.dados->'hardware'->'memoriaTotalBytes',
          'memoriaModulos', s.dados->'hardware'->'memoriaModulos',
          'gpus', s.dados->'hardware'->'gpus',
          'discos', s.dados->'hardware'->'discos',
          'bios', s.dados->'hardware'->'bios',
          'monitores', s.dados->'hardware'->'monitores',
          'memoriaArranjo', s.dados->'hardware'->'memoriaArranjo',
          'processadorSocket', s.dados->'hardware'->'processadorSocket'),
        'saude', s.dados->'saude') as dados
    from inventario_snapshot s
    join agentes a on a.id = s.agente_id and a.revogado_em is null
    where s.maquina_id in (${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
    order by s.maquina_id, s.coletado_em desc`);
  for (const r of ultimos.rows) mapa.set(r.maquina_id, r.dados);
  return mapa;
}

/** How each machine's main interface connects (wifi, cabo, outro), from its LATEST inventory (VALID agent only). Team only. */
export async function conexoesDasMaquinas(
  tx: Tx,
  ids: string[],
): Promise<Map<string, 'wifi' | 'cabo' | 'outro'>> {
  const conexoes = new Map<string, 'wifi' | 'cabo' | 'outro'>();
  if (ids.length === 0) return conexoes;
  const r = await tx.execute<{ maquina_id: string; conexao: string | null }>(sql`
    select distinct on (s.maquina_id) s.maquina_id, s.dados->'rede'->>'conexao' as conexao
    from inventario_snapshot s
    join agentes a on a.id = s.agente_id and a.revogado_em is null
    where s.maquina_id in (${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
    order by s.maquina_id, s.coletado_em desc`);
  for (const x of r.rows) {
    if (x.conexao === 'wifi' || x.conexao === 'cabo' || x.conexao === 'outro') {
      conexoes.set(x.maquina_id, x.conexao);
    }
  }
  return conexoes;
}

/** Which of these machines have the legacy agent (Windows 7 / Server 2008 R2) as their active agent. Team only (agents are hidden by RLS). */
export async function maquinasComAgenteLegado(tx: Tx, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const r = await tx.execute<{ maquina_id: string }>(sql`
    select maquina_id from agentes
    where revogado_em is null and plataforma like 'windows-legado-%'
      and maquina_id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`);
  return new Set(r.rows.map((x) => x.maquina_id));
}

/** When each of these machines was registered (David, 2026-12-05): the 'maquina_criada' event the database writes for every new machine. Team only. */
export async function cadastradasEm(tx: Tx, ids: string[]): Promise<Map<string, string>> {
  const datas = new Map<string, string>();
  if (ids.length === 0) return datas;
  const r = await tx.execute<{ maquina_id: string; em: Date }>(sql`
    select maquina_id, min(ocorrido_em) as em from eventos_maquina
    where tipo = 'maquina_criada'
      and maquina_id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
    group by maquina_id`);
  for (const x of r.rows) datas.set(x.maquina_id, new Date(x.em).toISOString());
  return datas;
}

/** The version of the active agent of each of these machines (David, 2026-11-07); a machine without an agent is not in the map. Team only. */
export async function versoesDosAgentes(tx: Tx, ids: string[]): Promise<Map<string, string>> {
  const versoes = new Map<string, string>();
  if (ids.length === 0) return versoes;
  const r = await tx.execute<{ maquina_id: string; versao: string }>(sql`
    select maquina_id, versao from agentes
    where revogado_em is null
      and maquina_id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`);
  for (const x of r.rows) versoes.set(x.maquina_id, x.versao);
  return versoes;
}
