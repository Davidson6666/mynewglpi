import type { Config } from '../config.js';

/**
 * Telegram delivery. Errors carry only a short code (never the URL, which contains the
 * token, nor the API response), so nothing sensitive can reach logs or the database.
 */
export interface Telegram {
  /** Throws ErroTelegram on failure. Returns 'simulado' when real sending is disabled. */
  enviar(texto: string): Promise<'enviado' | 'simulado'>;
}

export class ErroTelegram extends Error {
  constructor(readonly codigo: string) {
    super(`telegram_${codigo}`);
  }
}

export function criarTelegram(config: Config): Telegram {
  if (config.TELEGRAM_ENVIO_ATIVO !== 'true') {
    return { enviar: async () => 'simulado' };
  }
  const token = config.TELEGRAM_BOT_TOKEN;
  const chat = config.TELEGRAM_CHAT_ID;
  if (!token || !chat) {
    // Variable names only, never values.
    throw new Error('TELEGRAM_ENVIO_ATIVO=true requires TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID');
  }
  const url = `${config.TELEGRAM_API_URL}/bot${token}/sendMessage`;
  return {
    async enviar(texto) {
      let r: Response;
      try {
        r = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ chat_id: chat, text: texto, disable_web_page_preview: true }),
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        throw new ErroTelegram('rede');
      }
      if (!r.ok) throw new ErroTelegram(`http_${r.status}`);
      return 'enviado';
    },
  };
}

/** Test double: keeps messages; can be told to fail the next N calls. */
export class TelegramFalso implements Telegram {
  mensagens: string[] = [];
  falharProximas = 0;
  async enviar(texto: string): Promise<'enviado'> {
    if (this.falharProximas > 0) {
      this.falharProximas--;
      throw new ErroTelegram('http_502');
    }
    this.mensagens.push(texto);
    return 'enviado';
  }
}
