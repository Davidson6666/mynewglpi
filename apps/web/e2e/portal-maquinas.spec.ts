// The customer portal after the visual cleanup (2026-10-26): "Minhas máquinas" grouped by unit and sector, with a button to open a
// ticket FOR a machine; the ticket form opens with that machine chosen (and ignores an address it does not know). Both projects.
import { expect, test } from '@playwright/test';
import { credenciais, entrarComo, semRolagemHorizontal } from './apoio';

test('Minhas máquinas agrupa por unidade e setor e cada máquina tem o botão de abrir chamado', async ({
  page,
}) => {
  await entrarComo(page, 'cliente');
  await page.goto('/minhas-maquinas');
  await expect(page.getByRole('heading', { name: 'Minhas máquinas', level: 1 })).toBeVisible();
  // (the first <details> of the page is the user menu)
  const unidade = page.locator('details').filter({ hasText: 'Setor:' }).first();
  await expect(unidade.locator('summary')).toContainText(/\d+ máquinas?/);
  await expect(unidade.getByRole('heading', { name: /Setor: Recepção/ })).toBeVisible();
  await expect(unidade.getByRole('link', { name: /RECEPCAO-01/ }).first()).toBeVisible();
  await expect(unidade.getByText(/Nenhum chamado ainda|Último chamado/).first()).toBeVisible();
  await semRolagemHorizontal(page);

  // The button opens the form with that machine already chosen.
  await page.getByRole('link', { name: 'Abrir chamado para RECEPCAO-01' }).click();
  await expect(page).toHaveURL(
    new RegExp(`/meus-chamados/novo\\?maquina=${credenciais().maquinaId}`),
  );
  await expect(page.getByLabel('Máquina (opcional)')).toHaveValue(credenciais().maquinaId);
  await semRolagemHorizontal(page);
});

test('a página de uma máquina tem o botão e o formulário abre com ela escolhida', async ({
  page,
}) => {
  await entrarComo(page, 'cliente');
  await page.goto(`/minhas-maquinas/${credenciais().maquinaId}`);
  await page.getByRole('link', { name: 'Abrir chamado nesta máquina' }).click();
  await expect(page.getByLabel('Máquina (opcional)')).toHaveValue(credenciais().maquinaId);
});

test('um endereço com máquina que o cliente não tem é ignorado, sem erro', async ({ page }) => {
  await entrarComo(page, 'cliente');
  const alheia = '11111111-1111-4111-8111-111111111111';
  await page.goto(`/meus-chamados/novo?maquina=${alheia}`);
  await expect(page.getByRole('heading', { name: 'Abrir chamado' })).toBeVisible();
  await expect(page.getByLabel('Máquina (opcional)')).not.toHaveValue(alheia);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('o formulário mostra as quatro urgências e o início traz o chamado em poucas linhas', async ({
  page,
}) => {
  await entrarComo(page, 'cliente');
  await page.goto('/meus-chamados/novo');
  for (const u of ['Crítico', 'Alto', 'Normal', 'Baixo']) {
    await expect(page.getByRole('radio', { name: new RegExp(u) })).toBeVisible();
  }
  await semRolagemHorizontal(page);
  await page.goto('/meus-chamados');
  const cartao = page.getByRole('link', { name: /Impressora da recepção não imprime/ });
  await expect(cartao).toContainText('Urgência: Alto');
  await expect(cartao).toContainText('Aberto em');
  await semRolagemHorizontal(page);
});

test('o atalho do PC: sem estar logado, entra e cai no formulário com a máquina e a faixa de aviso', async ({
  page,
}) => {
  const c = credenciais();
  const usuario = c.usuarios.cliente;
  await page.goto(`/meus-chamados/novo?maquina=${c.maquinaId}`);
  await expect(page).toHaveURL(/\/entrar\?volta=/);
  await page.getByLabel('E-mail').fill(usuario.email);
  await page.getByLabel('Senha', { exact: true }).fill(c.senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(
    (u) => u.pathname === '/meus-chamados/novo' && u.searchParams.get('maquina') === c.maquinaId,
  );
  const faixa = page
    .getByRole('status')
    .filter({ hasText: 'Você está abrindo um chamado para o computador' });
  await expect(faixa).toContainText('RECEPCAO-01');
  await expect(page.getByLabel('Máquina (opcional)')).toHaveValue(c.maquinaId);
  await semRolagemHorizontal(page);

  // "Não é este? Trocar": the machine is cleared (the person has to choose) and the field gets the focus.
  await faixa.getByRole('button', { name: 'Não é este? Trocar' }).click();
  await expect(faixa).toHaveCount(0);
  await expect(page.getByLabel('Máquina (opcional)')).toHaveValue('');
  await expect(page.getByLabel('Máquina (opcional)')).toBeFocused();
});

test('sem a máquina no endereço não há faixa de aviso', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await page.goto('/meus-chamados/novo');
  await expect(page.getByRole('heading', { name: 'Abrir chamado' })).toBeVisible();
  await expect(page.getByText('Você está abrindo um chamado para o computador')).toHaveCount(0);
});
