#!/usr/bin/env node
// Finds the Telegram chat IDs the bot can see (to fill TELEGRAM_CHAT_ID in .env).
//
//   node scripts/telegram-chat-id.mjs
//
// Before running: send any command in the group, e.g. /teste@<bot_username>.
// Reads TELEGRAM_BOT_TOKEN from .env. Read-only: it never sends messages. The token is NEVER
// printed: error messages are fixed texts (no request URL, no API body), and every line is
// masked before printing anyway. The webhook URL, if any, is not printed either.
//
// Test-only overrides: TELEGRAM_API_URL (fake server) and TELEGRAM_ENV_ARQUIVO (.env path).

import { fileURLToPath } from 'node:url';

const arquivoEnv =
  process.env.TELEGRAM_ENV_ARQUIVO ?? fileURLToPath(new URL('../.env', import.meta.url));
try {
  // Does not override variables already set in the environment.
  process.loadEnvFile(arquivoEnv);
} catch {
  // No .env: rely on the environment.
}

const token = (process.env.TELEGRAM_BOT_TOKEN ?? '').trim();
const base = process.env.TELEGRAM_API_URL ?? 'https://api.telegram.org';

/** Prints a line with the token masked, whatever happens. */
function escrever(saida, texto) {
  const seguro = token ? texto.split(token).join('[token oculto]') : texto;
  saida.write(`${seguro}\n`);
}
const info = (t) => escrever(process.stdout, t);
const erro = (t) => escrever(process.stderr, t);

if (!token) {
  erro(
    'TELEGRAM_BOT_TOKEN não está definido no .env. Cole o token do @BotFather no .env e rode de novo.',
  );
  process.exit(1);
}

/** Calls a read-only Bot API method; on failure prints a fixed message and exits. */
async function chamar(metodo) {
  let resposta;
  try {
    resposta = await fetch(`${base}/bot${token}/${metodo}`, {
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    erro(
      'Não foi possível falar com a API do Telegram (erro de rede). Confira a conexão e tente de novo.',
    );
    process.exit(2);
  }
  if (resposta.status === 401 || resposta.status === 404) {
    erro(
      'O Telegram recusou o token (inválido ou revogado). Gere um novo no @BotFather e atualize o .env.',
    );
    process.exit(3);
  }
  if (resposta.status === 409) {
    erro(
      'Este bot tem um webhook ativo, então o Telegram não entrega as mensagens por aqui. ' +
        'Remova o webhook (deleteWebhook) ou peça ajuda para isso.',
    );
    process.exit(5);
  }
  if (!resposta.ok) {
    erro(`A API do Telegram respondeu com erro ${resposta.status}. Tente de novo em instantes.`);
    process.exit(4);
  }
  try {
    return (await resposta.json())?.result;
  } catch {
    erro('A API do Telegram devolveu uma resposta inesperada.');
    process.exit(4);
  }
}

// Which bot does this token belong to? The username is public, not a secret.
const bot = await chamar('getMe');
const usuarioBot = typeof bot?.username === 'string' ? bot.username : null;
if (usuarioBot) info(`Token do bot: @${usuarioBot}${bot.first_name ? ` (${bot.first_name})` : ''}`);

const atualizacoes = await chamar('getUpdates');
const chats = new Map();
for (const u of Array.isArray(atualizacoes) ? atualizacoes : []) {
  const msg = u.message ?? u.edited_message ?? u.channel_post ?? u.my_chat_member;
  const chat = msg?.chat;
  if (chat && typeof chat.id === 'number') {
    const nome = chat.title ?? [chat.first_name, chat.last_name].filter(Boolean).join(' ') ?? '';
    chats.set(chat.id, `${nome || '(sem nome)'} (${chat.type ?? 'chat'})`);
  }
}

if (chats.size === 0) {
  info('Nenhum chat encontrado.');
  const webhook = await chamar('getWebhookInfo');
  if (typeof webhook?.url === 'string' && webhook.url) {
    info(
      '- Este bot tem um webhook ativo: as mensagens vão para outro endereço e não aparecem aqui. ' +
        'É preciso remover o webhook (deleteWebhook) antes.',
    );
  }
  info(
    `- Confira se o bot que está no grupo é o @${usuarioBot ?? '<usuario_do_bot>'} acima. ` +
      'Se for outro, o token do .env é de outro bot.',
  );
  info(`- Depois, mande no grupo /teste@${usuarioBot ?? '<usuario_do_bot>'} e rode de novo.`);
  process.exit(0);
}

info('Chats encontrados (use o ID do grupo em TELEGRAM_CHAT_ID):');
for (const [id, nome] of chats) info(`  ${id}  ${nome}`);
