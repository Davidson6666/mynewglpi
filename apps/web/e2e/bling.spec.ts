// Bling (David, 2026-11-07), in a real browser. This test instance has the integration OFF (the real default), so the page says so and
// the sheet has no "Buscar no Bling". The connected flow is proved in the API tests against a fake Bling, not here.
import { expect, test } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

test('com a integração desligada, a página diz isso e a ficha não oferece "Buscar no Bling"', async ({
  page,
}) => {
  await entrarComo(page, 'admin');
  await page.goto('/configuracoes/bling');
  await expect(page.getByRole('heading', { name: 'Bling' })).toBeVisible();
  await expect(page.getByText('A integração está desligada neste ambiente.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Conectar ao Bling' })).toHaveCount(0);
  await semRolagemHorizontal(page);

  const cliente = await criarClienteDeTeste(page, 'Bling');
  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Ficha do cliente' }).click();
  await expect(page.getByRole('heading', { name: '1. Dados gerais do cliente' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Buscar no Bling' })).toHaveCount(0);
});
