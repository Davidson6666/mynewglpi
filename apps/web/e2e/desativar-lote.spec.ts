// The list of machines of a customer (2026-10-30): a check box "Selecionar todas", the machines marked one by one, and the button
// "Desativar" for the ones that are marked, so that nobody has to deactivate fifty machines one at a time. Both projects (celular e desktop).
import { expect, test } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

test('seleciona todas, desmarca uma e desativa as outras de uma vez', async ({ page }, info) => {
  const sufixo = `${info.project.name}-${Date.now().toString(36)}`;
  const nomes = [`PC-DES-A-${sufixo}`, `PC-DES-B-${sufixo}`, `PC-DES-C-${sufixo}`];
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Desativar em lote');
  const origin = new URL(page.url()).origin;
  const detalhe = (await (await page.request.get(`/api/clientes/${cliente.id}`)).json()) as {
    unidades: { id: string }[];
  };
  const unidadeId = detalhe.unidades[0]?.id ?? '';
  for (const nome of nomes) {
    const r = await page.request.post('/api/maquinas', {
      data: { clienteId: cliente.id, unidadeId, nome },
      headers: { origin },
    });
    expect(r.status(), await r.text()).toBe(201);
  }

  await page.goto(`/clientes/${cliente.id}`);
  const barra = page.getByRole('region', { name: 'Ações nas máquinas marcadas' });
  await expect(barra).toHaveCount(0);
  const todas = page.getByRole('checkbox', { name: 'Selecionar todas' });
  await todas.check();
  await expect(barra.getByText('3 máquinas marcadas')).toBeVisible();
  await page.getByRole('checkbox', { name: `Marcar ${nomes[2]}` }).uncheck();
  await expect(barra.getByText('2 máquinas marcadas')).toBeVisible();
  await expect(todas).not.toBeChecked();
  await semRolagemHorizontal(page);

  await barra.getByRole('button', { name: 'Desativar' }).click();
  const confirmar = page.getByRole('dialog', { name: 'Desativar 2 máquinas?' });
  await expect(confirmar.getByText(nomes[0] ?? '')).toBeVisible();
  await expect(confirmar.getByText(nomes[2] ?? '')).toHaveCount(0);
  await semRolagemHorizontal(page);
  await confirmar.getByRole('button', { name: 'Desativar 2 máquinas' }).click();
  const resultado = page.getByRole('dialog', { name: 'Desativar máquinas: resultado' });
  await expect(resultado.getByText('2 máquinas desativadas.')).toBeVisible();
  await resultado.getByRole('button', { name: 'Fechar' }).last().click();

  // The two are gone from the list, the third stays, and they come back when the deactivated ones are shown.
  await expect(page.getByRole('region', { name: 'Ações nas máquinas marcadas' })).toHaveCount(0);
  await expect(page.getByText(nomes[0] ?? '', { exact: true })).toHaveCount(0);
  await expect(page.getByText(nomes[1] ?? '', { exact: true })).toHaveCount(0);
  await expect(page.getByText(nomes[2] ?? '', { exact: true })).toBeVisible();
  await page.getByLabel('Mostrar desativadas').check();
  await expect(
    page.getByRole('link', { name: new RegExp(`${nomes[0]}.*desativada`) }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: new RegExp(`${nomes[1]}.*desativada`) }),
  ).toBeVisible();
  await semRolagemHorizontal(page);
});

test('quem não pode cadastrar máquinas não vê o botão Desativar', async ({ page }) => {
  await entrarComo(page, 'tecnico');
  await page.goto('/clientes');
  await page.locator('a[href^="/clientes/"]').first().click();
  await expect(page.getByRole('tab', { name: 'Máquinas' })).toBeVisible();
  // Since 2026-11-05 the technician makes quotes and can mark machines, but never deactivates them.
  const todas = page.getByRole('checkbox', { name: 'Selecionar todas' });
  if ((await todas.count()) > 0) await todas.check();
  await expect(page.getByRole('button', { name: 'Desativar' })).toHaveCount(0);
});
