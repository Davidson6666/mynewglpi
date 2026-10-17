import type { Perfil } from '@glpi/shared';
import { expect, test } from '@playwright/test';
import { entrarComo, semRolagemHorizontal } from './apoio';

// Criterion 12 through the UI: each profile lands on its own home screen.
const esperado: Record<Perfil, { caminho: string; titulo: string; alternar: string[] }> = {
  admin: { caminho: '/usuarios', titulo: 'Usuários', alternar: ['Usuários', 'Painel', 'Fila'] },
  gestor: { caminho: '/painel', titulo: 'Painel', alternar: ['Painel', 'Fila'] },
  tecnico: { caminho: '/fila', titulo: 'Fila de chamados', alternar: [] },
  tecnico_amplo: { caminho: '/fila', titulo: 'Fila de chamados', alternar: [] },
  cliente: { caminho: '/meus-chamados', titulo: 'Meus chamados', alternar: [] },
};

for (const perfil of Object.keys(esperado) as Perfil[]) {
  test(`${perfil} lands on ${esperado[perfil].caminho}`, async ({ page }) => {
    await entrarComo(page, perfil);
    await expect(page).toHaveURL(esperado[perfil].caminho);
    await expect(
      page.getByRole('heading', { level: 1, name: esperado[perfil].titulo }),
    ).toBeVisible();

    const alternar = page.getByRole('navigation', { name: 'Alternar visão' });
    if (esperado[perfil].alternar.length === 0) {
      await expect(alternar).toHaveCount(0);
    } else {
      await expect(alternar.getByRole('link')).toHaveText(esperado[perfil].alternar);
    }
    await semRolagemHorizontal(page);
  });
}

test('gestor switches between painel and fila', async ({ page }) => {
  await entrarComo(page, 'gestor');
  await page
    .getByRole('navigation', { name: 'Alternar visão' })
    .getByRole('link', { name: 'Fila' })
    .click();
  await expect(page).toHaveURL('/fila');
  await expect(page.getByRole('heading', { level: 1, name: 'Fila de chamados' })).toBeVisible();
});

test('a technician typing an admin URL is sent back home', async ({ page }) => {
  await entrarComo(page, 'tecnico');
  await page.goto('/usuarios');
  await expect(page).toHaveURL('/fila');
});

test('logout returns to the login screen', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await page.locator('summary').filter({ hasText: 'Usuário Teste' }).click();
  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page).toHaveURL('/entrar');
  await page.goto('/meus-chamados');
  await expect(page).toHaveURL(/\/entrar/);
});
