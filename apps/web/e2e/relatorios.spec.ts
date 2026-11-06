// Stage 6: reports in a real browser (celular and desktop): choose, see on the screen, take the CSV (which is audited); a technician has
// only the productivity report and only their own numbers. No horizontal scroll.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { entrarComo, semRolagemHorizontal } from './apoio';

test('o gestor escolhe o relatório, vê na tela e baixa o CSV', async ({ page }) => {
  await entrarComo(page, 'gestor');
  await page.goto('/relatorios');
  await expect(page.getByRole('heading', { name: 'Relatórios', level: 1 })).toBeVisible();
  await expect(page.getByLabel('Relatório', { exact: true })).toHaveValue('mensal_cliente');
  for (const rotulo of [
    'Mensal por cliente',
    'Produtividade por técnico',
    'Cumprimento do SLA',
    'Reaberturas',
  ]) {
    await expect(
      page.getByLabel('Relatório', { exact: true }).locator('option', { hasText: rotulo }),
    ).toHaveCount(1);
  }

  // The monthly report asks for the customer.
  await expect(page.getByRole('button', { name: 'Ver relatório' })).toBeDisabled();
  const cliente = page.getByLabel('Cliente', { exact: true });
  await cliente.selectOption({ index: 1 });
  await page.getByLabel('Recomendações da equipe (opcional)').fill('Trocar o roteador');
  await page.getByRole('button', { name: 'Ver relatório' }).click();
  const relatorio = page.getByRole('article', { name: 'Relatório de atendimento' });
  await expect(relatorio).toBeVisible();
  await expect(relatorio.getByRole('region', { name: 'Resumo do mês' })).toBeVisible();
  await expect(relatorio.getByRole('region', { name: 'Chamados do período' })).toBeVisible();
  await semRolagemHorizontal(page);

  // The file: the CSV carries the recommendation, and the download is announced.
  const baixando = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Baixar CSV' }).click();
  const arquivo = await baixando;
  expect(arquivo.suggestedFilename()).toMatch(
    /^relatorio-mensal_cliente-\d{4}-\d{2}-\d{2}-a-\d{4}-\d{2}-\d{2}\.csv$/,
  );
  const texto = readFileSync((await arquivo.path()) ?? '', 'utf8');
  expect(texto).toContain('Relatório de atendimento');
  expect(texto).toContain('Trocar o roteador');
  await expect(page.getByText('O download ficou registrado na auditoria.')).toBeVisible();

  // The same report as a PDF: a real PDF file with the right name.
  const baixandoPdf = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Baixar PDF' }).click();
  const pdf = await baixandoPdf;
  expect(pdf.suggestedFilename()).toMatch(
    /^relatorio-mensal_cliente-\d{4}-\d{2}-\d{2}-a-\d{4}-\d{2}-\d{2}\.pdf$/,
  );
  const bytes = readFileSync((await pdf.path()) ?? '');
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(bytes.length).toBeGreaterThan(1000);
  await semRolagemHorizontal(page);
});

test('SLA, reaberturas e produtividade abrem sem escolher cliente, e um período invertido é recusado em português', async ({
  page,
}) => {
  await entrarComo(page, 'gestor');
  await page.goto('/relatorios');
  for (const [valor, titulo] of [
    ['sla', 'Cumprimento do SLA'],
    ['reaberturas', 'Reaberturas'],
    ['tecnicos', 'Produtividade por técnico'],
  ] as const) {
    await page.getByLabel('Relatório', { exact: true }).selectOption(valor);
    await page.getByLabel('De', { exact: true }).fill('2026-01-01');
    await page.getByLabel('Até', { exact: true }).fill('2026-12-31');
    await page.getByRole('button', { name: 'Ver relatório' }).click();
    await expect(page.getByRole('article', { name: titulo })).toBeVisible();
    await semRolagemHorizontal(page);
  }
  await page.getByLabel('De', { exact: true }).fill('2026-12-31');
  await page.getByLabel('Até', { exact: true }).fill('2026-01-01');
  await page.getByRole('button', { name: 'Ver relatório' }).click();
  await expect(page.getByText('A data final não pode ser antes da inicial.')).toBeVisible();
});

test('o técnico só tem a produtividade, com os próprios números', async ({ page }) => {
  await entrarComo(page, 'tecnico');
  await page.goto('/relatorios');
  const opcoes = page.getByLabel('Relatório', { exact: true }).locator('option');
  await expect(opcoes).toHaveCount(1);
  await expect(opcoes.first()).toHaveText('Produtividade por técnico');
  await expect(page.getByText('Aqui você vê só os seus próprios números')).toBeVisible();
  await expect(page.getByLabel('Cliente (opcional)')).toHaveCount(0);
  await page.getByRole('button', { name: 'Ver relatório' }).click();
  await expect(page.getByRole('region', { name: 'Os seus números' })).toBeVisible();
  await semRolagemHorizontal(page);
});

test('o inventário de máquinas pede o cliente, filtra por unidade e etiqueta, e baixa PDF e CSV', async ({
  page,
}) => {
  await entrarComo(page, 'gestor');
  await page.goto('/relatorios');
  await page.getByLabel('Relatório', { exact: true }).selectOption('inventario');
  // No period for it: it is the state of today. It asks for the customer first.
  await expect(page.getByLabel('De', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ver relatório' })).toBeDisabled();
  await page.getByLabel('Cliente', { exact: true }).selectOption({ index: 1 });
  await expect(page.getByLabel('Unidade (opcional)')).toBeVisible();
  await expect(page.getByLabel('Etiqueta (opcional)')).toBeVisible();
  await expect(page.getByLabel('Recomendações da equipe (opcional)')).toHaveCount(0);

  await page.getByRole('button', { name: 'Ver relatório' }).click();
  const relatorio = page.getByRole('article', { name: 'Inventário de máquinas' });
  await expect(relatorio).toBeVisible();
  await expect(relatorio.getByText(/Posição em \d{4}-\d{2}-\d{2}/)).toBeVisible();
  await expect(relatorio.getByRole('region', { name: 'Resumo' })).toContainText('Máquinas ativas');
  await expect(relatorio.getByRole('region', { name: 'Máquinas' })).toBeVisible();
  // The diagnostic (2026-11-06): its own section for reading, and the spreadsheet-only columns stay out of the screen.
  const diagnostico = relatorio.getByRole('region', { name: 'Diagnóstico por máquina' });
  await expect(diagnostico).toBeVisible();
  await expect(relatorio.getByRole('region', { name: 'Máquinas' })).not.toContainText(
    'Sugestões de upgrade',
  );
  await semRolagemHorizontal(page);

  const baixandoPdf = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Baixar PDF' }).click();
  const pdf = await baixandoPdf;
  expect(pdf.suggestedFilename()).toMatch(/^relatorio-inventario-.*\.pdf$/);
  expect(
    readFileSync((await pdf.path()) ?? '')
      .subarray(0, 5)
      .toString(),
  ).toBe('%PDF-');

  const baixandoCsv = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Baixar CSV' }).click();
  const csv = await baixandoCsv;
  const texto = readFileSync((await csv.path()) ?? '', 'utf8');
  expect(texto).toContain('Inventário de máquinas');
  expect(texto).toContain('Processador');
  // In the spreadsheet the diagnostic is three columns of the machines table, not a second table.
  expect(texto).toContain('Sugestões de upgrade');
  expect(texto).not.toContain('Diagnóstico por máquina');
  await expect(page.getByText('O download ficou registrado na auditoria.')).toBeVisible();
});
