// Stage 6: equipment of a customer that comes into the store and goes out, in a real browser (celular and desktop). The entry and the exit
// are registered on the ticket; a piece without an exit is "em posse da loja" on the manager's dashboard; no horizontal scroll.
import { expect, test } from '@playwright/test';
import { criarClienteDeTeste, entrarComo, semRolagemHorizontal } from './apoio';

test('o gestor registra a entrada e a saída de um equipamento no chamado e o vê "em posse da loja" até a saída', async ({
  page,
}, testInfo) => {
  await entrarComo(page, 'gestor');
  const origin = new URL(page.url()).origin;
  const cliente = await criarClienteDeTeste(page, 'Equipamentos');
  const marca = `Notebook zzequip ${testInfo.project.name}`;
  const criado = await page.request.post('/api/chamados', {
    data: {
      clienteId: cliente.id,
      titulo: `Notebook não liga ${testInfo.project.name}`,
      descricao: 'O cliente trouxe o notebook para a bancada.',
      urgenciaDeclarada: 'media',
    },
    headers: { origin },
  });
  expect(criado.status(), await criado.text()).toBe(201);
  const { id } = (await criado.json()) as { id: string };

  // ---- Entry ----
  await page.goto(`/chamados/${id}`);
  const secao = page.getByRole('region', { name: 'Equipamentos do cliente na loja' });
  await expect(secao).toContainText('Nenhum equipamento recebido neste chamado.');
  await secao.getByRole('button', { name: 'Registrar entrada' }).click();
  const dialogo = page.getByRole('dialog', { name: 'Registrar entrada de equipamento' });
  await expect(dialogo.getByRole('button', { name: 'Registrar entrada' })).toBeDisabled();
  await dialogo.getByLabel('O que é o equipamento').fill(marca);
  await dialogo.getByLabel('Quem entregou (nome da pessoa do cliente)').fill('Maria da Recepção');
  await dialogo.getByLabel('Número de série ou patrimônio (opcional)').fill('SN-9988');
  await dialogo.getByRole('button', { name: 'Registrar entrada' }).click();
  await expect(secao.getByText(marca)).toBeVisible();
  await expect(secao).toContainText('Em posse da loja');
  await expect(secao).toContainText('Identificação SN-9988');
  await expect(secao).toContainText('Maria da Recepção entregou');
  await semRolagemHorizontal(page);

  // ---- On the dashboard ----
  await page.goto('/painel');
  const naLoja = page.getByRole('region', { name: 'Equipamentos de clientes em posse da loja' });
  await expect(naLoja.getByRole('link', { name: marca })).toBeVisible();
  await semRolagemHorizontal(page);

  // ---- Exit ----
  await page.goto(`/chamados/${id}`);
  await secao.getByRole('button', { name: 'Registrar saída' }).click();
  const saida = page.getByRole('dialog', { name: 'Registrar saída de equipamento' });
  await expect(saida.getByLabel('Quem recebeu de volta')).toHaveValue('Maria da Recepção');
  await expect(saida.getByRole('button', { name: 'Registrar saída' })).toBeDisabled();
  await saida.getByLabel('Motivo da saída').fill('Consertado: trocamos a fonte');
  await saida.getByRole('button', { name: 'Registrar saída' }).click();
  await expect(secao).toContainText('Devolvido');
  await expect(secao).toContainText('Motivo: Consertado: trocamos a fonte');
  await expect(secao.getByRole('button', { name: 'Registrar saída' })).toHaveCount(0);
  await page.goto('/painel');
  await expect(naLoja.getByRole('link', { name: marca })).toHaveCount(0);
});

test('o cliente do portal não vê equipamento nenhum no próprio chamado', async ({ page }) => {
  await entrarComo(page, 'cliente');
  await page.goto('/meus-chamados');
  await expect(page.getByText('Equipamentos do cliente na loja')).toHaveCount(0);
  await expect(page.getByText('em posse da loja')).toHaveCount(0);
});
