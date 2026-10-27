// Stage 6: the manager dashboard in a real browser (celular and desktop): the four numbers, the queue by risk, the load per technician,
// the health of the customers, the pauses and the last hour; no horizontal scroll. The technician has no such screen.
import { expect, test } from '@playwright/test';
import { entrarComo, semRolagemHorizontal } from './apoio';

test('o gestor entra no Painel e vê os números, a fila por risco, a carga, a saúde dos clientes, as pausas e a última hora', async ({
  page,
}) => {
  await entrarComo(page, 'gestor');
  // The manager lands on the dashboard (D1), not on the queue.
  await expect(page).toHaveURL(/\/painel/);
  await expect(page.getByRole('heading', { name: 'Painel', level: 1 })).toBeVisible();
  const chamados = page.getByRole('region', { name: 'Chamados' });
  for (const rotulo of ['Abertos', 'Sem responsável', 'Atrasados no prazo', 'Resolvidos no mês']) {
    await expect(chamados.getByText(rotulo, { exact: true })).toBeVisible();
  }
  await expect(
    page.getByRole('region', { name: 'Fila geral, do maior risco para o menor' }),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: 'Carga por técnico' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Chamados esperando alguém' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Saúde dos clientes, neste mês' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Última hora' })).toBeVisible();
  await semRolagemHorizontal(page);
});

test('um chamado da fila geral abre o chamado', async ({ page }) => {
  await entrarComo(page, 'gestor');
  await page.goto('/painel');
  const fila = page.getByRole('region', { name: 'Fila geral, do maior risco para o menor' });
  const primeiro = fila.getByRole('link').first();
  await expect(primeiro).toBeVisible();
  await primeiro.click();
  await expect(page).toHaveURL(/\/chamados\/[0-9a-f-]{36}/);
});

test('o técnico não tem o Painel: cai na fila e o endereço do painel não mostra nada', async ({
  page,
}) => {
  await entrarComo(page, 'tecnico');
  await expect(page).not.toHaveURL(/\/painel/);
  await page.goto('/painel');
  await expect(
    page.getByRole('region', { name: 'Fila geral, do maior risco para o menor' }),
  ).toHaveCount(0);
});
