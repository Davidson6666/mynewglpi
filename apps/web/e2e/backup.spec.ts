// The backup status in a real browser (David, 2026-11-14): the "Backup" tab of a customer lists the machines, the customer chooses what
// it expects, a machine can have its own choice, and the state follows. Both projects (celular and desktop); no horizontal scroll.
import { expect, test } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

test('escolher o backup do cliente e de uma máquina e ver o estado', async ({ page }) => {
  await entrarComo(page, 'gestor');
  const cliente = await criarClienteDeTeste(page, 'Backup');
  const origin = new URL(page.url()).origin;
  const detalhe = (await (await page.request.get(`/api/clientes/${cliente.id}`)).json()) as {
    unidades: { id: string }[];
  };
  for (const nome of ['PC-BKP-1', 'PC-BKP-2']) {
    const r = await page.request.post('/api/maquinas', {
      data: { clienteId: cliente.id, unidadeId: detalhe.unidades[0]!.id, nome },
      headers: { origin },
    });
    expect(r.status(), await r.text()).toBe(201);
  }

  await page.goto(`/clientes/${cliente.id}`);
  await page.getByRole('tab', { name: 'Backup' }).click();
  await expect(page.getByText('PC-BKP-1')).toBeVisible();
  await expect(
    page.getByRole('list', { name: 'Resumo do backup' }).getByText('Não definido'),
  ).toBeVisible();

  // The customer expects the Windows backup: the machines have no reading yet, so "Sem informação".
  await page.getByLabel('Backup de todas as máquinas').selectOption({ label: 'Backup do Windows' });
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  const resumo = page.getByRole('list', { name: 'Resumo do backup' });
  await expect(resumo.getByText('Sem informação')).toBeVisible();

  // One machine gets its own choice: no backup on purpose.
  await page
    .getByLabel('Backup desta máquina')
    .first()
    .selectOption({ label: 'Sem backup nesta máquina' });
  await expect(resumo.getByText('Sem backup (de propósito)')).toBeVisible();
  await expect(resumo.getByText('Sem informação')).toBeVisible();
  await semRolagemHorizontal(page);
});
