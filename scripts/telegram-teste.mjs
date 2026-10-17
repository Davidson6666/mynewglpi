#!/usr/bin/env node
// Sends ONE fictitious test message to TELEGRAM_CHAT_ID (docs/etapa-3.md: first real send,
// only to the test group and only after David's explicit approval).
//
//   node scripts/telegram-teste.mjs             -> shows what would be sent, sends nothing
//   node scripts/telegram-teste.mjs --confirmo  -> sends the message
//
// The token is never printed (fixed error texts, masked output).
// Test-only overrides: TELEGRAM_API_URL and TELEGRAM_ENV_ARQUIVO.

import { fileURLToPath } from 'node:url';

const arquivoEnv =
  process.env.TELEGRAM_ENV_ARQUIVO ?? fileURLToPath(new URL('../.env', import.meta.url));
try {
  process.loadEnvFile(arquivoEnv);
} catch {
  // No .env: rely on the environment.
}

const token = (process.env.TELEGRAM_BOT_TOKEN ?? '').trim();
const chat = (process.env.TELEGRAM_CHAT_ID ?? '').trim();
const base = process.env.TELEGRAM_API_URL ?? 'https://api.telegram.org';
const confirmado = process.argv.includes('--confirmo');

function escrever(saida, texto) {
  const seguro = token ? texto.split(token).join('[token oculto]') : texto;
  saida.write(`${seguro}\n`);
}
const info = (t) => escrever(process.stdout, t);
const erro = (t) => escrever(process.stderr, t);

if (!token || !chat) {
  erro('Defina TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID no .env antes do teste.');
  process.exit(1);
}

// Same format as the system messages, with fictitious data only.
const texto = [
  'Chamado novo',
  'TESTE-1 · Cliente Fictício',
  'Urgência: Normal',
  'Título: Mensagem de teste do sistema (pode ignorar)',
  'http://localhost:5173/chamados/teste',
].join('\n');

info(`Destino: chat ${chat}`);
info('Mensagem:');
for (const linha of texto.split('\n')) info(`  ${linha}`);

if (!confirmado) {
  info('Nada foi enviado. Para enviar, rode de novo com --confirmo.');
  process.exit(0);
}

let resposta;
try {
  resposta = await fetch(`${base}/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text: texto, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(15_000),
  });
} catch {
  erro('Não foi possível falar com a API do Telegram (erro de rede).');
  process.exit(2);
}
if (resposta.status === 401 || resposta.status === 404) {
  erro('O Telegram recusou o token (inválido ou revogado).');
  process.exit(3);
}
if (!resposta.ok) {
  erro(`A API do Telegram respondeu com erro ${resposta.status}. Confira se o bot está no grupo.`);
  process.exit(4);
}
info('Mensagem de teste enviada.');
