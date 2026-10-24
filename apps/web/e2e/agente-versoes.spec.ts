// Stage 5, step 6 in a real browser: the administrator's screen "Versões do agente". Only the administrator sees it; it lists the
// published versions, says which one is offered to the machines (or that the distribution is paused), and changing it asks for a
// reason. Both projects (celular and desktop); the flow ends paused, so it can run again.
import { expect, test, type Page } from '@playwright/test';
import { entrarComo, semRolagemHorizontal } from './apoio';

async function abrirPelaConta(page: Page) {
  await page.getByRole('banner').locator('summary:not([aria-label])').click();
  await page.getByRole('link', { name: 'Versões do agente' }).click();
  await expect(page.getByRole('heading', { name: 'Versões do agente', level: 1 })).toBeVisible();
}

test('o administrador escolhe a versão oferecida e pausa, com o motivo', async ({ page }) => {
  await entrarComo(page, 'admin');
  await abrirPelaConta(page);

  // Nothing is offered at first, and both published versions are listed (stopped).
  await expect(page.getByText('Nenhuma versão está sendo oferecida às máquinas.')).toBeVisible();
  await expect(page.getByText('Pausada', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Versões publicadas' })).toBeVisible();
  await expect(page.getByText('0.6.0', { exact: true })).toBeVisible();
  await expect(page.getByText('0.7.0', { exact: true })).toBeVisible();
  await expect(page.getByText('Nenhuma máquina tentou atualizar ainda.')).toBeVisible();
  await semRolagemHorizontal(page);

  // Offering a version asks for the reason (the audit keeps it).
  await page.getByRole('listitem').filter({ hasText: '0.7.0' }).getByRole('button', { name: 'Oferecer esta versão' }).click();
  const dialogo = page.getByRole('dialog', { name: 'Oferecer a versão 0.7.0?' });
  await expect(dialogo).toBeVisible();
  await dialogo.getByRole('button', { name: 'Oferecer esta versão' }).click();
  await expect(dialogo.getByText('Explique o motivo em poucas palavras (pelo menos 3 letras).')).toBeVisible();
  await dialogo.getByLabel('Por quê? (fica registrado na auditoria)').fill('liberar a 0.7.0 para as máquinas de teste');
  await dialogo.getByRole('button', { name: 'Oferecer esta versão' }).click();

  await expect(page.getByText('A versão 0.7.0 agora é a oferecida às máquinas.')).toBeVisible();
  await expect(page.getByText('Versão oferecida às máquinas:')).toBeVisible();
  await expect(page.getByText('Oferecida', { exact: true })).toBeVisible();
  await semRolagemHorizontal(page);

  // Pausing takes the offer away.
  await page.getByRole('button', { name: 'Pausar a distribuição' }).click();
  const pausa = page.getByRole('dialog', { name: 'Pausar a distribuição?' });
  await pausa.getByLabel('Por quê? (fica registrado na auditoria)').fill('pausa para conferir a versão');
  await pausa.getByRole('button', { name: 'Pausar' }).click();
  await expect(page.getByText('A distribuição está pausada: nenhuma máquina recebe versão nova.')).toBeVisible();
  await expect(page.getByText('Nenhuma versão está sendo oferecida às máquinas.')).toBeVisible();
});

test('quem não é administrador não vê o item no menu e não abre a tela', async ({ page }) => {
  await entrarComo(page, 'gestor');
  await page.getByRole('banner').locator('summary:not([aria-label])').click();
  await expect(page.getByRole('link', { name: 'Versões do agente' })).toHaveCount(0);
  await page.goto('/configuracoes/agente');
  await expect(page.getByRole('heading', { name: 'Versões do agente', level: 1 })).toHaveCount(0);
});
