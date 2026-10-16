// Guards against committing secrets (CLAUDE.md §5, docs/etapa-3.md criterion 26). Scans every
// file tracked by git. The manual check of commit history before closing a stage still applies.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const RAIZ = fileURLToPath(new URL('../../../', import.meta.url));
const TOKEN_TELEGRAM = /\d{8,10}:[A-Za-z0-9_-]{30,}/;

function arquivosVersionados(): string[] {
  return execFileSync('git', ['ls-files', '-z'], { cwd: RAIZ, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
}

describe('no secrets in versioned files', () => {
  it('.env is never tracked', () => {
    expect(arquivosVersionados()).not.toContain('.env');
  });

  it('no tracked file contains a Telegram bot token pattern', () => {
    const comToken = arquivosVersionados().filter((f) => {
      if (/\.(png|ico|woff2?)$/.test(f)) return false;
      return TOKEN_TELEGRAM.test(readFileSync(`${RAIZ}${f}`, 'utf8'));
    });
    expect(comToken).toEqual([]);
  });

  it('.env.example keeps secret variables empty', () => {
    const exemplo = readFileSync(`${RAIZ}.env.example`, 'utf8');
    for (const nome of [
      'TELEGRAM_BOT_TOKEN',
      'TELEGRAM_CHAT_ID',
      'MFA_ENCRYPTION_KEY',
      'CHALLENGE_SECRET',
      'POSTGRES_SUPERUSER_PASSWORD',
      'GLPI_OWNER_PASSWORD',
      'GLPI_APP_PASSWORD',
      'GLPI_SISTEMA_PASSWORD',
    ]) {
      expect(exemplo, nome).toMatch(new RegExp(`^${nome}=$`, 'm'));
    }
  });
});
