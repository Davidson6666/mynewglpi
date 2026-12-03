import { decidirQuedaEmMassa, textoDoAlerta, type AmostraDaFrota } from '@glpi/shared';
import { sql } from 'drizzle-orm';
import { ErroTelegram, type Telegram } from '../chamados/telegram.js';
import type { Db } from '../db/cliente.js';

// Mass-drop watcher (docs/superpowers/plans/2026-12-03-alertas-da-frota.md). Runs once a minute inside the scheduled jobs, as glpi_sistema:
// it takes a sample of the machines online, compares it with the one of 15 minutes ago and sends ONE text (counts, customer name, link)
// through the Telegram. While TELEGRAM_ENVIO_ATIVO is off the Telegram answers "simulado" and the text is only recorded. All the database
// work goes through the functions of migration 0070 (the role has no direct access to the tables).

/** How long the samples are kept, in days. PROVISIONAL (docs/retencao.md): operational counts, no personal data. */
export const RETENCAO_AMOSTRAS_DIAS = 30;

export interface DependenciasVigia {
  db: Db;
  telegram: Telegram;
  appUrl: string;
}

async function chamar<T>(db: Db, consulta: ReturnType<typeof sql>): Promise<T | null> {
  const r = await db.execute<{ r: T | null }>(consulta);
  return r.rows[0]?.r ?? null;
}

export async function vigiarQuedaEmMassa(d: DependenciasVigia): Promise<void> {
  const agora = await chamar<AmostraDaFrota>(d.db, sql`select frota_amostra_registrar(${RETENCAO_AMOSTRAS_DIAS}::integer) as r`);
  const antes = await chamar<AmostraDaFrota>(d.db, sql`select frota_amostra_anterior() as r`);
  // No sample from about 15 minutes ago (the API restarted, a pass failed): nothing to compare, so no alert, true or false.
  if (!agora || !antes) return;

  let alertas = decidirQuedaEmMassa(antes, agora, {});
  if (alertas.length === 0) return;

  const ids = alertas.filter((a) => a.tipo === 'cliente').map((a) => a.chave.slice('cliente:'.length));
  if (ids.length > 0) {
    const nomes = await d.db.execute<{ id: string; razao_social: string }>(
      sql`select id, razao_social from frota_nomes_clientes(${sql`ARRAY[${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}]`})`,
    );
    alertas = decidirQuedaEmMassa(antes, agora, Object.fromEntries(nomes.rows.map((n) => [n.id, n.razao_social])));
  }

  for (const alerta of alertas) {
    if (await chamar<boolean>(d.db, sql`select frota_alerta_recente(${alerta.chave}) as r`)) continue;
    const texto = textoDoAlerta(alerta, d.appUrl);
    let modo: 'enviado' | 'simulado' | 'falhou';
    let motivo: string | null = null;
    try {
      modo = await d.telegram.enviar(texto);
    } catch (err) {
      modo = 'falhou';
      // Only the short code (never the message or the URL of the API, which carries the token).
      motivo = err instanceof ErroTelegram ? err.codigo : 'erro';
    }
    await d.db.execute(
      sql`select frota_alerta_registrar(${alerta.chave}, ${alerta.tipo}, ${texto}, ${modo}, ${motivo})`,
    );
  }
}
