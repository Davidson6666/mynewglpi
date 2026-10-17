// Criterion 25: scripts/telegram-chat-id.mjs never prints the token. Never touches the real
// Telegram API: every scenario points TELEGRAM_API_URL to a local server or a closed port.
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../../scripts/telegram-chat-id.mjs', import.meta.url));
// Fake token with the real format, so masking is exercised.
// Built at runtime so the file itself never contains a token-shaped literal.
const TOKEN = ['1234567890', 'AAFakeTokenForTestsOnly_abcdefghijklmn'].join(':');
const SEM_ENV = fileURLToPath(new URL('./nao-existe.env', import.meta.url));

let servidor: Server;
let porta = 0;
let resposta: { status: number; corpo: unknown } = { status: 200, corpo: { ok: true, result: [] } };
let webhook = '';

beforeAll(async () => {
  servidor = createServer((req, res) => {
    // The fake server echoes the request path in errors, like a careless API might.
    res.writeHead(resposta.status, { 'content-type': 'application/json' });
    if (resposta.status !== 200) {
      res.end(JSON.stringify({ description: `bad ${req.url}` }));
    } else if (req.url?.endsWith('/getMe')) {
      res.end(
        JSON.stringify({
          ok: true,
          result: { username: 'chamados_loja_teste_bot', first_name: 'Chamados Loja Teste' },
        }),
      );
    } else if (req.url?.endsWith('/getWebhookInfo')) {
      res.end(JSON.stringify({ ok: true, result: { url: webhook } }));
    } else {
      res.end(JSON.stringify(resposta.corpo));
    }
  });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', () => r()));
  porta = (servidor.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => servidor.close(() => r())));

function rodar(env: Record<string, string>): Promise<{ codigo: number | null; saida: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SCRIPT], {
      env: { PATH: process.env.PATH ?? '', TELEGRAM_ENV_ARQUIVO: SEM_ENV, ...env },
    });
    let saida = '';
    p.stdout.on('data', (d: Buffer) => (saida += d.toString()));
    p.stderr.on('data', (d: Buffer) => (saida += d.toString()));
    p.on('close', (codigo) => resolve({ codigo, saida }));
  });
}

const local = () => ({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_API_URL: `http://127.0.0.1:${porta}` });

const naoVaza = (saida: string) => {
  expect(saida).not.toContain(TOKEN);
  expect(saida).not.toContain(TOKEN.split(':')[1]);
};

describe('telegram-chat-id.mjs', () => {
  it('missing token', async () => {
    const r = await rodar({ TELEGRAM_BOT_TOKEN: '' });
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain('TELEGRAM_BOT_TOKEN não está definido');
  });

  it('network error', async () => {
    const r = await rodar({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_API_URL: 'http://127.0.0.1:1' });
    expect(r.codigo).toBe(2);
    expect(r.saida).toContain('erro de rede');
    naoVaza(r.saida);
  });

  it('invalid token', async () => {
    resposta = { status: 401, corpo: null };
    const r = await rodar(local());
    expect(r.codigo).toBe(3);
    expect(r.saida).toContain('recusou o token');
    naoVaza(r.saida);
  });

  it('other API error', async () => {
    resposta = { status: 500, corpo: null };
    const r = await rodar(local());
    expect(r.codigo).toBe(4);
    naoVaza(r.saida);
  });

  it('conflict (a webhook blocks getUpdates)', async () => {
    resposta = { status: 409, corpo: null };
    const r = await rodar(local());
    expect(r.codigo).toBe(5);
    expect(r.saida).toContain('webhook ativo');
    naoVaza(r.saida);
  });

  it('no chat yet: shows which bot the token belongs to', async () => {
    resposta = { status: 200, corpo: { ok: true, result: [] } };
    webhook = '';
    const r = await rodar(local());
    expect(r.codigo).toBe(0);
    expect(r.saida).toContain('Token do bot: @chamados_loja_teste_bot (Chamados Loja Teste)');
    expect(r.saida).toContain('Nenhum chat encontrado');
    expect(r.saida).not.toContain('webhook ativo');
    naoVaza(r.saida);
  });

  it('no chat with an active webhook: warns without printing the webhook URL', async () => {
    resposta = { status: 200, corpo: { ok: true, result: [] } };
    webhook = 'https://exemplo.invalid/segredo-do-webhook';
    const r = await rodar(local());
    expect(r.saida).toContain('webhook ativo');
    expect(r.saida).not.toContain('segredo-do-webhook');
    webhook = '';
    naoVaza(r.saida);
  });

  it('lists only chat id and name, even if a message contains the token', async () => {
    resposta = {
      status: 200,
      corpo: {
        ok: true,
        result: [
          {
            message: {
              text: `meu token é ${TOKEN}`,
              chat: { id: -1009876543210, title: 'chamados', type: 'supergroup' },
            },
          },
          {
            message: {
              text: '/teste',
              chat: { id: -1009876543210, title: 'chamados', type: 'supergroup' },
            },
          },
        ],
      },
    };
    const r = await rodar(local());
    expect(r.codigo).toBe(0);
    expect(r.saida).toContain('-1009876543210  chamados (supergroup)');
    expect(r.saida.match(/-1009876543210/g)).toHaveLength(1);
    naoVaza(r.saida);
  });
});
