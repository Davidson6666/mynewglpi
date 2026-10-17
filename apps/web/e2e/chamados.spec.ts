import { expect, test } from '@playwright/test';
import { credenciais, entrarComo, semRolagemHorizontal } from './apoio';

// Stage 3 through the UI. Every screen is checked for horizontal scroll (criterion 24);
// the "celular" project runs these at phone width.

test('technician opens, works, connects and resolves a ticket', async ({ page }, info) => {
  const titulo = `Monitor piscando (${info.project.name})`;
  await entrarComo(page, 'tecnico');
  await expect(page.getByRole('heading', { level: 1, name: 'Fila de chamados' })).toBeVisible();
  await semRolagemHorizontal(page);

  await page.getByRole('button', { name: 'Abrir chamado' }).click();
  const d = page.getByRole('dialog', { name: 'Abrir chamado' });
  await d
    .getByLabel('Cliente', { exact: true })
    .selectOption({ label: 'Hospital Exemplo (fictício) (HOSP-EX)' });
  await d
    .getByLabel('Máquina')
    .selectOption({ label: 'RECEPCAO-01 · Hospital Exemplo (fictício) - Matriz' });
  await d.getByLabel('Quem pediu').fill('Maria da recepção');
  await d.getByLabel('Título').fill(titulo);
  await d.getByLabel('Descrição').fill('Tela pisca desde a manhã.');
  await d.getByLabel('Urgência informada pelo cliente').selectOption('alta');
  await semRolagemHorizontal(page);
  await d.getByRole('button', { name: 'Abrir chamado' }).click();

  await expect(page.getByRole('heading', { level: 1, name: titulo })).toBeVisible();
  await expect(page.getByText(/^HOSP-EX-\d+$/)).toBeVisible();
  await expect(page.getByText('1º atendimento: vence em')).toBeVisible();
  await semRolagemHorizontal(page);

  await page.getByRole('button', { name: 'Assumir' }).click();
  await expect(page.getByText('Em atendimento', { exact: true }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Urgência' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmar urgência' }).click();
  await expect(page.getByText('urgência a confirmar')).toHaveCount(0);

  await page.getByLabel('Novo comentário').fill('Verificando cabo de vídeo.');
  await page.getByRole('button', { name: 'Comentar' }).click();
  await expect(page.getByText('Verificando cabo de vídeo.')).toBeVisible();

  await page.getByRole('button', { name: 'Conectar' }).click();
  const conectar = page.getByRole('dialog', { name: /Conectar em RECEPCAO-01/ });
  await expect(conectar.getByRole('radio', { name: /Com confirmação/ })).toBeChecked();
  await semRolagemHorizontal(page);
  await conectar.getByRole('button', { name: 'Registrar e abrir o AnyDesk' }).click();
  await expect(conectar.getByText('Conexão registrada.')).toBeVisible();
  await expect(conectar.getByRole('link', { name: 'Abrir o AnyDesk de novo' })).toHaveAttribute(
    'href',
    'anydesk://123456789',
  );
  await conectar.getByRole('button', { name: 'Concluir' }).click();

  await expect(page.getByText(/Em andamento/)).toBeVisible();
  await page.getByRole('button', { name: 'Encerrar' }).click();
  await page.getByRole('dialog').getByLabel('Concluída').check();
  await page.getByRole('dialog').getByRole('button', { name: 'Encerrar sessão' }).click();
  await expect(page.getByText(/Concluída/)).toBeVisible();

  await page.getByRole('button', { name: 'Resolver' }).click();
  await page.getByRole('dialog').getByLabel('Resumo da solução').fill('Cabo de vídeo trocado.');
  await page.getByRole('dialog').getByRole('button', { name: 'Marcar como resolvido' }).click();
  await expect(
    page.getByText('Aguardando a confirmação do cliente.', { exact: false }),
  ).toBeVisible();
  await expect(page.getByText('Conexão remota iniciada')).toBeVisible();
  await semRolagemHorizontal(page);
});

test('machine record: no connection outside a ticket; tickets tab lists them', async ({ page }) => {
  await entrarComo(page, 'tecnico');
  await page.goto(`/maquinas/${credenciais().maquinaId}`);
  await expect(page.getByRole('button', { name: /conectar/i })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Chamados' }).click();
  await expect(page.getByRole('button', { name: 'Abrir chamado' })).toBeVisible();
  await semRolagemHorizontal(page);
});

test('queue filters and the notifications bell fit on the phone', async ({ page }) => {
  await entrarComo(page, 'gestor');
  await page.goto('/fila');
  for (const filtro of [
    'Sem responsável',
    'Atrasados',
    'Minha carteira',
    'Meus',
    'Todos os abertos',
  ]) {
    await page.getByRole('button', { name: filtro }).click();
    await expect(page.getByRole('button', { name: filtro })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }
  await semRolagemHorizontal(page);
  await page.getByRole('group', { name: 'Filtrar fila' }).scrollIntoViewIfNeeded();
  await page.locator('summary[aria-label^="Notificações"]').click();
  await expect(page.getByText('Notificações', { exact: true })).toBeVisible();
  await semRolagemHorizontal(page);
});

test('business hours, holidays and SLA screen', async ({ page }, info) => {
  await entrarComo(page, 'gestor');
  await page.goto('/configuracoes/expediente');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Expediente, feriados e prazos' }),
  ).toBeVisible();
  await expect(page.getByText('Tiradentes').first()).toBeVisible();
  await expect(page.getByText(/1º atendimento: 1h/)).toBeVisible();
  await semRolagemHorizontal(page);

  const descricao = `Aniversário da cidade (teste ${info.project.name})`;
  await page.getByLabel('Data').fill(info.project.name === 'celular' ? '2030-10-10' : '2030-10-11');
  await page.getByLabel('Descrição').fill(descricao);
  await page.getByRole('button', { name: 'Incluir feriado' }).click();
  await expect(page.getByText(descricao)).toBeVisible();
});
