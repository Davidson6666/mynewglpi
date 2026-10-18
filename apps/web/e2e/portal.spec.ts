import { expect, test, type Page } from '@playwright/test';
import { credenciais, entrarComo, semRolagemHorizontal } from './apoio';

// Customer portal (read-only, step 7). Data comes from seed-portal.ts, run by global-setup:
//   aberto (technician Carlos Eduardo Silva, internal + public comment),
//   aguardando_cliente, resolvido (with a solution) and fechado.
// Runs in the "celular" and "desktop" projects.

const SEM_ACESSO_EQUIPE = ['SEGREDO-INTERNO-E2E', 'Eduardo', 'Silva'];
// Raw internal status names must never reach the customer (underscored, so no false match).
const NOMES_INTERNOS = [
  'aguardando_cliente',
  'aguardando_peca',
  'em_atendimento',
  'visita_agendada',
];
// Customer user of the same company without tickets (seed-portal.ts).
const EMAIL_SEM_CHAMADOS = 'cliente-vazio@e2e.local';

async function entrarSemChamados(page: Page): Promise<void> {
  await page.goto('/entrar');
  await page.getByLabel('E-mail').fill(EMAIL_SEM_CHAMADOS);
  await page.getByLabel('Senha', { exact: true }).fill(credenciais().senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL('/meus-chamados');
}

async function abrirDetalhe(page: Page, titulo: string): Promise<void> {
  await page.goto('/meus-chamados/todos');
  await page.getByRole('link', { name: new RegExp(titulo) }).click();
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(titulo) })).toBeVisible();
}

// Pages without the step 9 actions: home and list, and detail pages of tickets that are not
// resolved or closed. "Abrir chamado" is allowed here (step 8).
async function semAcoesDeTeste(page: Page): Promise<void> {
  for (const nome of ['Confirmar', 'O problema continua']) {
    await expect(page.getByRole('button', { name: nome })).toHaveCount(0);
  }
}

test('home shows the two blocks in order', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await expect(page.getByRole('heading', { level: 1, name: 'Meus chamados' })).toBeVisible();

  const precisa = page.getByRole('region', { name: 'Precisa da sua ação' });
  const andamento = page.getByRole('region', { name: 'Em andamento' });
  await expect(precisa).toContainText('Computador sem acesso à rede');
  await expect(precisa).toContainText('Sistema de ponto com data errada');
  await expect(andamento).toContainText('Impressora da recepção não imprime');
  await expect(andamento).toContainText('Atendido por Carlos');
  // Closed tickets stay out of the home screen.
  await expect(page.getByText('Troca de toner')).toHaveCount(0);

  await expect(page.getByRole('link', { name: 'Ver todos os chamados' })).toBeVisible();
  await semAcoesDeTeste(page);
  await semRolagemHorizontal(page);
});

test('home empty state for a customer without tickets', async ({ page }) => {
  await entrarSemChamados(page);
  await expect(page.getByText('Nenhum chamado em aberto')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Precisa da sua ação' })).toHaveCount(0);
  await semRolagemHorizontal(page);
});

test('list and "Mostrar encerrados"', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await page.getByRole('link', { name: 'Ver todos os chamados' }).click();
  await expect(page).toHaveURL('/meus-chamados/todos');
  await expect(page.getByRole('heading', { level: 1, name: 'Todos os chamados' })).toBeVisible();

  const encerrados = page.getByRole('checkbox', { name: 'Mostrar encerrados' });
  await expect(encerrados).not.toBeChecked();
  await expect(page.getByRole('link', { name: /Sistema de ponto com data errada/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Troca de toner/ })).toHaveCount(0);

  await encerrados.click();
  await expect(encerrados).toBeChecked();
  await expect(page).toHaveURL(/encerrados=true/);
  await expect(page.getByRole('link', { name: /Troca de toner/ })).toBeVisible();
  await semRolagemHorizontal(page);
  await semAcoesDeTeste(page);
});

test('detail shows the translated status and only the public conversation', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await abrirDetalhe(page, 'Impressora da recepção não imprime');

  await expect(page.getByText('Recebido, aguardando atendimento')).toBeVisible();
  await expect(
    page.getByText('Recebemos seu chamado e vamos verificar a impressora ainda hoje.'),
  ).toBeVisible();
  await expect(page.getByText('Equipe', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Conversa' })).toBeVisible();

  const texto = await page.locator('body').innerText();
  for (const proibido of [...SEM_ACESSO_EQUIPE, ...NOMES_INTERNOS]) {
    expect(texto, `page shows "${proibido}"`).not.toContain(proibido);
  }
  await semAcoesDeTeste(page);
  await semRolagemHorizontal(page);
});

test('resolved ticket shows the solution and the confirmation deadline as information', async ({
  page,
}) => {
  await entrarComo(page, 'cliente');
  await abrirDetalhe(page, 'Sistema de ponto com data errada');

  // Also in the timeline, hence first().
  await expect(page.getByText('Resolvido. Confirme se está funcionando').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Solução' })).toBeVisible();
  await expect(page.getByText('Ajustamos a data do computador')).toBeVisible();
  await expect(page.getByText(/Confirme até \d{2}\/\d{2}\/\d{4} às \d{2}:\d{2}/)).toBeVisible();

  const texto = await page.locator('body').innerText();
  for (const proibido of [...SEM_ACESSO_EQUIPE, ...NOMES_INTERNOS]) {
    expect(texto, `page shows "${proibido}"`).not.toContain(proibido);
  }
  // Resolved: the customer can confirm, or say that the problem continues (step 9).
  await expect(page.getByRole('button', { name: 'Confirmar', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'O problema continua' })).toBeVisible();
  await semRolagemHorizontal(page);
});

test('waiting-for-customer ticket is highlighted with text, not only color', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await abrirDetalhe(page, 'Computador sem acesso à rede');
  // Also in the timeline, hence first().
  await expect(page.getByText('Precisamos de uma resposta sua').first()).toBeVisible();
  await expect(page.getByText('Precisamos da sua ação.')).toBeVisible();
});

test('no horizontal scroll on the three portal screens', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await expect(page.getByRole('heading', { level: 1, name: 'Meus chamados' })).toBeVisible();
  await semRolagemHorizontal(page);

  await page.getByRole('link', { name: 'Ver todos os chamados' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Todos os chamados' })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Mostrar encerrados' }).click();
  await expect(page.getByRole('link', { name: /Troca de toner/ })).toBeVisible();
  await semRolagemHorizontal(page);

  await page.getByRole('link', { name: /Impressora da recepção/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Impressora');
  await semRolagemHorizontal(page);
});
