import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { Secret, TOTP } from 'otpauth';
import type { Perfil } from '@glpi/shared';
import { ARQUIVO_CREDENCIAIS } from './global-setup';

/** Ticket ids of the step 9 customer (seed-portal.ts), one set per project name. */
export interface ChamadosPasso9 {
  comentar: string;
  confirmar: string;
  reabrirResolvido: string;
  prazo: string;
  fechadoAntigo: string;
  fechadoRecente: string;
}

interface Credenciais {
  senha: string;
  usuarios: Record<Perfil, { email: string; segredo: string | null }>;
  clienteId: string;
  maquinaId: string;
  /** Written by seed-portal.ts: the step 9 customer (no MFA) and its tickets. */
  portalAcoes?: { email: string; chamados: Record<string, ChamadosPasso9> };
}

export function credenciais(): Credenciais {
  return JSON.parse(readFileSync(ARQUIVO_CREDENCIAIS, 'utf8')) as Credenciais;
}

/** The step 9 tickets of one project ('celular' or 'desktop'). */
export function chamadosPasso9(projeto: string): ChamadosPasso9 {
  const dados = credenciais().portalAcoes?.chamados[projeto];
  if (!dados) throw new Error(`no step 9 tickets for project ${projeto}`);
  return dados;
}

/** E-mail of the step 9 customer, from the credentials written by the seed. */
export function emailPasso9(): string {
  const email = credenciais().portalAcoes?.email;
  if (!email) throw new Error('step 9 customer not seeded');
  return email;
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

/** Logs in a customer by e-mail, with the steps of entrarComo (customers have no MFA). */
export async function entrarComEmail(page: Page, email: string): Promise<void> {
  await page.goto('/entrar');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(credenciais().senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).not.toHaveURL(/\/entrar/);
}

/** Criterion 11: the page must not scroll horizontally. */
export async function semRolagemHorizontal(page: Page): Promise<void> {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, `${page.url()} scrolls horizontally`).toBeLessThanOrEqual(clientWidth);
}
