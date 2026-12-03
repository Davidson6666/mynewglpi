import { textoDaPausa } from '@glpi/shared';
import { sql } from 'drizzle-orm';
import { ErroTelegram, type Telegram } from '../chamados/telegram.js';
import type { Db } from '../db/cliente.js';

// The check of the pilot release (docs/superpowers/specs/2026-12-03-liberacao-em-etapas-design.md): once a minute, inside the scheduled
// jobs, the database function pauses the offer when the machines that updated went silent. Here we only TELL it: one text through the
// Telegram per new pause (the function returns a row only at the moment it pauses), recorded in the table of fleet alerts. A failure of
// the Telegram never undoes the pause (the screen shows it paused anyway).

export interface DependenciasLiberacao {
  db: Db;
  telegram: Telegram;
  appUrl: string;
}

export async function conferirLiberacao(d: DependenciasLiberacao): Promise<void> {
  const r = await d.db.execute<{
    tipo: 'piloto' | 'estavel';
    referencia_id: string;
    plataforma: string;
    versao: string;
    atualizaram: number;
    sem_sinal: number;
  }>(sql`select * from agente_liberacao_conferir()`);

  for (const p of r.rows) {
    const texto = textoDaPausa(
      { tipo: p.tipo, plataforma: p.plataforma, versao: p.versao, atualizaram: p.atualizaram, semSinal: p.sem_sinal },
      d.appUrl,
    );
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
      sql`select frota_alerta_registrar(${`liberacao:${p.referencia_id}`}, 'liberacao', ${texto}, ${modo}, ${motivo})`,
    );
  }
}
