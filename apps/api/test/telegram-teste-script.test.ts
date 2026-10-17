// scripts/telegram-teste.mjs: without --confirmo nothing is sent; output never has the token.
// Uses a local fake server only; never touches the real Telegram API.
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../../scripts/telegram-teste.mjs', import.meta.url));
const TOKEN = ['1234567890', 'AAFakeTokenForTestsOnly_abcdefghijklmn'].join(':');
const SEM_ENV = fileURLToPath(new URL('./nao-existe.env', import.meta.url));

let servidor: Server;
let porta = 0;
let recebidas: string[] = [];

beforeAll(async () => {
  servidor = createServer((req, res) => {
    let corpo = '';
    req.on('data', (d: Buffer) => (corpo += d.toString()));
    req.on('end', () => {
      recebidas.push(corpo);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', () => r()));
  porta = (servidor.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => servidor.close(() => r())));
beforeEach(() => {
  recebidas = [];
});

function rodar(args: string[]): Promise<{ codigo: number | null; saida: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SCRIPT, ...args], {
      env: {
        PATH: process.env.PATH ?? '',
        TELEGRAM_ENV_ARQUIVO: SEM_ENV,
        TELEGRAM_BOT_TOKEN: TOKEN,
        TELEGRAM_CHAT_ID: '-100123',
        TELEGRAM_API_URL: `http://127.0.0.1:${porta}`,
      },
    });
    let saida = '';
    p.stdout.on('data', (d: Buffer) => (saida += d.toString()));
    p.stderr.on('data', (d: Buffer) => (saida += d.toString()));
    p.on('close', (codigo) => resolve({ codigo, saida }));
  });
}

describe('telegram-teste.mjs', () => {
  it('without --confirmo shows the message and sends nothing', async () => {
    const r = await rodar([]);
    expect(r.codigo).toBe(0);
    expect(r.saida).toContain('Nada foi enviado');
    expect(recebidas).toEqual([]);
    expect(r.saida).not.toContain(TOKEN);
  });

  it('with --confirmo sends exactly one fictitious message', async () => {
    const r = await rodar(['--confirmo']);
    expect(r.saida).toContain('Mensagem de teste enviada.');
    expect(recebidas).toHaveLength(1);
    const corpo = JSON.parse(recebidas[0]!) as { chat_id: string; text: string };
    expect(corpo.chat_id).toBe('-100123');
    expect(corpo.text).toContain('TESTE-1 · Cliente Fictício');
    expect(r.saida).not.toContain(TOKEN);
  });
});
