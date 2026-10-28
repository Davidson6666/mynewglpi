// The list of users hides the deactivated ones unless asked (the list of the answer is faked: what is checked is the screen).
import { expect, test } from '@playwright/test';
import { entrarComo, semRolagemHorizontal } from './apoio';

const pessoa = (nome: string, email: string, ativo: boolean) => ({
  id: crypto.randomUUID(),
  nome,
  email,
  tipo: 'equipe',
  ativo,
  mfaAtivo: true,
  ultimoLoginEm: null,
  perfis: ['admin'],
  clientes: [],
});

test('usuários desativados ficam escondidos e aparecem ao marcar "Mostrar desativados"', async ({
  page,
}) => {
  await page.route('**/api/usuarios', async (rota) => {
    if (rota.request().method() !== 'GET') return rota.continue();
    return rota.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        pessoa('Ana Ativa', 'ana@e2e.local', true),
        pessoa('Beto Desativado', 'beto@e2e.local', false),
        pessoa('Caio Desativado', 'caio@e2e.local', false),
      ]),
    });
  });
  await entrarComo(page, 'admin');
  await page.goto('/usuarios');
  await expect(page.getByText('Ana Ativa')).toBeVisible();
  await expect(page.getByText('Beto Desativado')).toHaveCount(0);
  await expect(page.getByText('Caio Desativado')).toHaveCount(0);

  await page.getByLabel('Mostrar desativados (2)').check();
  await expect(page.getByText('Beto Desativado')).toBeVisible();
  await expect(page.getByText('Caio Desativado')).toBeVisible();
  await semRolagemHorizontal(page);

  await page.getByLabel('Mostrar desativados (2)').uncheck();
  await expect(page.getByText('Beto Desativado')).toHaveCount(0);
});

test('sem ninguém desativado, a opção de mostrar não aparece', async ({ page }) => {
  await page.route('**/api/usuarios', async (rota) => {
    if (rota.request().method() !== 'GET') return rota.continue();
    return rota.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([pessoa('Ana Ativa', 'ana@e2e.local', true)]),
    });
  });
  await entrarComo(page, 'admin');
  await page.goto('/usuarios');
  await expect(page.getByText('Ana Ativa')).toBeVisible();
  await expect(page.getByLabel(/Mostrar desativados/)).toHaveCount(0);
});
