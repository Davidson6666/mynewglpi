import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { Secret, TOTP } from 'otpauth';
import type { Perfil } from '@glpi/shared';
import { ARQUIVO_CREDENCIAIS } from './global-setup';

interface Credenciais {
  senha: string;
  usuarios: Record<Perfil, { email: string; segredo: string | null }>;
  clienteId: string;
  maquinaId: string;
}

export function credenciais(): Credenciais {
  return JSON.parse(readFileSync(ARQUIVO_CREDENCIAIS, 'utf8')) as Credenciais;
}

export function codigoTotp(segredo: string, email: string): string {
  return new TOTP({
    label: email,
    secret: Secret.fromBase32(segredo),
    digits: 6,
    period: 30,
  }).generate();
}

/** Logs in through the UI, including the TOTP step for team users. */
export async function entrarComo(page: Page, perfil: Perfil): Promise<void> {
  const c = credenciais();
  const u = c.usuarios[perfil];
  await page.goto('/entrar');
  await page.getByLabel('E-mail').fill(u.email);
  await page.getByLabel('Senha', { exact: true }).fill(c.senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  if (u.segredo) {
    await page.getByLabel('Código').fill(codigoTotp(u.segredo, u.email));
    await page.getByRole('button', { name: 'Confirmar código' }).click();
  }
  await expect(page).not.toHaveURL(/\/entrar/);
  // Customers have no team search in the top bar.
  if (perfil !== 'cliente') await expect(page.getByRole('search')).toBeVisible();
}

/** Criterion 11: the page must not scroll horizontally. */
export async function semRolagemHorizontal(page: Page): Promise<void> {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, `${page.url()} scrolls horizontally`).toBeLessThanOrEqual(clientWidth);
}
