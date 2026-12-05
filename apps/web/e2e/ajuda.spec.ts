// The Help page ("Ajuda", 2026-12-04) in a real browser, both projects: a section per menu, the news, the search, the index (always visible on
// the desktop, a "Ir para um menu" list on the phone), who gets the "Abrir a tela" button, and no way in for a customer of the portal.
import { expect, test, type Page } from '@playwright/test';
import { entrarComo, semRolagemHorizontal } from './apoio';

async function abrirAjuda(page: Page) {
  await page.getByRole('navigation', { name: 'Cadastros' }).getByRole('link', { name: 'Ajuda' }).click();
  await expect(page.getByRole('heading', { name: 'Ajuda', level: 1 })).toBeVisible();
}

test('o administrador abre a Ajuda e vê as novidades e uma seção por menu', async ({ page }) => {
  await entrarComo(page, 'admin');
  await abrirAjuda(page);
  await semRolagemHorizontal(page);

  const novidades = page.getByRole('region', { name: 'Novidades' });
  const itens = novidades.getByRole('listitem');
  expect(await itens.count()).toBeGreaterThan(0);
  expect(await itens.count()).toBeLessThanOrEqual(8);
  // Every new entry becomes the first one, so the test does not name it: it checks the date and that the batch of tweaks (2026-12-04) is there.
  await expect(itens.first()).toContainText(/\d{2}\/\d{2}\/\d{4}/);
  await expect(novidades).toContainText('Lotes de ajustes');

  const lotes = page.getByRole('region', { name: 'Lotes de ajustes' });
  for (const bloco of ['Para que serve', 'O que tem na tela', 'O que mudou', 'Quem pode usar']) {
    await expect(lotes.getByRole('heading', { name: bloco })).toBeVisible();
  }
  await lotes.getByRole('link', { name: 'Abrir a tela' }).click();
  await expect(page.getByRole('heading', { name: 'Lotes de ajustes', level: 1 })).toBeVisible();
});

test('a busca deixa só as seções que falam do assunto e avisa quando não acha nada', async ({ page }) => {
  await entrarComo(page, 'admin');
  await abrirAjuda(page);
  const busca = page.getByLabel('Buscar na ajuda');
  await busca.fill('lotes');
  await expect(page.getByRole('region', { name: 'Lotes de ajustes' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Preços de referência' })).toHaveCount(0);
  await semRolagemHorizontal(page);

  await busca.fill('zzzz sem resposta');
  await expect(page.getByText('Nada encontrado para “zzzz sem resposta”.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Lotes de ajustes' })).toHaveCount(0);

  await busca.fill('');
  await expect(page.getByRole('region', { name: 'Preços de referência' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Lotes de ajustes' })).toBeVisible();
});

test('clicar numa novidade leva à seção, e o índice leva a qualquer menu', async ({ page }, info) => {
  await entrarComo(page, 'admin');
  await abrirAjuda(page);
  const celular = info.project.name === 'celular';

  await page
    .getByRole('region', { name: 'Novidades' })
    .getByRole('listitem')
    .filter({ hasText: 'Lotes de ajustes' })
    .first()
    .getByRole('link')
    .click();
  await expect(page.getByRole('region', { name: 'Lotes de ajustes' })).toBeInViewport();

  if (celular) {
    // On the phone the index is a list that opens and closes.
    await expect(page.getByRole('navigation', { name: 'Índice da ajuda' })).toHaveCount(0);
    await page.getByText('Ir para um menu').click();
    const lista = page.getByRole('navigation', { name: 'Ir para um menu' });
    await expect(lista).toBeVisible();
    await semRolagemHorizontal(page);
    await lista.getByRole('link', { name: 'Expediente, feriados e prazos' }).click();
    await expect(lista).toBeHidden();
  } else {
    const indice = page.getByRole('navigation', { name: 'Índice da ajuda' });
    await expect(indice).toBeVisible();
    await indice.getByRole('link', { name: 'Expediente, feriados e prazos' }).click();
  }
  await expect(page.getByRole('region', { name: 'Expediente, feriados e prazos' })).toBeInViewport();
  await semRolagemHorizontal(page);
});

test('o técnico lê tudo, mas só ganha o botão das telas que pode abrir', async ({ page }) => {
  await entrarComo(page, 'tecnico');
  await abrirAjuda(page);
  const usuarios = page.getByRole('region', { name: 'Usuários' });
  await expect(usuarios.getByRole('heading', { name: 'Quem pode usar' })).toBeVisible();
  await expect(usuarios.getByRole('link', { name: 'Abrir a tela' })).toHaveCount(0);
  // The technician sees the machines, so the batch screen opens for them.
  await expect(page.getByRole('region', { name: 'Lotes de ajustes' }).getByRole('link', { name: 'Abrir a tela' })).toBeVisible();
  await semRolagemHorizontal(page);
});

test('o cliente do portal não entra na Ajuda da equipe', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await page.goto('/ajuda');
  await expect(page).not.toHaveURL(/\/ajuda$/);
  await expect(page.getByRole('heading', { name: 'Ajuda', level: 1 })).toHaveCount(0);
});
