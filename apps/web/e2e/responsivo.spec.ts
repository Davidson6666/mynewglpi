import { expect, test } from '@playwright/test';
import { entrarComo, semRolagemHorizontal } from './apoio';

// Criterion 11: no screen of this stage scrolls horizontally. Runs in the "celular"
// project (phone width) and on desktop.

test('public screens', async ({ page }) => {
  for (const url of [
    '/entrar',
    '/recuperar-senha',
    '/redefinir-senha#token=invalido',
    '/convite',
  ]) {
    await page.goto(url);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await semRolagemHorizontal(page);
  }
});

test('login error state', async ({ page }) => {
  await page.goto('/entrar');
  await page.getByLabel('E-mail').fill('ninguem@e2e.local');
  await page.getByLabel('Senha', { exact: true }).fill('senha-errada-qualquer');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('alert')).toHaveText('E-mail ou senha incorretos.');
  await semRolagemHorizontal(page);
});

test('admin screens, menu and dialogs', async ({ page }) => {
  await entrarComo(page, 'admin');
  await expect(page.getByRole('heading', { name: 'Usuários', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: /cliente@e2e\.local/ })).toBeVisible();
  await semRolagemHorizontal(page);

  await page.getByRole('button', { name: 'Convidar usuário' }).click();
  await expect(page.getByRole('dialog', { name: 'Convidar usuário' })).toBeVisible();
  await semRolagemHorizontal(page);
  await page.getByRole('button', { name: 'Fechar' }).click();

  await page.locator('summary').filter({ hasText: 'Usuário Teste' }).click();
  await expect(page.getByRole('button', { name: 'Sair' })).toBeVisible();
  await semRolagemHorizontal(page);
  await page.keyboard.press('Escape');

  await page.getByRole('link', { name: /tecnico@e2e\.local/ }).click();
  await expect(page.getByRole('heading', { name: 'Permissões individuais' })).toBeVisible();
  await semRolagemHorizontal(page);

  for (const url of ['/painel', '/fila']) {
    await page.goto(url);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await semRolagemHorizontal(page);
  }
});

test('gestor invitations screen', async ({ page }) => {
  await entrarComo(page, 'gestor');
  await page.goto('/convites');
  await expect(page.getByRole('heading', { name: 'Convites', level: 1 })).toBeVisible();
  await semRolagemHorizontal(page);
});

test('dark mode follows the menu choice and survives a reload', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await page.locator('summary').filter({ hasText: 'Usuário Teste' }).click();
  await page.getByLabel('Escuro').check();
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', 'dark');
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(17, 17, 17)');
  await page.reload();
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', 'dark');
});
