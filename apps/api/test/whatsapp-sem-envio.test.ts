// David, 2026-10-18 (step 10 answers): the WhatsApp consent is stored, but NO WhatsApp message can
// be sent from this code until the stage in which WhatsApp starts to send (when the question of a
// table of consents is decided). This test fails if a WhatsApp client, a service endpoint or the
// WhatsApp channel shows up in the API source or in the dependencies.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const raiz = join(__dirname, '..');

function arquivos(dir: string, fim: string): string[] {
  const r: string[] = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) r.push(...arquivos(p, fim));
    else if (p.endsWith(fim)) r.push(p);
  }
  return r;
}

describe('no WhatsApp sending exists in the code', () => {
  it('the API source has no WhatsApp client, endpoint or channel', () => {
    const proibidos = [
      /twilio/i,
      /graph\.facebook\.com/i,
      /api\.whatsapp/i,
      /wa\.me/i,
      /whatsapp-web/i,
      /baileys/i,
      /whiskeysockets/i,
      /canal:\s*'whatsapp'/,
      /canal\s*===?\s*'whatsapp'/,
      /'whatsapp'\s+as\s+const/,
    ];
    const fontes = arquivos(join(raiz, 'src'), '.ts');
    expect(fontes.length).toBeGreaterThan(20);
    for (const f of fontes) {
      const texto = readFileSync(f, 'utf8');
      for (const p of proibidos) expect(texto, `${f} ${p}`).not.toMatch(p);
    }
  });

  it('no package of the workspace is a WhatsApp or SMS gateway', () => {
    for (const pacote of [
      join(raiz, 'package.json'),
      join(raiz, '..', 'web', 'package.json'),
      join(raiz, '..', '..', 'package.json'),
    ]) {
      const j = JSON.parse(readFileSync(pacote, 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const nomes = Object.keys({ ...j.dependencies, ...j.devDependencies });
      expect(
        nomes.filter((n) => /whatsapp|twilio|baileys|wppconnect|venom/i.test(n)),
        pacote,
      ).toEqual([]);
    }
  });

  it('the notification code never writes a WhatsApp notice', () => {
    const notif = readFileSync(join(raiz, 'src', 'chamados', 'notificacoes.ts'), 'utf8');
    expect(notif).not.toMatch(/whatsapp/i);
    const migracao = readFileSync(join(raiz, 'drizzle', '0018_avisos_ao_cliente.sql'), 'utf8');
    expect(migracao).not.toMatch(/'whatsapp'/);
  });
});
