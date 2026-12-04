import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { Secret, TOTP } from 'otpauth';
import type { Perfil } from '@glpi/shared';
import type { DadosPasso10 } from './dados-passo-10';
import type { DadosPasso11 } from './dados-passo-11';
import type { DadosAgente } from './dados-agente';
import type { DadosLotes } from './dados-lotes';
import type { DadosPc } from './dados-pc';
import type { DadosPessoas } from './dados-pessoas';
import type { DadosPasso13 } from './dados-passo-13';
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
  /** Written by seed-portal.ts: the step 10 company, one per project name. */
  portalEmpresa?: Record<string, DadosPasso10>;
  /** Written by seed-portal.ts: the step 11 companies A and B, one per project name. */
  portalAvisos?: Record<string, DadosPasso11>;
  /** Written by seed-portal.ts: the step 13 company, one per project name (LGPD and "Acessos"). */
  portalLgpd?: Record<string, DadosPasso13>;
  /** Written by seed-portal.ts: the machine for the agent screens, one per project name. */
  portalAgente?: Record<string, DadosAgente>;
  /** Written by seed-portal.ts: the company for "who uses each computer", one per project name. */
  portalPessoas?: Record<string, DadosPessoas>;
  /** Written by seed-portal.ts: the company of the portal of a computer, one per project name. */
  portalPc?: Record<string, DadosPc>;
  /** Written by seed-portal.ts: the company with three machines ready for a tweak batch, one per project name. */
  portalLotes?: Record<string, DadosLotes>;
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

/** The step 10 data of one project ('celular' or 'desktop'). */
export function dadosPasso10(projeto: string): DadosPasso10 {
  const dados = credenciais().portalEmpresa?.[projeto];
  if (!dados) throw new Error(`no step 10 data for project ${projeto}`);
  return dados;
}

/** Signs in the step 10 technician (team user: password, then the MFA code). */
export async function entrarComTecnicoPasso10(page: Page, projeto: string): Promise<void> {
  const d = dadosPasso10(projeto);
  await page.goto('/entrar');
  await page.getByLabel('E-mail').fill(d.tecnicoEmail);
  await page.getByLabel('Senha', { exact: true }).fill(credenciais().senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByLabel('Código').fill(codigoTotp(d.tecnicoSegredo, d.tecnicoEmail));
  await page.getByRole('button', { name: 'Confirmar código' }).click();
  await expect(page).not.toHaveURL(/\/entrar/);
}

/** Customers and the technician of the step 10 company, as e-mail addresses. */
export function emailsPasso10(projeto: string): {
  gestor: string;
  comum: string;
  descartavel: string;
  tecnico: string;
} {
  const d = dadosPasso10(projeto);
  return {
    gestor: d.gestorEmail,
    comum: d.comumEmail,
    descartavel: d.descartavelEmail,
    tecnico: d.tecnicoEmail,
  };
}

/** The step 11 data of one project (celular or desktop). */
export function dadosPasso11(projeto: string): DadosPasso11 {
  const dados = credenciais().portalAvisos?.[projeto];
  if (!dados) throw new Error(`no step 11 data for project ${projeto}`);
  return dados;
}

/** The agent screens' data of one project (celular or desktop). */
/** The data of "who uses each computer" (step 9) of one project. */
export function dadosPessoas(projeto: string): DadosPessoas {
  const dados = credenciais().portalPessoas?.[projeto];
  if (!dados) throw new Error(`no step 9 people data for project ${projeto}`);
  return dados;
}

/** The data of the portal of a computer of one project. */
export function dadosPc(projeto: string): DadosPc {
  const dados = credenciais().portalPc?.[projeto];
  if (!dados) throw new Error(`no computer portal data for project ${projeto}`);
  return dados;
}

/** The data of the tweak batch screen of one project. */
export function dadosLotes(projeto: string): DadosLotes {
  const dados = credenciais().portalLotes?.[projeto];
  if (!dados) throw new Error(`no tweak batch data for project ${projeto}`);
  return dados;
}

export function dadosAgente(projeto: string): DadosAgente {
  const dados = credenciais().portalAgente?.[projeto];
  if (!dados) throw new Error(`no agent data for project ${projeto}`);
  return dados;
}

/** The step 13 data of one project (celular or desktop). */
export function dadosPasso13(projeto: string): DadosPasso13 {
  const dados = credenciais().portalLgpd?.[projeto];
  if (!dados) throw new Error(`no step 13 data for project ${projeto}`);
  return dados;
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

/**
 * A customer made just for one test (with a unit "Matriz"), so that a test that creates machines never fills the customer the other
 * screens of the suite depend on (the portal lists the machines of Hospital Exemplo, for example). The page must already be signed
 * in as someone who may register customers. Returns the id and the name.
 */
export async function criarClienteDeTeste(
  page: Page,
  prefixo: string,
): Promise<{ id: string; nome: string }> {
  const origin = new URL(page.url()).origin;
  const marca = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
  const nome = `${prefixo} ${marca} (fictícia)`;
  const c = await page.request.post('/api/clientes', {
    data: { codigoCliente: `Z${marca}`.slice(0, 20), razaoSocial: nome },
    headers: { origin },
  });
  if (c.status() !== 201)
    throw new Error(`não criou o cliente de teste: ${c.status()} ${await c.text()}`);
  const { id } = (await c.json()) as { id: string };
  const u = await page.request.post(`/api/clientes/${id}/unidades`, {
    data: { nome: 'Matriz' },
    headers: { origin },
  });
  if (u.status() !== 201) throw new Error(`não criou a unidade de teste: ${u.status()}`);
  return { id, nome };
}
